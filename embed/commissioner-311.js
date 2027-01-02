/* Puts the DC 311 Requests dashboard's own grades on anthonythomasdavisanc.com: the 1A06 dashboard
 * (/311-dashboard) and the 311 card on the home page. Those have their own layout and an older grading
 * engine written into them. This file replaces only the grading, using the engine, settings and records
 * of this dashboard, so all of them agree. It also makes "last 180 days" reach back past January 1.
 * Loaded from each page's own header:  <script src="https://dc311.columbiaheightsdata.com/embed/commissioner-311.js"></script> */
(function () {
  var HOME = 'https://dc311.columbiaheightsdata.com/', page = null, ready = null, runs = {};
  function add(src) { return new Promise(function (ok, no) { var s = document.createElement('script'); s.src = HOME + src + '?d=' + new Date().toISOString().slice(0, 10); s.onload = ok; s.onerror = function () { no(new Error('Could not load ' + src)); }; document.head.appendChild(s); }); }
  function parts() { return ready || (ready = Promise.all([add('js/config.js'), add('js/data.js'), add('js/engine.js')]).catch(function (e) { ready = null; throw e; })); }

  function dates(period) {
    var y = +period, now = Date.now(), cur = CH311_ENGINE.period(now, CH311_CONFIG);
    if (!y || y >= new Date(now).getFullYear() || y === cur.year) return cur;
    return { year: y, whole: true, start: +new Date(y, 0, 1), end: +new Date(y + 1, 0, 1), priorStart: +new Date(y - 1, 0, 1), priorEnd: +new Date(y, 0, 1) };
  }
  // this year and last come from the dashboard's daily copy; earlier years straight from DC
  async function records(p, current) {
    var cfg = CH311_CONFIG, D = CH311_DATA, rows = null, smds, locate;
    if (current) try {
      var s = await (await fetch(cfg.snapshotUrl)).json();
      if (Date.now() - s.generated < cfg.snapshotMaxAgeHours * 36e5) { rows = D.unpackSnapshot(s); locate = D.locator(s.smds); }
    } catch (e) {}
    if (!rows) { smds = await D.loadBoundaries(cfg); locate = D.locator(smds); rows = (await D.loadRange(cfg, locate.envelope, p.priorStart, p.end + 864e5)).rows; }
    return D.joinRenamed(D.shape(rows, locate));
  }
  function grades(period) {
    return parts().then(function () {
      var p = dates(period), cur = p.year === CH311_ENGINE.period(Date.now(), CH311_CONFIG).year;
      return runs[p.year] || (runs[p.year] = records(p, cur).then(function (r) {
        var prior = r.some(function (x) { return x.addedRaw < p.priorEnd - 200 * 864e5; }), at = cur ? Date.now() : p.end;
        return { p: p, rows: r, smd: CH311_ENGINE.gradeAll(r, CH311_CONFIG, at, prior, p).smd,
          anc: CH311_ENGINE.gradeAll(r.map(function (x) { return Object.assign({}, x, { smd: 'ANC' }); }), CH311_CONFIG, at, prior, p).smd.ANC };
      }).catch(function (e) { delete runs[p.year]; throw e; }));
    });
  }

  // DC keeps one feed per calendar year and the pages read only the current one, so for the first half of
  // a year "last 180 days" would begin on January 1. Add the days before that from last year's records.
  function reachBack(ctx, rows) {
    if (!ctx || ctx.period !== 'window' || !ctx.requests) return;
    var end = +ctx.asOf, jan = Date.UTC(new Date(end - 5 * 36e5).getUTCFullYear(), 0, 1, 5), from = +ctx.windowStart, have = {};
    if (from >= jan) return;
    ctx.requests.forEach(function (q) { have[q.id] = 1; });
    var cls = { Duplicate: 'dup', Canceled: 'void', Transferred: 'xfer', Closed: 'closed' };
    var more = rows.filter(function (r) { return r.addedRaw >= from && r.addedRaw < jan && !have[r.id]; }).map(function (r) {
      var agency = r.agency === 'Not listed' ? '' : r.agency, address = r.address === '—' ? '' : r.address;
      return { id: r.id, type: r.type, agency: agency, added: r.addedRaw, closed: r.resolvedRaw || null, due: r.dueRaw || null, status: r.statusRaw,
        cls: cls[r.status] || 'open', address: address, lat: r.lat, lng: r.lng, smd: r.smd, raw: {
          SERVICEREQUESTID: r.id, SERVICECODE: r.code, SERVICECODEDESCRIPTION: r.type, ORGANIZATIONACRONYM: agency, ADDDATE: r.addedRaw,
          RESOLUTIONDATE: r.resolvedRaw || null, SERVICEDUEDATE: r.dueRaw || null, SERVICEORDERSTATUS: r.statusRaw, PRIORITY: r.priority,
          MARADDRESSREPOSITORYID: r.addressId, STREETADDRESS: address, LATITUDE: r.lat, LONGITUDE: r.lng, __smd: r.smd } };
    });
    ctx.requests = ctx.requests.concat(more);
    if (ctx.inWindow) ctx.inWindow = ctx.inWindow.concat(more);
  }

  // ---- the card on the home page ----
  // It keeps its last result in the visitor's browser for six hours. Only results graded here are trusted,
  // so one saved by the older engine is thrown out. `mark` says which result that is and the days it graded.
  var CARD = 'atd311w:1A06', MARK = 'atd311w:graded';
  function kept(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  (function () { var c = kept(CARD), m = kept(MARK); if (c && !(m && m.t === c.t)) try { localStorage.removeItem(CARD); } catch (e) {} })();
  function onHome() { return !!document.getElementById('atd-ts'); }
  function cardWords(span) {
    var line = document.getElementById('ts-gline'), n = document.getElementById('ts-n');
    var label = line && line.parentElement.querySelector('span'), tiles = n && n.parentElement.parentElement;
    if (label) label.textContent = label.textContent.split('·')[0].trim() + (span ? ' · ' + span : '');
    if (tiles && !document.getElementById('ts-days')) { var h = document.createElement('p'); h.id = 'ts-days'; h.className = 'atd-ts__issues-h'; h.textContent = 'Last 180 days'; tiles.insertAdjacentElement('beforebegin', h); }
  }
  function cardGraded(r) {
    var c = kept(CARD), span = r.p.whole ? 'all of ' + r.p.year : r.p.year + ' so far';
    cardWords(span);
    if (c) try { localStorage.setItem(MARK, JSON.stringify({ t: c.t, span: span })); } catch (e) {}
  }
  function cardReady() { var m = kept(MARK); if (onHome()) cardWords(kept(CARD) && m ? m.span : ''); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', cardReady); else cardReady();

  function unit(old, g) {
    // the page rounds scores: never up into the next letter. DC leaves field visits blank, so they aren't counted against anyone.
    var show = CH311_ENGINE.letter(Math.round(g.score)) === g.grade ? g.score : Math.floor(g.score);
    return Object.assign({}, old, { old: old, flags: Object.assign({}, old.flags, { uncorroboratedClosures: 0 }), score: show, grade: g.grade, confidence: g.confidence, n: g.n, breakdown: g.parts.map(function (x) {
      return { key: x.key, label: x.label, weight: x.weight, effectiveWeight: x.share, rawValue: x.score, rawDisplay: x.raw, n: x.n, score: x.score, notes: x.notes || [], contribution: x.share * (x.score || 0) }; }) });
  }
  function wrap(A) {
    var load = A.load, grade = A.grade, part = A.part;
    // In the first days of a year DC may not have opened its new feed yet; then last year's records are enough.
    function first(period) {
      return Promise.resolve(load.apply(A, arguments)).catch(function (e) {
        if (period !== 'window' || !/not available/i.test(e && e.message)) throw e;
        return load.call(A, String(new Date().getFullYear() - 1)).then(function (ctx) {
          var now = new Date(), from = now.getTime() - 180 * 864e5;
          return Object.assign(ctx, { period: 'window', asOf: now, windowStart: from, inWindow: ctx.requests.filter(function (q) { return q.added >= from; }) });
        });
      });
    }
    A.load = function () { return first.apply(null, arguments).then(function (ctx) { return grades(ctx && ctx.period).then(function (r) { if (ctx) { ctx.live = r; reachBack(ctx, r.rows); } return ctx; }); }); };
    A.grade = function (ctx) {
      var o = grade.apply(A, arguments), r = ctx && ctx.live; if (!r) return o;
      var ids = Object.keys(o.smd).filter(function (id) { return r.smd[id]; }), smd = {};
      ids.forEach(function (id) { smd[id] = unit(o.smd[id], r.smd[id]); });
      ids.forEach(function (id) { var v = Math.round(smd[id].score); smd[id].rank = 1 + ids.filter(function (k) { return Math.round(smd[k].score) > v; }).length; smd[id].tied = ids.some(function (k) { return k !== id && Math.round(smd[k].score) === v; }); smd[id].of = ids.length; });
      if (onHome()) { ids.forEach(function (id) { smd[id].n = o.smd[id].n; }); setTimeout(function () { cardGraded(r); }, 0); }   // the card's counts are all for the last 180 days
      else { setTimeout(function () { words(r); }, 0); setTimeout(function () { words(r); }, 400); }
      return Object.assign({}, o, { smd: smd, anc: unit(o.anc, r.anc) });
    };
    // the tiles and table describe the days picked on the page, so they keep the page's own counts
    A.part = function (u) { var a = [].slice.call(arguments); if (u && u.old) a[0] = u.old; return part.apply(A, a); };
    return A;
  }

  var day = function (t) { return new Date(t).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }); };
  function words(r) {
    var heads = [].slice.call(document.querySelectorAll('h2,h3,h4')), how = heads.filter(function (h) { return /^How the grade works/i.test(h.textContent.trim()); })[0], W = CH311_ENGINE.SCHEMES[CH311_CONFIG.scheme].weights, pc = function (k) { return Math.round(W[k] * 100) + '%'; };
    var span = r.p.whole ? 'all of ' + r.p.year : 'January 1 to ' + day(r.p.end);
    var note = document.getElementById('live-grade-note');
    if (!note) {
      var line = [].slice.call(document.querySelectorAll('p,div,span')).filter(function (e) { return !e.querySelector('p,div') && /of \d+ districts in ANC 1A/.test(e.textContent); })[0];
      if (line) { note = document.createElement('p'); note.id = 'live-grade-note'; note.style.cssText = 'margin:14px 0 18px;font-size:15px;line-height:1.5'; var row = line; for (var e = line.parentElement, i = 0; e && i < 4; e = e.parentElement, i++) if (/flex/.test(getComputedStyle(e).display) && !/column/.test(getComputedStyle(e).flexDirection)) { row = e; break; } row.insertAdjacentElement('afterend', note); }
    }
    if (note) note.innerHTML = 'The grade covers ' + span + ', the same as the <a href="' + HOME + '">DC 311 Requests dashboard</a>. The other counts below cover the dates picked above. Scores within about three points of each other are effectively tied.';
    if (!how || how.dataset.live) return; how.dataset.live = 1;
    var box = how.parentElement, n = how.nextElementSibling; while (n) { var x = n.nextElementSibling; n.remove(); n = x; }
    var d = document.createElement('div');
    d.innerHTML = '<p>Each district gets a score out of 100 for how DC agencies handle the requests made there. It uses the same grading engine as the <a href="' + HOME + '#method">DC 311 Requests dashboard</a>.</p><ul>' +
      '<li><b>Every service counts.</b> Each type of request is scored on its own first, then the scores are averaged, so thousands of easy requests can’t hide a service that is failing.</li>' +
      '<li><b>Closed by due date, ' + pc('onTime') + ':</b> closed by the deadline the agency itself sets.</li>' +
      '<li><b>Problem stayed fixed, ' + pc('durability') + ':</b> the same problem was not reported again at the same address within 30 days.</li>' +
      '<li><b>Overdue backlog, ' + pc('backlog') + ':</b> requests still open past their deadline. More than 30 days late counts double, more than 90 triple.</li>' +
      '<li><b>Speed, ' + pc('timeToClose') + ':</b> how much of the allowed time a typical request uses.</li>' +
      '<li><b>Resolved, ' + pc('resolution') + ', and closures that look real, ' + pc('integrity') + ':</b> the share closed, less any closed too fast to be a real fix.</li>' +
      '<li><b>Period:</b> the calendar year. Half of the change from the same dates last year is added or taken off, up to ' + CH311_CONFIG.changeCap + ' points.</li>' +
      '<li><b>Left out:</b> duplicate, canceled and transferred requests, and agencies that are not on the report card.</li>' +
      '<li><b>What a grade can’t see:</b> whether conditions are good, or problems nobody reported. A district that reports less can score better while its conditions are worse.</li></ul>' +
      '<p>Data: DC 311 service requests from <a href="https://opendata.dc.gov">Open Data DC</a>, matched to the 2023 Single Member District boundaries. To report a problem, call 311 or use <a href="https://311.dc.gov">311.dc.gov</a>. For something stuck with an agency, contact the Commissioner.</p>';
    box.appendChild(d);
  }

  if (window.ATD311) wrap(window.ATD311);
  else Object.defineProperty(window, 'ATD311', { configurable: true, enumerable: true, get: function () { return page; }, set: function (v) { page = v && v.grade && !v.wrapped ? wrap(v) : v; if (page) page.wrapped = true; } });
})();
