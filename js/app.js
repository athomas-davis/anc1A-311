/* The page itself: what is on screen and what each control does.
 * Loading is in data.js, grading in engine.js, settings in config.js. */
(function () {
  const CFG = window.CH311_CONFIG, DATA = window.CH311_DATA, ENGINE = window.CH311_ENGINE, L = window.L;
  const $ = id => document.getElementById(id), DAY = 864e5, PAGE = 60;
  const esc = s => String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const num = n => n.toLocaleString('en-US'), plural = (n, one, many) => num(n) + ' ' + (n === 1 ? one : (many || one + 's'));
  const date = t => t ? new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : null;
  const stamp = t => new Date(t).toLocaleString('en-US', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const agencyName = a => CFG.agencyNames[a] || a;
  const place = a => String(a || '').toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()).replace(/\b(Nw|Ne|Sw|Se)\b/g, x => x.toUpperCase()).replace(/(\d)(St|Nd|Rd|Th)\b/g, (_, d, x) => d + x.toLowerCase()).replace(/ And /g, ' and ').replace(/ Block Of /i, ' block of ');
  const late = r => DATA.daysLate(r, S.at || Date.now());
  const meters = (a, b) => { const k = Math.PI / 180, x = (b.lng - a.lng) * k * Math.cos((a.lat + b.lat) / 2 * k), y = (b.lat - a.lat) * k; return Math.sqrt(x * x + y * y) * 6371000; };

  const S = {
    smds: [], current: [], before: [], requests: [], at: 0, prior: 'idle', saved: false,
    mode: 'open', smd: '', agency: '', off: new Set(), points: true, repeat: false, sort: 'date', dir: 1, shown: PAGE,
    gradeBy: 'agency', gradeOpen: null, allAgencies: false, match: null, open: null, note: ''
  };

  // ---------- loading ----------
  // Two sets of records: "current" (map, list, this year's grades) and the year before it
  // (grade comparison and trends). They meet at `split` with no overlap.
  function ranges(now) {
    const d = new Date(now), p = ENGINE.period(now, CFG), split = Math.min(now - CFG.rollingDays * DAY, p.start);
    return { split, from: Math.min(p.priorStart, +new Date(d.getFullYear() - 1, d.getMonth() - 11, 1)) };
  }
  function allRecords() {
    const ids = new Set(S.current.map(r => r.id));
    return S.current.concat(S.before.filter(r => !ids.has(r.id)));
  }
  // The past 12 months, plus anything older that is still open. The longest-ignored requests
  // must not drop off the page just because they are old.
  function relist() {
    const cut = S.at - CFG.rollingDays * DAY;
    S.requests = DATA.joinRenamed(allRecords()).filter(r => r.addedRaw >= cut || r.open);
    S.grades = S.recent = null;
  }
  async function load() {
    $('retry').hidden = true;
    let shown = S.requests.length > 0 || await loadSaved();
    try { await loadLive(shown); }
    catch (e) {
      if (!shown) {
        $('headline').textContent = 'DC’s 311 records didn’t load';
        $('subline').textContent = 'The District’s map server isn’t answering. It usually recovers within a few minutes.';
        $('retry').hidden = false;
        return;
      }
      S.note = 'Couldn’t refresh from DC just now, so this is the copy from ' + stamp(S.at) + '.';
      drawNotice();
      return;
    }
    if (S.prior !== 'ready') loadPrior(); else window.CH311_TOUR.first();
  }
  async function loadSaved() {
    if (!CFG.snapshotUrl) return false;
    try {
      const s = await DATA.getJson(CFG.snapshotUrl, {}, { tries: 1, timeoutMs: 15000 }), rows = DATA.unpackSnapshot(s);
      if (!rows || Date.now() - s.generated > CFG.snapshotMaxAgeHours * 36e5) return false;
      const all = DATA.shape(rows, () => null), r = ranges(s.generated);
      S.smds = s.smds;
      if (s.from <= r.from) { S.before = all.filter(x => x.addedRaw < r.split); S.prior = 'ready'; }
      S.current = all.filter(x => x.addedRaw >= r.split); S.at = s.generated; S.saved = true;
      relist(); boundaries(); drawAll();
      if (S.prior === 'ready') window.CH311_TOUR.first();
      return true;
    } catch (e) { return false; }
  }
  async function loadLive(quiet) {
    const smds = await DATA.loadBoundaries(CFG), locate = DATA.locator(smds), now = Date.now();
    if (!quiet) { S.smds = smds; boundaries(); }
    const res = await DATA.loadRange(CFG, locate.envelope, ranges(now).split, now + DAY,
      n => { if (!quiet) $('subline').textContent = num(n) + ' records read so far.'; });
    const recs = DATA.shape(res.rows, locate);
    if (!recs.length) throw new Error('No requests came back.');
    // An incomplete refresh never replaces a complete copy already on screen.
    if (res.missingPages && quiet) throw new Error('Incomplete refresh.');
    const same = quiet && smds.map(x => x.id).join() === S.smds.map(x => x.id).join();
    if (!same) S.smds = smds;
    if (quiet && S.prior === 'ready') {
      // The saved copy may be a day behind: keep the days between the two, and look up anything
      // from last year that was still open, since those are the longest waits on the page.
      const cut = ranges(now).split, older = S.before.concat(S.current.filter(r => r.addedRaw < cut));
      const fresh = await DATA.recheck(CFG, older.filter(r => r.open), locate);
      await pause();
      S.before = older.map(r => fresh[r.id] || r);
    } else if (quiet) await pause();
    S.current = recs; S.at = now; S.saved = false;
    const notes = [];
    if (res.missingPages) notes.push('DC’s server didn’t return everything. Some requests are missing, so counts and grades are incomplete.');
    if (res.missingLayers.length) notes.push('DC hasn’t published a ' + res.missingLayers.join(', ') + ' 311 feed yet.');
    S.note = notes.join(' ');
    // Swap in the new records without moving the map, the page or the list under the reader.
    const y = scrollY, list = $('table-scroll').scrollTop, id = document.activeElement && document.activeElement.id;
    relist(); if (quiet && !same) boundaries(); drawAll();
    if (quiet) { if (Math.abs(scrollY - y) > 1) scrollTo({ top: y, behavior: 'instant' }); $('table-scroll').scrollTop = list; if (id && $(id) && document.activeElement !== $(id)) $(id).focus({ preventScroll: true }); }
  }
  // Wait until the reader isn't in the middle of something: no recent tap, key or scroll, no menu,
  // pop-up or tour open, not typing. After a minute the new records go in regardless.
  let touched = 0;
  ['pointerdown', 'keydown', 'wheel', 'touchmove', 'scroll'].forEach(n => addEventListener(n, () => { touched = Date.now(); }, { passive: true, capture: true }));
  async function pause() {
    const until = Date.now() + 6e4, busy = () => Date.now() - touched < 1500 || (pop && map.hasLayer(pop)) || $('types').open || !$('tour').hidden || /^(INPUT|SELECT)$/.test((document.activeElement || {}).tagName || '') && document.activeElement.type !== 'checkbox';
    while (busy() && Date.now() < until) await new Promise(r => setTimeout(r, 300));
  }
  async function loadPrior() {
    if (S.prior === 'loading') return;
    S.prior = 'loading'; drawGrades(); drawTrends();
    try {
      const r = ranges(S.at), locate = DATA.locator(S.smds), res = await DATA.loadRange(CFG, locate.envelope, r.from, r.split);
      // Half a year of comparison data would skew the grades, so it is all or nothing.
      if (res.missingPages || res.missingLayers.length) throw new Error('incomplete');
      S.before = DATA.shape(res.rows, locate); S.prior = 'ready';
      relist(); drawAll();
    } catch (e) { S.prior = 'error'; drawAll(); }
    window.CH311_TOUR.first();
  }

  // ---------- filters ----------
  const passes = (r, skipSmd) => !S.off.has(r.type) && (skipSmd || !S.smd || r.smd === S.smd) && (!S.agency || r.agency === S.agency);
  function visible() {
    return S.requests.filter(r => passes(r) && (S.mode === 'overdue' ? late(r) !== null : S.mode === 'all' || r.open));
  }
  const spot = r => r.lat.toFixed(5) + ',' + r.lng.toFixed(5);
  const COLS = [['smd', 'District'], ['type', 'Request type'], ['late', 'Due or overdue'], ['agency', 'Agency'], ['status', 'Status'], ['date', 'Added'], ['address', 'Address']];
  function filtered() {
    const key = {
      late: r => late(r) === null ? (r.open && r.dueRaw ? r.dueRaw : 9e15) : r.dueRaw, date: r => -r.addedRaw, status: r => (r.open ? '0' : '1') + r.status,
      smd: r => r.smd, type: r => r.type.toLowerCase(), agency: r => r.agency, address: r => r.address
    }[S.sort], d = S.dir;
    return visible().map(r => [key(r), r]).sort((a, b) => a[0] < b[0] ? -d : a[0] > b[0] ? d : b[1].addedRaw - a[1].addedRaw).map(x => x[1]);
  }
  function sortBy(k, dir) { S.dir = dir || (S.sort === k ? -S.dir : 1); S.sort = k; S.shown = PAGE; drawTable(); $('table-scroll').scrollTop = 0; }
  function setFilters(patch) { Object.assign(S, patch, { shown: PAGE }); closeDetail(true); drawExplore(); drawTrends(); }

  function drawAll() { drawHero(); drawPlace(); drawNotice(); drawGrades(); drawTools(); drawExplore(); drawTrends(); $('stamp').textContent = 'Updated ' + stamp(S.at);
    drawGlance(); }
  function drawGlance() {
    if (S.prior !== 'ready' && S.prior !== 'error') return;
    const y = S.requests.filter(r => r.addedRaw >= S.at - CFG.rollingDays * DAY), done = y.filter(r => !r.setAside && r.dueRaw && r.dueRaw <= S.at), ok = done.filter(r => r.resolvedRaw && r.resolvedRaw <= r.dueRaw).length, open = S.requests.filter(r => r.open);
    const F = (k, v, s) => '<div><dt>' + k + '</dt><dd><b>' + v + '</b><small>' + s + '</small></dd></div>';
    $('strip').hidden = false; $('strip').innerHTML = '<div class="wrap"><dl class="glance">' + F('Requests', num(y.length), 'in the past 12 months') + F('Open now', num(open.length), 'across ' + S.smds.length + ' districts') + F('Past deadline', num(open.filter(r => late(r) !== null).length), 'still open') + F('Closed on time', done.length ? Math.round(100 * ok / done.length) + '%' : '–', 'of requests now due, past 12 months') + '</dl><p class="asof">' + esc($('stamp').textContent) + ', from Open Data DC.' + (S.saved ? ' Checking DC for anything newer.' : '') + '</p></div>';
  }
  function drawNotice() { $('notice').hidden = !S.note; $('notice').innerHTML = S.note ? '<div class="wrap"><span>' + esc(S.note) + '</span> <button class="linkish dark" id="again">Try again</button></div>' : ''; if (S.note) $('again').onclick = load; }

  // ---------- opening screen ----------
  function drawHero() {
    // Some of the longest waits were filed last year. Never show a total before those are in.
    if (S.prior !== 'ready' && S.prior !== 'error') {
      $('headline').textContent = 'Loading 311 requests'; $('subline').textContent = 'This year is in. Adding what’s still open from last year.';
      return;
    }
    const mine = S.match && S.match.smd ? S.match.smd : '';
    const v = S.requests.filter(r => late(r) !== null && (!mine || r.smd === mine)).sort((a, b) => a.dueRaw - b.dueRaw), n = v.length;
    const where = mine ? 'your district' : 'Columbia\u00a0Heights', year = v.filter(r => late(r) > 365).length;
    $('headline').textContent = n ? plural(n, 'request') + ' in ' + where + ' ' + (n === 1 ? 'is' : 'are') + ' past ' + (n === 1 ? 'its' : 'their') + ' deadline' : 'Nothing in ' + where + ' is past its deadline';
    $('subline').textContent = (!n ? 'Every open request is still inside the time DC allows for it.'
      : year ? (year === n ? (n === 1 ? 'It is' : 'All of them are') : num(year) + ' of them ' + (year === 1 ? 'is' : 'are')) + ' more than a year late.'
      : 'The longest is ' + plural(late(v[0]), 'day') + ' late.') + (S.prior === 'error' ? ' Last year’s records didn’t load, so older ones may be missing.' : '');
    $('longest').hidden = !n;
    $('longest-title').textContent = 'Waiting the longest' + (mine ? ' in ' + mine : '');
    $('longest-list').innerHTML = v.slice(0, 5).map(r => '<li><button type="button" data-id="' + esc(r.id) + '"><span class="l-days"><b>' + num(late(r)) + '</b> ' + (late(r) === 1 ? 'day' : 'days') + ' late</span><span class="l-what"><b>' + esc(r.type) + '</b>' + esc(place(r.address)) + '</span></button></li>').join('');
    $('longest-all').hidden = n <= 5; $('longest-all').textContent = 'See all ' + num(n) + ' overdue requests';
  }

  // ---------- address lookup ----------
  const ADDR = CFG.base + '/Location_WebMercator/MapServer/0/query';
  let suggestions = [], timer = null, asked = 0;
  const toPlace = f => { const a = f.attributes, g = f.geometry || {}; return { label: place(a.ADDRESS), smd: a.SMD || '', anc: a.ANC || '', ward: a.WARD || '', lat: a.LATITUDE || g.y, lng: a.LONGITUDE || g.x }; };
  async function suggest(text) {
    const abbr = { ST: 'STREET', STR: 'STREET', AVE: 'AVENUE', AV: 'AVENUE', RD: 'ROAD', PL: 'PLACE', DR: 'DRIVE', BLVD: 'BOULEVARD', CT: 'COURT', TER: 'TERRACE', TERR: 'TERRACE', LN: 'LANE', CIR: 'CIRCLE', PKWY: 'PARKWAY', SQ: 'SQUARE' };
    const words = text.toUpperCase().replace(/[.,]/g, ' ').split(/\s+/).filter(Boolean).map(w => abbr[w] || w), me = ++asked;
    const j = await DATA.getJson(ADDR, {
      where: words.map(w => "UPPER(ADDRESS) LIKE '%" + w.replace(/'/g, "''") + "%'").join(' AND '),
      outFields: 'ADDRESS,SMD,ANC,WARD,LATITUDE,LONGITUDE', returnGeometry: 'true', outSR: '4326', orderByFields: 'ADDRESS', resultRecordCount: 7
    }, CFG);
    if (me !== asked) return null;
    return (suggestions = (j.features || []).map(toPlace));
  }
  function drawSuggest(list) {
    const el = $('suggest'); el.hidden = !list.length;
    el.innerHTML = list.map((a, i) => '<button type="button" data-i="' + i + '">' + esc(a.label) + '<span>' + esc(a.smd.replace(/^SMD\s*/i, '')) + '</span></button>').join('');
  }
  function bindSearch() {
    const box = $('address'), msg = t => { $('find-msg').textContent = t; };
    box.addEventListener('input', () => {
      clearTimeout(timer); msg(''); const v = box.value.trim();
      if (v.length < 3) { asked++; return drawSuggest([]); }
      timer = setTimeout(() => suggest(v).then(l => l && drawSuggest(l), () => {}), 260);
    });
    $('find').addEventListener('submit', async e => {
      e.preventDefault(); clearTimeout(timer); const v = box.value.trim(); if (v.length < 3) return msg('Type a street address, like 1400 Irving St NW.');
      try { const l = await suggest(v); if (!l) return; if (l.length) pick(l[0]); else { drawSuggest([]); msg('No DC address matches that. Check the number and the quadrant (NW).'); } }
      catch (x) { msg('Address lookup isn’t answering. Try again in a moment.'); }
    });
    $('suggest').addEventListener('click', e => { const b = e.target.closest('button'); if (b) pick(suggestions[+b.dataset.i]); });
    document.addEventListener('click', e => { if (!e.target.closest('#find')) drawSuggest([]); });
    box.addEventListener('keydown', e => { if (e.key === 'Escape') drawSuggest([]); });
    $('locate').addEventListener('click', () => {
      if (!navigator.geolocation) return msg('This browser can’t share a location. Type an address instead.');
      $('locate').disabled = true; const done = () => { $('locate').disabled = false; }; msg('Finding your location.');
      navigator.geolocation.getCurrentPosition(async p => { done();
        const { latitude: lat, longitude: lng, accuracy } = p.coords; let a = null;
        try {
          const j = await DATA.getJson(ADDR, { where: '1=1', outFields: 'ADDRESS,SMD,ANC,WARD,LATITUDE,LONGITUDE', geometry: JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } }), geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects', distance: 150, units: 'esriSRUnit_Meter', returnGeometry: 'true', outSR: '4326', resultRecordCount: 1 }, CFG);
          if ((j.features || [])[0]) a = toPlace(j.features[0]);
        } catch (e) {}
        const smd = S.smds.length ? DATA.locator(S.smds)(lng, lat) : null;
        msg(accuracy > 250 ? 'Your location is only accurate to about ' + Math.round(accuracy) + ' meters, so check the district.' : '');
        pick(a || { label: 'Your location', at: lat.toFixed(5) + ', ' + lng.toFixed(5), smd: smd || '', anc: smd ? 'ANC 1A' : '', ward: '', lat, lng });
      }, e => done() || msg(e.code === 1 ? 'Location is turned off for this site. Type an address instead.' : 'Couldn’t get your location. Type an address instead.'), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
    });
  }
  // Meters from a point to the nearest edge of a district.
  function toEdge(p, s) {
    const g = s.feature.geometry, polys = g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates], kx = 111320 * Math.cos(p.lat * Math.PI / 180), ky = 110990; let best = Infinity;
    polys.forEach(poly => poly.forEach(ring => { for (let i = 1; i < ring.length; i++) {
      const ax = (ring[i - 1][0] - p.lng) * kx, ay = (ring[i - 1][1] - p.lat) * ky, dx = (ring[i][0] - p.lng) * kx - ax, dy = (ring[i][1] - p.lat) * ky - ay;
      const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1))); best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    } }));
    return best;
  }
  const far = m => m >= 950 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' m';
  const typical = d => d === null || d === undefined ? 'no data' : d < 1 ? 'under a day' : plural(Math.round(d), 'day');
  function commissioner(id) {
    const t = CFG.termFor(Date.now()), p = t.seats[id] || {}, email = id + '@anc.dc.gov';
    if (p.vacant) return '<p class="who">The ' + id + ' commissioner seat is <b>vacant ' + esc(p.vacant) + '</b>. Until then, write to the full commission.<br><a href="mailto:1A@anc.dc.gov">1A@anc.dc.gov</a></p>';
    return '<p class="who">Your commissioner is <b>' + esc(p.name || 'not listed yet') + '</b>' + (p.role ? ', ' + esc(p.role) : '') + '.<br><a href="mailto:' + email + '">' + email + '</a>' +
      (p.phone ? ' <a href="tel:+1' + p.phone.replace(/\D/g, '') + '">' + esc(p.phone) + '</a>' : '') + '</p>';
  }
  function pick(a) {
    if (!S.requests.length) { $('find-msg').textContent = 'Requests are still loading. Try again in a moment.'; return; }
    const smd = a.smd.replace(/^SMD\s*/i, '').trim(), inside = smd.indexOf(CFG.ancPrefix) === 0;
    S.match = Object.assign({}, a, { smd: inside ? smd : '' });
    $('address').value = a.label === 'Your location' ? '' : a.label; drawSuggest([]);
    drawPlace(); drawHero();
    setFilters({ smd: inside ? smd : '' }); drawTools();
    if (map) { drawPins(); if (inside) map.setView([a.lat, a.lng], 16, { animate: false }); else if (bounds && a.lat && Math.min(...S.smds.map(s => toEdge(a, s))) < 4000) map.fitBounds(L.latLngBounds(bounds.getSouthWest(), bounds.getNorthEast()).extend([a.lat, a.lng]), { padding: [24, 24], maxZoom: 15, animate: false }); else fitAll(); }
  }
  function drawPlace() {
    const el = $('place'), m = S.match; el.hidden = !m; $('overdue').classList.toggle('found', !!m); if (!m) return;
    const all = S.requests.map(r => [meters(m, r), r]), near = all.filter(x => x[0] <= CFG.nearbyMeters).map(x => x[1]), here = all.reduce((a, b) => !a || b[0] < a[0] ? b : a, null);
    const anc = m.anc ? (/^ANC/i.test(m.anc) ? m.anc : 'ANC ' + m.anc) : '', at = here && here[0] <= 40 ? here[1] : null, fact = (k, v) => '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>';
    const openNear = near.filter(r => r.open).length, lateNear = near.filter(r => late(r) !== null).length;
    const spotReq = at ? '<p class="at-here">Nearest request: <button type="button" class="linkish" id="at-here">' + esc(at.type) + '</button>, ' + at.status.toLowerCase() + ', added ' + date(at.addedRaw) + (at.division ? ', handled by ' + esc(at.division) : '') + '.</p>' : '';
    const nearFact = fact('Within ' + CFG.nearbyMeters + '\u00a0meters', num(near.length) + (near.length === 1 ? ' request' : ' requests') + '<small>' + openNear + ' open, ' + lateNear + ' overdue</small>');
    if (!m.smd) {
      const d = m.lat ? Math.min(...S.smds.map(s => toEdge(m, s))) : null;
      el.innerHTML = '<h2>' + esc(m.label) + '</h2><p>This address is outside ANC 1A' + (anc ? ', in ' + esc(anc) : '') + '. This page covers Columbia Heights only.</p><dl class="facts">' + (anc ? fact('ANC', esc(anc)) : '') + (m.ward ? fact('Ward', esc(String(m.ward).replace(/^ward\s*/i, ''))) : '') + (d === null ? '' : fact('Distance to ANC 1A', far(d))) + nearFact + '</dl>' + spotReq + '<button class="linkish" id="clear-place">Clear</button>';
    } else {
      const g = grades().smd[m.smd], s = S.smds.find(x => x.id === m.smd);
      el.innerHTML = '<h2>' + esc(m.label) + ' is in ' + m.smd + '</h2>' + (m.at ? '<p>' + m.at + '</p>' : '') + '<dl class="facts">' + fact('ANC', esc(anc || 'ANC 1A')) + fact('Ward', esc(String(m.ward || '1').replace(/^ward\s*/i, ''))) + fact('To the district line', m.lat && s ? far(toEdge(m, s)) : 'not known') + nearFact + fact('Agency service here', g && g.grade || 'none yet') + fact('Typical time to close', typical(g && g.m.medianDays)) + '</dl>' + spotReq +
        commissioner(m.smd) + '<p class="roster">' + CFG.termFor(Date.now()).label + ' term. <a href="https://anc1a.org/" target="_blank" rel="noopener">Open the ANC 1A website</a></p><div class="place-act"><button class="btn gold" id="go-near">Show ' + m.smd + ' on the map</button><button class="linkish" id="clear-place">Clear</button></div>';
      $('go-near').onclick = () => { setFilters({ mode: 'open', smd: m.smd }); drawTools(); jump('requests'); };
    }
    if (at) $('at-here').onclick = () => openRequest(at, true);
    $('clear-place').onclick = () => { S.match = null; $('address').value = ''; drawPlace(); drawHero(); setFilters({ smd: '' }); drawTools(); drawPins(); fitAll(); $('address').focus(); };
  }
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  function jump(id) { $(id).scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'start' }); }

  // ---------- report card ----------
  const gradeClass = g => 'g-' + (g ? g.charAt(0).toLowerCase() : 'none');
  function grades() { return S.grades || (S.grades = ENGINE.gradeAll(allRecords(), CFG, S.at, S.prior === 'ready')); }
  function recent() { return S.recent || (S.recent = ENGINE.gradeRecent(allRecords(), CFG, S.at, S.prior === 'ready')); }
  function seg(el, opts, on, go) {
    el.innerHTML = opts.map(o => '<button type="button" aria-pressed="' + (o[0] === on) + '" data-k="' + o[0] + '">' + o[1] + '</button>').join('');
    el.querySelectorAll('button').forEach(b => { b.onclick = () => { go(b.dataset.k); const n = el.querySelector('[data-k="' + b.dataset.k + '"]'); if (n) n.focus(); }; });
  }
  function drawGrades() {
    if (!S.requests.length) return;
    const g = grades(), p = g.period, was = p.year - 1, ag = S.gradeBy === 'agency', set = Object.assign({}, g[S.gradeBy]); if (ag) CFG.reportCardHide.forEach(i => delete set[i]);
    $('grades-title').textContent = p.year + ' report card';
    $('grades-lead').textContent = (p.whole ? 'All of ' + p.year : 'January 1 to ' + new Date(p.end).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })) + ', adjusted for change from the same dates in ' + was + '. ' + (ag ? 'How each DC agency handles requests in Columbia Heights.' : 'How DC agencies perform in each district. These don’t grade commissioners.');
    seg($('grade-by'), [['agency', 'By agency'], ['smd', 'By district']], S.gradeBy, k => { S.gradeBy = k; S.gradeOpen = null; drawGrades(); });
    $('grades-note').innerHTML = S.prior === 'loading' ? 'Loading ' + was + ' for comparison. Grades will adjust when it’s in.' : S.prior === 'error' ? was + ' didn’t load, so these grades don’t reflect change yet. <button class="linkish dark" id="prior-again">Try again</button>' : '';
    if (S.prior === 'error') $('prior-again').onclick = loadPrior;
    let ids = Object.keys(set); const few = ids.filter(i => set[i].grade === null);
    ids = ag ? ids.filter(i => S.allAgencies || set[i].grade !== null).sort((a, b) => (set[b].grade !== null) - (set[a].grade !== null) || set[b].n - set[a].n) : ids.sort();
    $('grade-rows').innerHTML = '<div class="r-head" aria-hidden="true"><span></span><span></span><span class="r-key">Closed on time in ' + p.year + (S.prior === 'ready' ? '<i></i>' + was : '') + '</span><span>Change</span></div>' + ids.map(i => gradeRow(i, set[i], p, ag)).join('');
    $('grade-rows').querySelectorAll('.r-main').forEach(b => { b.onclick = () => { const id = b.dataset.id; S.gradeOpen = S.gradeOpen === id ? null : id; drawGrades(); const n = [...$('grade-rows').querySelectorAll('.r-main')].find(x => x.dataset.id === id); if (n) n.focus(); }; });
    $('grade-rows').querySelectorAll('[data-see]').forEach(b => { b.onclick = () => { setFilters(ag ? { agency: b.dataset.see, smd: '', mode: 'overdue' } : { smd: b.dataset.see, agency: '', mode: 'overdue' }); drawTools(); fitAll(); jump('requests'); }; });
    $('more-agencies').hidden = !ag || !few.length; $('more-agencies').textContent = S.allAgencies ? 'Hide agencies with too few requests to grade' : 'Show ' + plural(few.length, 'agency', 'agencies') + ' with too few requests to grade';
    const sch = ENGINE.SCHEMES[CFG.scheme]; document.querySelectorAll('[data-m]').forEach(b => { b.textContent = Math.round(sch.weights[b.dataset.m] * 100) + '%'; });
    $('min-n').textContent = minN();
    drawMethod(g, sch);
    $('weigh').textContent = Math.round(CFG.changeWeight * 100) + '%'; $('cap').textContent = CFG.changeCap;
  }
  // The written method, with this year's Public Works numbers as the worked example.
  function drawMethod(g, sch) {
    const x = g.agency.DPW, on = x && x.m.onTime, el = $('example'); if (!on || !on.by || x.grade === null) { el.hidden = true; return; }
    const by = Object.keys(on.by).filter(k => k !== 'Everything else').map(k => Object.assign({ k }, on.by[k])), big = by.slice().sort((a, b) => b.n - a.n)[0], bad = by.filter(q => q.n >= 50 && q.v < 50).sort((a, b) => b.n - a.n)[0];
    el.hidden = !bad; if (!bad) return;
    el.innerHTML = '<b>Why it matters: Public Works, ' + g.period.year + '.</b> “' + esc(big.k) + '” had ' + num(big.n) + ' requests due and ' + Math.round(big.v) + '% were on time. “' + esc(bad.k) + '” had ' + num(bad.n) + ' and ' + Math.round(bad.v) + '% were on time. Lumped together, Public Works looks ' + Math.round(on.plain) + '% on time. With each service scored on its own, it is ' + Math.round(on.v) + '%.';
  }
  // How this year's requests ended, from DC's own status labels.
  function endings(id, p, ag) {
    const n = {}, rows = S.current.filter(r => (ag ? r.agency : r.smd) === id && r.addedRaw >= p.start && r.addedRaw < p.end); rows.forEach(r => { n[r.status] = (n[r.status] || 0) + 1; });
    return '<div class="r-ends"><h3>Where requests stand</h3>' + Object.keys(n).sort((a, b) => n[b] - n[a]).map(k => { const pc = 100 * n[k] / rows.length; return '<div><span>' + k + '</span><span class="track"><i style="width:' + pc + '%"></i></span><span>' + num(n[k]) + ' (' + (pc < 1 ? '<1' : Math.round(pc)) + '%)</span></div>'; }).join('') + '</div>';
  }
  const minN = () => ENGINE.SCHEMES[CFG.scheme].minRequests || CFG.agencyMinRequests;
  // Services that miss their deadline more than half the time.
  const failList = g => g.grade === null || !g.failing.length ? '' : '<div class="r-fail"><h3>Late more often than not</h3><ul>' + g.failing.slice(0, 6).map(f => '<li><span>' + esc(f.type) + '</span><b>' + Math.round(f.rate) + '% on time</b><small>' + plural(f.n, 'request') + '</small></li>').join('') + '</ul>' + (g.limitedFrom ? '<p>These hold the grade to a C+. The score would otherwise be ' + g.limitedFrom.toFixed(1) + '.</p>' : '') + '</div>';
  // The 90-day score, spelled out beside the year's.
  function recentBlock(q, g) {
    const d = CFG.recentDays, v = q && q.grade && g.grade !== null ? q.yearScore - g.yearScore : 0, one = x => Math.abs(x).toFixed(1);
    return '<div class="r-recent"><h3>Last ' + d + ' days</h3>' + (!q || q.grade === null ? '<p>Only ' + plural(q ? q.n : 0, 'request') + '. This score needs ' + CFG.recentMinRequests + '.</p>' :
      '<p><b class="' + gradeClass(q.grade) + '">' + q.grade + '</b> ' + q.score.toFixed(1) + ' from ' + plural(q.n, 'request') + '. ' + (Math.abs(v) < 3 ? 'About the same as the year.' : v > 0 ? 'Doing better lately than over the year.' : 'Doing worse lately than over the year.') + (q.before ? ' The work itself scored ' + q.yearScore.toFixed(1) + ', against ' + q.before.score.toFixed(1) + ' in the same days last year' + (Math.abs(q.adjust) < .05 ? '.' : ', which ' + (q.adjust > 0 ? 'adds ' : 'takes off ') + one(q.adjust) + ' points.') : ' There were too few requests in the same days last year to compare.') + '</p>') + '</div></div>';
  }
  function leftOut(id, p, ag) {
    const n = S.current.filter(r => (ag ? r.agency : r.smd) === id && r.setAside && r.addedRaw >= p.start && r.addedRaw < p.end).length;
    return n ? plural(n, 'duplicate, canceled or transferred request', 'duplicate, canceled or transferred requests') + ' left out.' : '';
  }
  // Hovering a grade shows how it was made, without opening it.
  const gradeTip = (id, g) => !g || g.grade === null ? id + ' has too few requests to grade' : [id + ': ' + g.grade + ', ' + g.score.toFixed(1) + ' of 100 (' + g.confidence + ' confidence, ' + plural(g.n, 'request') + ')'].concat(g.parts.map(x => x.score === null ? x.label + ': no data' : x.label + ' (' + Math.round(x.share * 100) + '%): ' + Math.round(x.score) + ', ' + x.raw), g.before ? ['Change from last year: ' + (g.adjust > 0 ? '+' : g.adjust < 0 ? '−' : '') + Math.abs(g.adjust).toFixed(1) + ' points'] : []).join('\n');
  function gradeRow(id, g, p, ag) {
    const q = recent()[ag ? 'agency' : 'smd'][id], ot = g.m.onTime.plain, was = p.year - 1, prev = g.before && g.before.m.onTime.plain, open = S.gradeOpen === id, one = v => Math.abs(v).toFixed(1);
    const ch = g.change === null || g.change === undefined ? '' : Math.abs(g.change) < 0.05 ? 'No change' : (g.change > 0 ? 'Up ' : 'Down ') + one(g.change);
    const name = ag ? agencyName(id) : id, sub = (ag && name !== id && id !== 'Not listed' ? id + ', ' : '') + plural(g.n, 'request'), bad = ag && g.grade !== null ? g.failing.length : 0;
    let h = '<div class="r' + (open ? ' is-open' : '') + '"><button type="button" class="r-main" data-id="' + esc(id) + '" aria-expanded="' + open + '">' +
      '<span class="tile ' + gradeClass(g.grade) + '" title="' + esc(gradeTip(name, g)) + '"><span class="sr">Grade </span>' + (g.grade || '–') + '</span><span class="r-name"><b>' + esc(name) + '</b><span class="r-90">' + (q && q.grade ? 'Last ' + CFG.recentDays + ' days <b class="' + gradeClass(q.grade) + '">' + q.grade + '</b> ' + q.score.toFixed(1) : 'Too few requests in the last ' + CFG.recentDays + ' days to score') + '</span><small>' + sub + '</small>' + (bad ? '<small class="r-bad">' + plural(bad, 'service') + ' late more often than not</small>' : '') + '</span>' +
      '<span class="r-time"><span class="r-pct">' + (ot === null ? '–' : Math.round(ot) + '%') + '</span><span class="track">' + (ot === null ? '' : '<i style="width:' + ot + '%"></i>') + (prev === null || prev === undefined ? '' : '<u style="left:' + prev + '%" title="' + was + ': ' + Math.round(prev) + '%"></u>') + '</span></span>' +
      '<span class="r-ch ' + (g.change > 0.05 ? 'up' : g.change < -0.05 ? 'down' : '') + '">' + (ch || '<span class="none">' + (S.prior === 'ready' ? 'New' : '') + '</span>') + '</span></button>';
    if (open) {
      const sum = (k, v) => '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>', sign = v => (v > 0 ? '+' : v < 0 ? '−' : '') + one(v);
      h += '<div class="r-more">' + (g.grade === null ? '<p>Only ' + plural(g.n, 'request') + ' this year. An agency needs ' + minN() + ' for a grade.</p>' :
        '<div class="r-left"><dl class="sums">' + sum(p.year + ' score', g.yearScore.toFixed(1)) + sum(was + ' score, same dates', g.before ? g.before.score.toFixed(1) : S.prior === 'ready' ? 'too few requests' : 'not loaded') + (g.before ? sum('Change', sign(g.change)) + sum('Adjustment for change', sign(g.adjust)) : '') + (g.limitedFrom ? sum('Limit for failing services', '−' + one(g.limitedFrom - g.score)) : '') + '<div class="tot"><dt>Final score</dt><dd>' + g.score.toFixed(1) + '</dd></div></dl>' +
        recentBlock(q, g) + '<ul class="parts">' + g.parts.map((x, i) => { const b = g.before && g.before.parts[i].score; return '<li><span class="p-top"><b>' + x.label + '</b><span>' + (x.score === null ? 'no data' : Math.round(x.score) + (b === null || b === undefined ? '' : ', was ' + Math.round(b))) + '</span></span><span class="track"><i style="width:' + (x.score || 0) + '%"></i>' + (b === null || b === undefined ? '' : '<u style="left:' + b + '%"></u>') + '</span><small>' + (x.share ? 'Counts for ' + Math.round(x.share * 100) + '% of the score. ' : '') + esc((s => s.charAt(0).toUpperCase() + s.slice(1))([x.raw].concat(x.notes).join('. '))) + '</small></li>'; }).join('') + '</ul>') +
        failList(g) + endings(id, p, ag) + (ag ? '' : '<div class="r-com"><h3>Who to contact</h3>' + commissioner(id).replace('Your commissioner is', 'The commissioner for ' + id + ' is') + '</div>') +
        '<p class="r-note">Typical time to close: ' + typical(g.m.medianDays) + '. ' + (g.grade === null ? '' : 'Confidence in this grade is ' + g.confidence + ', based on ' + plural(g.n, 'request') + '. ') + (g.m.noDue ? plural(g.m.noDue, 'request') + ' had no due date and ' + (g.m.noDue === 1 ? 'isn’t' : 'aren’t') + ' counted as on time or late. ' : '') + leftOut(id, p, ag) + '</p>' +
        '<button type="button" class="btn line" data-see="' + esc(id) + '">See what’s overdue</button></div>';
    }
    return h + '</div>';
  }

  // ---------- map and list ----------
  function drawTools() {
    if (!S.requests.length) return;
    seg($('modes'), [['overdue', 'Overdue'], ['open', 'All open'], ['all', 'Include closed']], S.mode, setMode);
    $('f-smd').innerHTML = '<option value="">All</option>' + S.smds.map(s => '<option>' + s.id + '</option>').join(''); $('f-smd').value = S.smd;
    const n = {}; S.requests.forEach(r => { n[r.agency] = (n[r.agency] || 0) + 1; });
    $('f-agency').innerHTML = '<option value="">All</option>' + Object.keys(n).sort((a, b) => n[b] - n[a]).map(a => '<option value="' + esc(a) + '">' + esc(agencyName(a)) + '</option>').join(''); $('f-agency').value = S.agency;
    drawTypes();
  }
  function setMode(k) {
    if (k === 'overdue') { S.sort = 'late'; S.dir = 1; } else if (S.sort === 'late' && S.mode === 'overdue') { S.sort = 'date'; S.dir = 1; }
    setFilters({ mode: k }); drawTools();
  }
  function drawTypes() {
    const n = {}; S.requests.forEach(r => { n[r.type] = (n[r.type] || 0) + 1; });
    const all = Object.keys(n).sort((a, b) => n[b] - n[a]), q = $('types-q').value.trim().toLowerCase(), on = all.filter(t => !S.off.has(t)).length;
    $('types-sum').textContent = on === all.length ? 'All request types' : on + ' of ' + all.length + ' request types';
    $('types-list').innerHTML = all.filter(t => !q || t.toLowerCase().indexOf(q) >= 0).map(t => '<label><input type="checkbox" value="' + esc(t) + '"' + (S.off.has(t) ? '' : ' checked') + '> <span>' + esc(t) + '</span><small>' + num(n[t]) + '</small></label>').join('') || '<p>No type matches that.</p>';
  }
  function drawExplore() {
    if (!S.requests.length) return;
    $('l-points').checked = S.points; $('l-closed').checked = S.mode === 'all'; $('l-repeat').checked = S.repeat;
    drawTable(); drawDistricts(); drawPoints(); styleDistricts();
  }
  let rowsNow = [];
  function rowHtml(r) {
    const d = late(r), due = d !== null ? (d < 1 ? 'Due today' : plural(d, 'day') + ' late') : r.open ? (r.dueRaw ? 'Due ' + date(r.dueRaw) : 'No due date') : '';
    return '<tr data-id="' + esc(r.id) + '"' + (S.match && S.match.smd === r.smd ? ' class="mine"' : '') + '><td class="c-smd">' + r.smd + '</td><td class="c-type"><button type="button">' + esc(r.type) + '</button></td><td class="c-late' + (d !== null ? ' late' : '') + '">' + due + '</td><td class="c-ag">' + esc(r.agency === 'Not listed' ? '' : r.agency) + '</td><td class="c-st"><span class="st' + (r.open ? ' st-open' : '') + '">' + r.status + '</span></td><td class="c-date">' + date(r.addedRaw) + '</td><td class="c-addr">' + esc(place(r.address)) + '</td></tr>';
  }
  function drawTable() {
    rowsNow = filtered(); const words = { overdue: 'overdue', open: 'open', all: 'open and closed' }[S.mode];
    $('list-count').textContent = num(rowsNow.length) + ' ' + words + (S.smd ? ' in ' + S.smd : ' in all districts') + (S.agency ? ', ' + agencyName(S.agency) : '');
    $('csv').disabled = !rowsNow.length;
    $('tbl-head').innerHTML = COLS.map(c => { const on = S.sort === c[0], up = c[0] === 'date' ? S.dir < 0 : S.dir > 0; return '<th scope="col" class="h-' + c[0] + '" aria-sort="' + (on ? (up ? 'ascending' : 'descending') : 'none') + '"><button type="button" data-k="' + c[0] + '">' + c[1] + (on ? '<span aria-hidden="true"> ' + (up ? '\u2191' : '\u2193') + '</span>' : '') + '</button></th>'; }).join('');
    $('sort').value = S.sort === 'date' ? (S.dir > 0 ? 'new' : 'old') : S.sort;
    $('list').innerHTML = rowsNow.slice(0, S.shown).map(rowHtml).join('') || '<tr class="none"><td colspan="7">Nothing matches these filters.' + (S.off.size || S.agency || S.smd ? ' <button type="button" class="linkish dark" id="reset">Clear filters</button>' : '') + '</td></tr>';
    if ($('reset')) $('reset').onclick = () => { S.off.clear(); setFilters({ smd: '', agency: '' }); drawTools(); fitAll(); };
  }
  // The rest of the list loads as you scroll.
  function moreRows() {
    const b = $('table-scroll'); if (S.shown >= rowsNow.length || b.scrollTop + b.clientHeight < b.scrollHeight - 400) return;
    $('list').insertAdjacentHTML('beforeend', rowsNow.slice(S.shown, S.shown + PAGE).map(rowHtml).join('')); S.shown += PAGE;
  }
  function drawDistricts() {
    const n = {}; S.requests.forEach(r => { if (passes(r, true)) n[r.smd] = (n[r.smd] || 0) + 1; });
    const max = Math.max(1, ...Object.values(n)), g = grades().smd;
    $('clear-smd').hidden = !S.smd;
    $('d-rows').innerHTML = S.smds.map(s => { const x = g[s.id], c = n[s.id] || 0; return '<li' + (S.smd === s.id ? ' class="on"' : '') + '><button type="button" class="d-main" data-smd="' + s.id + '" aria-pressed="' + (S.smd === s.id) + '" aria-label="' + s.id + ', ' + num(c) + ' requests"><b>' + s.id + '</b><span class="track"><i style="width:' + 100 * c / max + '%"></i></span><span>' + num(c) + '</span></button><button type="button" class="d-grade ' + gradeClass(x && x.grade) + '" data-grade="' + s.id + '" title="' + esc(gradeTip(s.id, x)) + '" aria-label="' + s.id + ' grade ' + (x && x.grade || 'none') + '. See how it was scored">' + (x && x.grade || '–') + '</button></li>'; }).join('');
  }
  function pickDistrict(id) { setFilters({ smd: S.smd === id ? '' : id }); drawTools(); fitAll(); }
  function showGrade(id) { S.gradeBy = 'smd'; S.gradeOpen = id; drawGrades(); const b = [...$('grade-rows').querySelectorAll('.r-main')].find(x => x.dataset.id === id); if (b) { b.focus({ preventScroll: true }); b.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'center' }); } }

  let map = null, canvas, districts = {}, labels, points, pins, pop = null;
  function startMap() {
    map = L.map('map', { preferCanvas: true, scrollWheelZoom: false, zoomSnap: 0.25 }).setView([38.9285, -77.0295], 14.5); map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
    map.on('focus click', () => map.scrollWheelZoom.enable()); map.on('blur', () => map.scrollWheelZoom.disable());
    canvas = L.canvas({ padding: 0.5 });
    // OpenStreetMap refuses tiles to local files and previews, so those use DC's own base map.
    if (/claudeusercontent\.com$|^(localhost|127\.0\.0\.1)$|^$/i.test(location.hostname)) L.tileLayer('https://maps2.dcgis.dc.gov/dcgis/rest/services/DCGIS_DATA/DC_Basemap_LightGray_WebMercator/MapServer/tile/{z}/{y}/{x}', { attribution: 'Base map © DC GIS, data from Open Data DC', maxZoom: 20 }).addTo(map);
    else L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, data from Open Data DC', maxZoom: 19, referrerPolicy: 'strict-origin-when-cross-origin' }).addTo(map);
    labels = L.layerGroup().addTo(map); points = L.layerGroup().addTo(map); pins = L.layerGroup().addTo(map);
    map.on('zoomend', sizeLabels); sizeLabels();
    new ResizeObserver(() => map.invalidateSize()).observe($('map'));
  }
  let bounds = null;
  function sizeLabels() { $('map').style.setProperty('--no', Math.max(12, Math.min(30, 17 + (map.getZoom() - 14.5) * 7)) + 'px'); }
  function fitAll() { if (bounds) map.fitBounds(S.smd && districts[S.smd] ? districts[S.smd].getBounds() : bounds, { paddingTopLeft: [18, 18], paddingBottomRight: [$('layers').open && innerWidth > 860 ? 256 : 18, 18], animate: false }); }
  // The interior point furthest from any edge, so numbers sit well inside these bent shapes.
  function heart(s) {
    const ring = (s.feature.geometry.type === 'MultiPolygon' ? s.feature.geometry.coordinates[0] : s.feature.geometry.coordinates)[0], inn = DATA.locator([s]), e = inn.envelope;
    let best = null; const N = 24, edge = (x, y) => { let m = 1e9; for (let i = 1; i < ring.length; i++) { const a = ring[i - 1], b = ring[i], k = 0.778, dx = (b[0] - a[0]) * k, dy = b[1] - a[1], px = (x - a[0]) * k, py = y - a[1], t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy || 1))); m = Math.min(m, Math.hypot(px - t * dx, py - t * dy)); } return m; };
    for (let i = 1; i < N; i++) for (let j = 1; j < N; j++) { const x = e.xmin + (e.xmax - e.xmin) * i / N, y = e.ymin + (e.ymax - e.ymin) * j / N; if (!inn(x, y)) continue; const d = edge(x, y); if (!best || d > best[2]) best = [y, x, d]; }
    return best;
  }
  function boundaries() {
    Object.values(districts).forEach(d => d.remove()); districts = {}; labels.clearLayers(); bounds = null;
    S.smds.forEach(s => {
      const g = L.geoJSON(s.feature).addTo(map); districts[s.id] = g; bounds = bounds ? bounds.extend(g.getBounds()) : L.latLngBounds(g.getBounds().getSouthWest(), g.getBounds().getNorthEast());
      g.on('click', () => pickDistrict(s.id)); g.bindTooltip(s.id, { sticky: true, direction: 'top' });
      const h = heart(s); if (h) L.marker([h[0], h[1]], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'smd-no', html: s.id, iconSize: [60, 24] }) }).addTo(labels);
    });
    styleDistricts(); fitAll();
  }
  function styleDistricts() {
    // The district of a looked-up address stays outlined after the filter is cleared.
    const mine = S.match && S.match.smd;
    Object.keys(districts).forEach(id => { const on = id === S.smd, me = id === mine; districts[id].setStyle({ color: '#1e2747', weight: on || me ? 3 : 1, opacity: on || me ? 1 : 0.45, fillColor: '#1c8c8a', fillOpacity: me ? 0.18 : on ? 0.1 : S.smd ? 0 : 0.03 }); });
  }
  function drawPoints() {
    points.clearLayers(); $('spots').textContent = 'No locations showing.'; if (pop) { map.closePopup(pop); pop = null; }
    if (!S.points && !S.repeat) return;
    const at = new Map(); visible().forEach(r => { const k = spot(r); if (!at.has(k)) at.set(k, []); at.get(k).push(r); });
    const rank = r => late(r) !== null ? 2 : r.open ? 1 : 0;
    const groups = [...at.values()].filter(g => (S.points && !S.repeat) || g.length > 1); $('spots').textContent = plural(groups.length, 'location') + ' on the map.';
    groups.map(g => { g.sort((a, b) => rank(b) - rank(a) || b.addedRaw - a.addedRaw); return g; }).sort((a, b) => rank(a[0]) - rank(b[0])).forEach(g => {
      // Open dots are sized by what's still open there, so closed history doesn't make them balloon.
      const k = rank(g[0]), live = g.filter(r => r.open).length, c = L.circleMarker([g[0].lat, g[0].lng], { renderer: canvas, radius: k ? Math.min(5 + (live - 1) * 0.9, 11) : Math.min(3.5 + (g.length - 1) * 0.25, 7), weight: k ? 1.25 : 0.75, color: '#fff', fillColor: ['#1c8c8a', '#f0a83a', '#b4432b'][k], fillOpacity: k ? 0.92 : 0.8 });
      c.bindTooltip(esc(g[0].type) + '<br>' + g[0].status + ', added ' + date(g[0].addedRaw) + (g.length > 1 ? '<br><b>' + g.length + ' requests at this location</b>' : ''), { direction: 'top' });
      c.on('click', () => g.length > 1 ? openSpot(g) : openRequest(g[0])); points.addLayer(c);
    });
  }
  // Everything reported at one place, open and closed, whichever filters are on.
  function openSpot(g) {
    const k = spot(g[0]), all = S.requests.filter(r => spot(r) === k && !S.off.has(r.type)).sort((a, b) => b.open - a.open || b.addedRaw - a.addedRaw), open = all.filter(r => r.open).length;
    const el = document.createElement('div'); el.className = 'spot';
    el.innerHTML = '<b>' + esc(place(g[0].address)) + '</b><p>' + plural(all.length, 'request') + ' here in ' + g[0].smd + ': ' + open + ' open, ' + (all.length - open) + ' closed</p><div class="spot-list">' + all.slice(0, 150).map((r, i) => {
      const d = late(r); return '<details><summary><i class="' + (d !== null ? 'd-late' : r.open ? 'd-open' : 'd-shut') + '"></i><span>' + esc(r.type) + '</span><small>' + date(r.addedRaw) + '</small></summary><p>' + r.status + (d !== null ? ', ' + plural(d, 'day') + ' late' : '') + (r.resolvedRaw ? ', closed ' + date(r.resolvedRaw) : '') + '. ' + esc(agencyName(r.agency)) + (r.division ? ', ' + esc(r.division) : '') + '.</p><button type="button" class="linkish dark" data-i="' + i + '">Open the full record</button></details>';
    }).join('') + (all.length > 150 ? '<p>Showing the first 150. The list below has the rest.</p>' : '') + '</div>';
    el.addEventListener('click', e => { const b = e.target.closest('button'); if (b) openRequest(all[+b.dataset.i]); });
    el.addEventListener('toggle', e => { if (e.target.open) el.querySelectorAll('details[open]').forEach(x => { if (x !== e.target) x.open = false; }); }, true);
    pop = L.popup({ className: 'spot-pop', maxWidth: 310, minWidth: 270, autoPanPaddingTopLeft: [50, 12], autoPanPaddingBottomRight: [$('layers').open && innerWidth > 860 ? 258 : 12, 24] }).setLatLng([g[0].lat, g[0].lng]).setContent(el).openOn(map);
  }
  function drawPins() {
    pins.clearLayers();
    if (S.match && S.match.lat) L.marker([S.match.lat, S.match.lng], { keyboard: false, title: S.match.label, icon: L.divIcon({ className: 'here', iconSize: [22, 22] }) }).addTo(pins);
    if (S.open) L.circleMarker([S.open.lat, S.open.lng], { radius: 14, color: '#1e2747', weight: 3, fill: false }).addTo(pins);
  }

  // ---------- one request ----------
  const SKIP = ['OBJECTID', 'GLOBALID', 'SHAPE', 'CREATED', 'EDITED', 'SE_ANNO_CAD_DATA'];
  const NAMES = { SERVICEREQUESTID: 'Request number', SERVICECODEDESCRIPTION: 'Request type', SERVICETYPECODEDESCRIPTION: 'Service group', ORGANIZATIONACRONYM: 'Agency', SERVICECALLCOUNT: 'Times reported', ADDDATE: 'Opened', RESOLUTIONDATE: 'Closed', SERVICEDUEDATE: 'Due', SERVICEORDERDATE: 'Ordered', SERVICEORDERSTATUS: 'Status', STREETADDRESS: 'Address', MARADDRESSREPOSITORYID: 'DC address number', ZIPCODE: 'ZIP code', XCOORD: 'X coordinate', YCOORD: 'Y coordinate' };
  let cameFrom = null;
  function openRequest(r, fromTop) {
    cameFrom = document.activeElement; S.open = r; const d = late(r), el = $('detail');
    const row = (k, v) => v ? '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>' : '';
    const days = Math.max(0, Math.floor(((r.resolvedRaw || S.at) - r.addedRaw) / DAY)), miss = r.resolvedRaw && r.dueRaw ? (r.resolvedRaw <= r.dueRaw ? -Math.floor((r.dueRaw - r.resolvedRaw) / DAY) : Math.max(1, Math.ceil((r.resolvedRaw - r.dueRaw) / DAY))) : null, left = r.open && r.dueRaw && d === null ? Math.floor((r.dueRaw - S.at) / DAY) : null;
    const state = d !== null ? (d < 1 ? 'Past deadline since today' : plural(d, 'day') + ' past deadline') : r.open ? (left === null ? 'Open, no due date' : left < 1 ? 'Open, due within a day' : 'Open, due in ' + plural(left, 'day')) : r.setAside ? r.status : miss === null ? 'Closed' : miss > 0 ? 'Closed ' + plural(miss, 'day') + ' late' : 'Closed on time' + (miss < 0 ? ', ' + plural(-miss, 'day') + ' early' : '');
    const facts = calls => '<dl>' + row('Agency', esc(agencyName(r.agency) + (agencyName(r.agency) !== r.agency && r.agency !== 'Not listed' ? ' (' + r.agency + ')' : ''))) + row('Division', esc(r.division)) + (r.type !== r.typeRaw ? row('Type at the time', esc(r.typeRaw)) : '') + row('Status', r.status) + row('Opened', date(r.addedRaw)) + row('Due', date(r.dueRaw) || 'No due date') + row('Closed', date(r.resolvedRaw)) + row(r.open ? 'Waiting' : 'Took', days < 1 ? 'less than a day' : plural(days, 'day')) + row('Priority', esc(r.priority || 'Standard')) + row('Ward', esc(String(r.ward || '1').replace(/^ward\s*/i, ''))) + row('District', r.smd) + row('Times reported', esc(calls)) + row('Coordinates', r.lat.toFixed(5) + ', ' + r.lng.toFixed(5)) + row('Request number', esc(r.id)) + '</dl>';
    el.innerHTML = '<button type="button" class="linkish dark" id="back">Back to districts</button><h3>' + esc(r.type) + '</h3><p class="d-addr">' + esc(place(r.address)) + '</p><p class="d-state ' + (d !== null ? 'late' : '') + '">' + state + '</p><div id="notes"></div><div id="facts">' + facts('Loading') + '</div>' +
      '<details id="full"><summary>Full 311 record</summary><div id="full-body">Loading the record.</div></details>';
    $('districts').hidden = true; el.hidden = false; $('back').onclick = () => closeDetail();
    fullRecord(r, facts);
    if (pop) { map.closePopup(pop); pop = null; }
    drawPins(); if (fromTop) { jump('requests'); map.setView([r.lat, r.lng], 16.5, { animate: false }); } else if (!map.getBounds().pad(-0.1).contains([r.lat, r.lng])) map.panTo([r.lat, r.lng], { animate: !calm() });
    el.focus({ preventScroll: true }); $('side').scrollTop = 0;
    if (!fromTop) { const b = $('explore').getBoundingClientRect(); if (innerWidth <= 860) el.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'start' }); else if (b.top < 0) $('explore').scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'start' }); }
  }
  async function fullRecord(r, facts) {
    try {
      const j = await DATA.getJson(CFG.base + '/ServiceRequests/MapServer/' + r.layer + '/query', { where: "SERVICEREQUESTID='" + String(r.id).replace(/'/g, "''") + "'", outFields: '*', returnGeometry: 'false', resultRecordCount: 1 }, CFG);
      if (S.open !== r) return;
      const a = ((j.features || [])[0] || {}).attributes || {}, keys = Object.keys(a).filter(k => SKIP.indexOf(k) < 0 && a[k] !== null && String(a[k]).trim() !== '' && String(a[k]).toUpperCase() !== 'NULL');
      const label = k => NAMES[k] || k.charAt(0) + k.slice(1).toLowerCase().replace(/_/g, ' ');
      const words = [a.DETAILS, a.SERVICENOTES, a.RESOLUTION, a.RESOLUTIONNOTES].filter(x => x && String(x).trim());
      $('notes').innerHTML = words.length ? '<div class="agency-notes"><b>Agency notes</b>' + words.map(w => '<p>' + esc(w) + '</p>').join('') + '</div>' : '<p class="no-notes">DC has no notes on file for this request.</p>';
      $('facts').innerHTML = facts(a.SERVICECALLCOUNT === null || a.SERVICECALLCOUNT === undefined ? 'Not recorded' : String(a.SERVICECALLCOUNT));
      $('full').querySelector('summary').textContent = 'Full 311 record (' + keys.length + ' fields)';
      $('full-body').innerHTML = '<dl>' + keys.sort((x, y) => label(x).localeCompare(label(y))).map(k => '<div><dt>' + label(k) + '</dt><dd>' + esc(/DATE$/.test(k) ? date(a[k]) : a[k]) + '</dd></div>').join('') + '</dl><p>Source: DC Open Data, 311 City Service Requests</p>';
    } catch (e) {
      if (S.open !== r) return; $('facts').innerHTML = facts('');
      $('full-body').innerHTML = 'The full record didn’t load. <button type="button" class="linkish dark" id="rec-again">Try again</button>'; $('rec-again').onclick = () => { $('full-body').textContent = 'Loading the record.'; fullRecord(r, facts); };
    }
  }
  function closeDetail(silent) {
    if (!S.open) return; const id = S.open.id; S.open = null; $('detail').hidden = true; $('districts').hidden = false; drawPins();
    if (!silent) { const tr = [...$('list').querySelectorAll('tr[data-id]')].find(x => x.dataset.id === id), b = cameFrom && cameFrom.isConnected && cameFrom !== document.body ? cameFrom : tr && tr.querySelector('button'); (b || $('requests')).focus({ preventScroll: innerWidth > 860 }); }
  }
  // ---------- resizing the list ----------
  const BAR = 'ch311.v2.table', keepSize = v => { try { v === null ? localStorage.removeItem(BAR) : localStorage.setItem(BAR, v); } catch (e) {} };
  function sizeTable(px) { const h = $('explore').clientHeight; px = Math.round(Math.max(130, Math.min(h - 240, px))); $('explore').style.setProperty('--table', px + 'px'); return px; }
  function bindDivider() {
    const d = $('divider'), now = () => $('table-box').offsetHeight; let from = null;
    try { const v = parseFloat(localStorage.getItem(BAR)); if (v) sizeTable(v); } catch (e) {}
    d.addEventListener('pointerdown', e => { from = [e.clientY, now()]; d.setPointerCapture(e.pointerId); e.preventDefault(); });
    d.addEventListener('pointermove', e => { if (from) sizeTable(from[1] + from[0] - e.clientY); });
    ['pointerup', 'pointercancel'].forEach(n => d.addEventListener(n, () => { if (from) keepSize(now()); from = null; }));
    d.addEventListener('dblclick', () => { $('explore').style.removeProperty('--table'); keepSize(null); });
    d.addEventListener('keydown', e => { const s = { ArrowUp: 32, ArrowDown: -32 }[e.key]; if (s) { e.preventDefault(); keepSize(sizeTable(now() + s)); } else if (e.key === 'Home') { $('explore').style.removeProperty('--table'); keepSize(null); } });
  }
  function saveCsv() {
    const v = filtered(); if (!v.length) return; const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([DATA.csv(v, S.at)], { type: 'text/csv;charset=utf-8' }));
    a.download = ['anc1a-311', S.smd, S.agency, S.mode, new Date().toLocaleDateString('en-CA')].filter(Boolean).join('-').replace(/[^\w-]+/g, '-') + '.csv';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  // ---------- trends ----------
  function drawTrends() {
    if (!S.requests.length) return;
    // A category that only existed last year is included only when no type filter is on.
    const known = new Set(S.requests.map(r => r.type)), all = allRecords().filter(r => (known.has(r.type) || !S.off.size) && passes(r));
    const scope = [S.smd, S.agency && agencyName(S.agency), S.off.size && 'chosen request types'].filter(Boolean);
    $('trends-lead').innerHTML = (scope.length ? 'Showing ' + esc(scope.join(', ')) + ', from the filters above.' : 'All of Columbia Heights. The map filters above apply here too.') + (S.prior === 'loading' ? ' Loading last year for comparison.' : S.prior === 'error' ? ' Last year didn’t load.' : '');
    window.CH311_TRENDS.draw($('trends-body'), { now: S.at, current: all, prior: S.prior === 'ready' ? all : null });
  }

  // ---------- start ----------
  function start() {
    startMap(); bindSearch();
    $('longest-list').onclick = e => { const b = e.target.closest('button'); if (b) openRequest(S.requests.find(r => r.id === b.dataset.id), true); };
    $('longest-all').onclick = () => { S.sort = 'late'; S.dir = 1; setFilters({ mode: 'overdue', agency: '', smd: S.match ? S.match.smd : '' }); drawTools(); fitAll(); jump('requests'); };
    $('retry').onclick = () => { $('headline').textContent = 'Loading 311 requests'; $('subline').textContent = 'Connecting to Open Data DC.'; load(); };
    $('list').addEventListener('click', e => { const b = e.target.closest('tr[data-id]'); if (b) { b.querySelector('button').focus({ preventScroll: true }); openRequest(S.requests.find(r => r.id === b.dataset.id)); } });
    $('tbl-head').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; sortBy(b.dataset.k); $('tbl-head').querySelector('[data-k="' + b.dataset.k + '"]').focus(); });
    $('table-scroll').addEventListener('scroll', moreRows, { passive: true });
    $('d-rows').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.grade) return showGrade(b.dataset.grade); pickDistrict(b.dataset.smd); $('d-rows').querySelector('[data-smd="' + b.dataset.smd + '"]').focus(); });
    $('clear-smd').onclick = () => { setFilters({ smd: '' }); drawTools(); fitAll(); };
    $('l-points').onchange = e => { S.points = e.target.checked; drawPoints(); };
    $('l-repeat').onchange = e => { S.repeat = e.target.checked; drawPoints(); };
    $('l-closed').onchange = e => setMode(e.target.checked ? 'all' : 'open');
    if (innerWidth > 860) $('layers').open = true;
    bindDivider();
    $('f-smd').onchange = e => { setFilters({ smd: e.target.value }); fitAll(); };
    $('f-agency').onchange = e => setFilters({ agency: e.target.value });
    $('sort').onchange = e => { const v = e.target.value; v === 'new' ? sortBy('date', 1) : v === 'old' ? sortBy('date', -1) : sortBy(v, 1); };
    $('csv').onclick = saveCsv;
    $('more-agencies').onclick = () => { S.allAgencies = !S.allAgencies; drawGrades(); };
    $('types-q').oninput = drawTypes;
    $('types-list').onchange = e => { if (e.target.checked) S.off.delete(e.target.value); else S.off.add(e.target.value); setFilters({}); const n = document.querySelectorAll('#types-list input').length; $('types-sum').textContent = S.off.size ? 'Some request types' : 'All request types'; };
    $('types-all').onclick = () => { S.off.clear(); setFilters({}); drawTypes(); };
    $('types-none').onclick = () => { S.requests.forEach(r => S.off.add(r.type)); setFilters({}); drawTypes(); };
    document.addEventListener('click', e => { if ($('types').open && !e.target.closest('#types')) $('types').open = false; });
    document.addEventListener('keydown', e => { if (e.key !== 'Escape' || !$('tour').hidden) return; if ($('types').open) $('types').open = false; else if (S.open) closeDetail(); });
    $('help').onclick = () => window.CH311_TOUR.start();
    let w = innerWidth, rt; addEventListener('resize', () => { if (innerWidth === w) return; w = innerWidth; clearTimeout(rt); rt = setTimeout(drawTrends, 150); });
    load();
  }
  start();
})();
