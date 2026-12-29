/* Loading and shaping 311 records. Used by the page and by scripts/snapshot.js. */
(function (root) {
  var DAY = 864e5;
  var FIELDS = ['OBJECTID', 'SERVICEREQUESTID', 'STREETADDRESS', 'SERVICECODE', 'SERVICECODEDESCRIPTION', 'SERVICETYPECODEDESCRIPTION',
    'ORGANIZATIONACRONYM', 'ADDDATE', 'RESOLUTIONDATE', 'SERVICEDUEDATE', 'SERVICEORDERSTATUS', 'PRIORITY',
    'MARADDRESSREPOSITORYID', 'WARD', 'LATITUDE', 'LONGITUDE'];

  // DC's server sometimes accepts a request and never answers, while the same request
  // sent again comes back in a second. So if there is no answer after backupMs, send
  // another and use whichever finishes first. Nothing can hang forever.
  function getJson(url, params, opt) {
    opt = opt || {};
    var tries = opt.tries || 5, backup = opt.backupMs || 3500, limit = opt.timeoutMs || 15000;
    var link = url + '?' + new URLSearchParams(Object.assign({ f: 'json' }, params || {}));
    return new Promise(function (resolve, reject) {
      var sent = 0, alive = 0, finished = false, timer = null, controls = [];
      function finish(fn, v) {
        if (finished) return;
        finished = true; clearTimeout(timer);
        controls.forEach(function (c) { c.abort(); });
        fn(v);
      }
      function send() {
        clearTimeout(timer);
        if (finished || sent >= tries) return;
        sent++; alive++;
        var ctl = new AbortController(), late = setTimeout(function () { ctl.abort(); }, limit);
        controls.push(ctl);
        timer = setTimeout(send, backup);
        fetch(link, { signal: ctl.signal }).then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        }).then(function (j) {
          if (j.error) throw new Error(j.error.message || 'DC GIS returned an error');
          clearTimeout(late); finish(resolve, j);
        }).catch(function (e) {
          clearTimeout(late); alive--;
          if (finished) return;
          if (sent < tries) { clearTimeout(timer); timer = setTimeout(send, 300 * sent); }
          else if (!alive) finish(reject, e && e.name === 'AbortError' ? new Error('DC GIS did not answer in time.') : e);
        });
      }
      send();
    });
  }

  // ---- boundaries ----
  async function loadBoundaries(cfg) {
    var j = await getJson(cfg.base + '/Administrative_Other_Boundaries_WebMercator/MapServer/' + cfg.smdLayer + '/query', {
      where: "SMD_ID LIKE '" + cfg.ancPrefix + "%'", outFields: 'SMD_ID,ANC_ID,WEB_URL', outSR: '4326', f: 'geojson'
    }, cfg);
    var out = (j.features || []).map(function (f) {
      return { id: String(f.properties.SMD_ID).trim(), feature: f };
    });
    out.sort(function (a, b) { return a.id < b.id ? -1 : 1; });
    if (!out.length) throw new Error('District boundaries did not load.');
    return out;
  }
  function polysOf(f) { return f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [f.geometry.coordinates]; }
  function inRing(x, y, ring) {
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var a = ring[i], b = ring[j];
      if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  }
  // Requests at intersections are often plotted exactly on a district line (13th and Euclid,
  // for example). Those belong to ANC 1A, so the line itself counts as inside.
  var EDGE = 1e-6;   // degrees, about 10 centimeters
  function onRing(x, y, ring) {
    for (var i = 1; i < ring.length; i++) {
      var a = ring[i - 1], b = ring[i], dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
      var t = len ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len)) : 0;
      if (Math.abs(a[0] + t * dx - x) < EDGE && Math.abs(a[1] + t * dy - y) < EDGE) return true;
    }
    return false;
  }
  function locator(smds) {
    var idx = smds.map(function (s) {
      var polys = polysOf(s.feature), xs = [], ys = [];
      polys.forEach(function (p) { p[0].forEach(function (c) { xs.push(c[0]); ys.push(c[1]); }); });
      return { id: s.id, polys: polys, x0: Math.min.apply(0, xs), x1: Math.max.apply(0, xs), y0: Math.min.apply(0, ys), y1: Math.max.apply(0, ys) };
    });
    var find = function (lng, lat) {
      for (var i = 0; i < idx.length; i++) {
        var s = idx[i];
        if (lng < s.x0 - EDGE || lng > s.x1 + EDGE || lat < s.y0 - EDGE || lat > s.y1 + EDGE) continue;
        for (var k = 0; k < s.polys.length; k++) {
          var p = s.polys[k];
          if (p.some(function (r) { return onRing(lng, lat, r); })) return s.id;
          if (inRing(lng, lat, p[0]) && !p.slice(1).some(function (h) { return inRing(lng, lat, h); })) return s.id;
        }
      }
      return null;
    };
    find.envelope = {
      xmin: Math.min.apply(0, idx.map(function (s) { return s.x0; })), ymin: Math.min.apply(0, idx.map(function (s) { return s.y0; })),
      xmax: Math.max.apply(0, idx.map(function (s) { return s.x1; })), ymax: Math.max.apply(0, idx.map(function (s) { return s.y1; }))
    };
    return find;
  }

  // ---- requests ----
  // DC publishes one layer per calendar year. Find them by name so a new year
  // is picked up without a code change.
  var layerCache = null;
  async function yearLayers(cfg) {
    if (layerCache) return layerCache;
    var info = await getJson(cfg.base + '/ServiceRequests/MapServer', {}, cfg), map = {};
    (info.layers || []).forEach(function (l) {
      var m = /^All Service Requests - (\d{4})$/.exec(String(l.name).trim());
      if (m) map[m[1]] = l.id;
    });
    if (!Object.keys(map).length) throw new Error('DC GIS did not list its 311 layers.');
    return (layerCache = map);
  }
  function sqlTime(d) { return "timestamp '" + new Date(d).toISOString().slice(0, 19).replace('T', ' ') + "'"; }

  // Every 311 record in the envelope opened in [from, to), across year layers.
  // Pages are read until a short one comes back. DC's count query is avoided on purpose:
  // it can hang for minutes while the records themselves load fine.
  // Returns { rows, missingPages, missingLayers }. Nothing is dropped silently.
  async function loadRange(cfg, env, from, to, onProgress) {
    var y0 = new Date(from).getFullYear(), y1 = new Date(+new Date(to) - 1).getFullYear(), years = [];
    for (var y = y1; y >= y0; y--) years.push(y);
    var layers = cfg.yearLayers || {};
    if (years.some(function (v) { return layers[v] === undefined; })) layers = Object.assign({}, layers, await yearLayers(cfg));
    var geo = { geometryType: 'esriGeometryEnvelope', geometry: JSON.stringify(env), inSR: '4326', spatialRel: 'esriSpatialRelIntersects' };
    var out = { rows: [], missingPages: 0, missingLayers: [] }, PAGE = 1000, MAX = 100, n = 0;
    for (var k = 0; k < years.length; k++) {
      var yr = years[k];
      if (layers[yr] === undefined) { out.missingLayers.push(yr); continue; }
      // Only filter by date when the range cuts into this year. It is slower for DC to do.
      var w = [];
      if (+from > Date.UTC(yr, 0, 1, 5)) w.push('ADDDATE >= ' + sqlTime(from));
      if (+to < Date.UTC(yr + 1, 0, 1, 5)) { if (+to < Date.now()) w.push('ADDDATE < ' + sqlTime(to)); }
      await (async function (layer, where) {
        var next = 0, end = Infinity, failed = [], pages = {};
        async function worker(only) {
          var did = 0;
          while ((!only || did++ < only) && next < end && next < MAX && failed.length < 4) {
            var p = next++;
            try {
              var j = await getJson(cfg.base + '/ServiceRequests/MapServer/' + layer + '/query', Object.assign({
                where: where, outFields: FIELDS.join(','), returnGeometry: 'true', outSR: '4326',
                orderByFields: 'OBJECTID', resultOffset: p * PAGE, resultRecordCount: PAGE
              }, geo), cfg);
              var f = j.features || [];
              if (f.length < PAGE) end = Math.min(end, p);
              pages[p] = f.map(function (x) {
                var a = x.attributes;
                a._layer = layer;
                // DC's LATITUDE/LONGITUDE columns sit about a meter off its own map points. That
                // is enough to drop requests on boundary streets, so use the map point.
                if (x.geometry) { a.LATITUDE = x.geometry.y; a.LONGITUDE = x.geometry.x; }
                return a;
              });
              n += f.length;
              if (onProgress) onProgress(n);
            } catch (e) { failed.push(p); }
          }
        }
        // A date-cut year may hold only a few days, so read one page before asking for more.
        var team = [worker(w.length ? 1 : 0)];
        if (w.length) { await team[0]; team = [worker()]; }
        for (var i = 1; i < (cfg.concurrency || 4); i++) team.push(worker());
        await Promise.all(team);
        out.missingPages += failed.filter(function (p) { return p < end; }).length;
        Object.keys(pages).forEach(function (p) { out.rows = out.rows.concat(pages[p]); });
      })(layers[yr], w.join(' AND ') || '1=1');
    }
    if (!out.rows.length && out.missingPages) throw new Error('DC GIS did not return any 311 records.');
    return out;
  }

  // Today's version of particular requests, by request number. Used to update a saved copy.
  async function recheck(cfg, reqs, locate) {
    var by = {}, out = {}, jobs = [];
    reqs.forEach(function (r) { (by[r.layer] = by[r.layer] || []).push(r.id); });
    Object.keys(by).forEach(function (layer) { for (var i = 0; i < by[layer].length; i += 80) jobs.push([+layer, by[layer].slice(i, i + 80)]); });
    await Promise.all(jobs.map(async function (q) {
      var j = await getJson(cfg.base + '/ServiceRequests/MapServer/' + q[0] + '/query', {
        where: 'SERVICEREQUESTID IN (' + q[1].map(function (id) { return "'" + String(id).replace(/'/g, "''") + "'"; }).join(',') + ')',
        outFields: FIELDS.join(','), returnGeometry: 'true', outSR: '4326'
      }, cfg);
      shape((j.features || []).map(function (x) { var a = x.attributes; a._layer = q[0]; if (x.geometry) { a.LATITUDE = x.geometry.y; a.LONGITUDE = x.geometry.x; } return a; }), locate).forEach(function (r) { out[r.id] = r; });
    }));
    return out;
  }

  // DC marks duplicates, cancellations and transfers in the status text. They are kept
  // in the list but are neither open work nor completed work.
  function readStatus(raw) {
    var s = String(raw || '').toUpperCase();
    if (/DUPLICATE/.test(s)) return { open: false, label: 'Duplicate', setAside: true };
    if (/CANCEL/.test(s)) return { open: false, label: 'Canceled', setAside: true };
    if (/TRANSFER/.test(s)) return { open: false, label: 'Transferred', setAside: true };
    if (/PROGRESS/.test(s)) return { open: true, label: 'In progress', setAside: false };
    if (s === '' || /OPEN|PENDING|NEW/.test(s)) return { open: true, label: 'Open', setAside: false };
    return { open: false, label: 'Closed', setAside: false };
  }

  function division(s) {
    s = String(s || '').replace(/\s+/g, ' ').trim().replace(/^[A-Za-z0-9]{2,5}\s?-\s?(?=[A-Z])/, '').replace(/Admistration/, 'Administration').replace(/Forrestry/, 'Forestry').replace(/\bTrans Sys Mnt\b/, 'Transportation Systems Maintenance');
    return s;
  }
  // DC renames request types but keeps the service code. When one name stopped as the next began,
  // they are one service, so older requests take the current name. Without this a rename looks
  // like one type vanishing and another exploding. Names in use at the same time are left alone.
  function joinRenamed(recs) {
    var codes = {};
    recs.forEach(function (r) {
      r.type = r.typeRaw; if (!r.code) return;
      var c = codes[r.code] = codes[r.code] || {}, x = c[r.typeRaw] = c[r.typeRaw] || { name: r.typeRaw, first: Infinity, last: 0 };
      x.first = Math.min(x.first, r.addedRaw); x.last = Math.max(x.last, r.addedRaw);
    });
    var now = {};
    Object.keys(codes).forEach(function (k) {
      var l = Object.keys(codes[k]).map(function (n) { return codes[k][n]; }).sort(function (a, b) { return a.first - b.first; });
      if (l.length > 1 && l.every(function (x, i) { return !i || l[i - 1].last <= x.first + 2 * DAY; })) now[k] = l[l.length - 1].name;
    });
    recs.forEach(function (r) { if (now[r.code]) r.type = now[r.code]; });
    return recs;
  }

  function shape(rows, locate) {
    var seen = {}, out = [];
    rows.forEach(function (p) {
      var id = p.SERVICEREQUESTID || ('o' + p._layer + '-' + p.OBJECTID);
      if (seen[id] || !p.LATITUDE || !p.LONGITUDE) return;
      var smd = p._smd || locate(p.LONGITUDE, p.LATITUDE);
      if (!smd) return;
      seen[id] = true;
      var st = readStatus(p.SERVICEORDERSTATUS);
      out.push({
        id: id, type: (p.SERVICECODEDESCRIPTION || 'Service request').replace(/\s+/g, ' ').trim(), typeRaw: (p.SERVICECODEDESCRIPTION || 'Service request').replace(/\s+/g, ' ').trim(), code: p.SERVICECODE || '',
        // the office that handles it; DC tacks its initials on the front
        division: division(p.SERVICETYPECODEDESCRIPTION),
        statusRaw: p.SERVICEORDERSTATUS || '', open: st.open, status: st.label, setAside: st.setAside,
        addedRaw: p.ADDDATE, resolvedRaw: p.RESOLUTIONDATE, dueRaw: p.SERVICEDUEDATE,
        agency: p.ORGANIZATIONACRONYM || 'Not listed', priority: p.PRIORITY || null, ward: p.WARD || null,
        address: p.STREETADDRESS || '—', smd: smd, addressId: p.MARADDRESSREPOSITORYID || null,
        lat: p.LATITUDE, lng: p.LONGITUDE, layer: p._layer, objectId: p.OBJECTID
      });
    });
    return out;
  }
  function daysLate(r, now) {
    return r.open && r.dueRaw && r.dueRaw < now ? Math.floor((now - r.dueRaw) / DAY) : null;
  }

  // ---- saved copy ----
  function packSnapshot(rows, smds, locate, meta) {
    var cols = FIELDS.concat(['_layer', '_smd']);
    var kept = rows.map(function (p) { p._smd = locate(p.LONGITUDE, p.LATITUDE); return p; }).filter(function (p) { return p._smd; });
    return Object.assign({ version: 1, columns: cols, rows: kept.map(function (p) { return cols.map(function (c) { return p[c] === undefined ? null : p[c]; }); }), smds: smds }, meta);
  }
  function unpackSnapshot(s) {
    if (!s || s.version !== 1 || !s.rows || !s.rows.length || !s.smds) return null;
    return s.rows.map(function (r) { var o = {}; s.columns.forEach(function (c, i) { o[c] = r[i]; }); return o; });
  }

  // ---- monthly trend ----
  function monthStarts(now, count) {
    var d = new Date(now), out = [];
    for (var i = count - 1; i >= 0; i--) out.push(new Date(d.getFullYear(), d.getMonth() - i, 1));
    return out;
  }
  // On time is judged only once a deadline has passed. Counting early finishes from requests
  // that aren't due yet would flatter recent months.
  function monthly(reqs, starts, end, now) {
    return starts.map(function (s, i) {
      var a = +s, b = i + 1 < starts.length ? +starts[i + 1] : +end, n = 0, due = 0, met = 0;
      reqs.forEach(function (r) {
        if (r.addedRaw < a || r.addedRaw >= b || r.setAside) return;
        n++;
        var ok = r.resolvedRaw && r.dueRaw && r.resolvedRaw <= r.dueRaw;
        if (r.dueRaw && r.dueRaw <= now) { due++; if (ok) met++; }
      });
      return { start: s, n: n, due: due, met: met, rate: due ? 100 * met / due : null };
    });
  }

  function csv(rows, now) {
    var cell = function (v) {
      v = v === null || v === undefined ? '' : String(v);
      if (/^[=+\-@\t\r]/.test(v)) v = "'" + v;       // keep spreadsheets from running text as a formula
      return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
    };
    var day = function (t) { return t ? new Date(t).toLocaleDateString('en-CA') : ''; };
    var head = ['Request ID', 'SMD', 'Type', 'Agency', 'Status', 'Opened', 'Due', 'Days overdue', 'Closed', 'Address', 'Priority', 'Latitude', 'Longitude'];
    return '\ufeff' + [head].concat(rows.map(function (r) {
      return [r.id, r.smd, r.type, r.agency, r.status, day(r.addedRaw), day(r.dueRaw), daysLate(r, now), day(r.resolvedRaw), r.address, r.priority, null, null];
    }).map(function (a, i) { a[11] = rows[i].lat; a[12] = rows[i].lng; return a; })).map(function (a, i) {
      // coordinates are numbers, so the leading minus sign is safe
      return a.map(function (v, k) { return i && k > 10 ? String(v) : cell(v); }).join(',');
    }).join('\r\n');
  }

  var api = { getJson: getJson, loadBoundaries: loadBoundaries, locator: locator, yearLayers: yearLayers, loadRange: loadRange,
    readStatus: readStatus, shape: shape, recheck: recheck, joinRenamed: joinRenamed, daysLate: daysLate, packSnapshot: packSnapshot, unpackSnapshot: unpackSnapshot,
    monthStarts: monthStarts, monthly: monthly, csv: csv, _resetLayers: function () { layerCache = null; } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CH311_DATA = api;
})(typeof window !== 'undefined' ? window : globalThis);
