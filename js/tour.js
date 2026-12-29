/* The guided tour. Opens once on a first visit, from the ? button, or with ?tour=1 in the address. */
(function (root) {
  var KEY = 'ch311.v2.tourDone', $ = function (id) { return document.getElementById(id); }, at = 0, back = null, raf = 0;
  var STEPS = [
    { title: 'Welcome to the Columbia Heights DC 311 Requests Dashboard', body: 'See what residents have reported to 311 in ANC 1A, what is overdue, and how DC agencies are responding. Here’s a quick look around.' },
    { on: 'find', title: 'Look up your address', body: 'Type a DC address or use your location. You’ll see your district, your commissioner, what’s been reported nearby and how well agencies serve the area.' },
    { on: 'longest', title: 'Waiting the longest', body: 'The requests furthest past their deadline. Click one to open it on the map.' },
    { on: 'grade-rows', title: 'Report card', body: 'Each DC agency’s grade for the year, compared with last year. Switch to districts above, or click a row to see how it was scored.' },
    { on: 'map', title: 'The request map', body: 'Each dot is a location. Bigger dots mean more requests there. Click a dot for its history, or a district to filter everything to it.' },
    { on: 'layers', title: 'Map layers', body: 'Add closed requests, show only places with repeat requests, and see what the colors mean.' },
    { on: 'side', title: 'Requests by district', body: 'The bars show how many requests came from each district. Click a grade to see how it was scored and who to contact.' },
    { on: 'types', title: 'Filter by request type', body: 'Narrow the map, list and trends to what you care about, like potholes, rodents or streetlights.' },
    { on: 'table-box', title: 'Every request', body: 'Sort by any column and click a row for the full record. Drag the bar above the list to resize it. You can also download the list.' },
    { on: 'trends-body', title: 'Trends', body: 'How many requests come in each month, and how many are closed on time, against the year before.' },
    { on: 'help', title: 'Replay any time', body: 'Click here to take this tour again.' }
  ];
  function calm() { return matchMedia('(prefers-reduced-motion: reduce)').matches; }
  function target() { var s = STEPS[at], el = s.on && $(s.on); return el && el.getClientRects().length ? el : null; }
  function placeCard() {
    var el = target(), spot = $('tour-spot'), card = $('tour-card'), vw = document.documentElement.clientWidth, vh = innerHeight, w = Math.min(380, vw - 24);
    card.style.width = w + 'px';
    if (!el) { spot.style.cssText = 'left:50%;top:50%;width:0;height:0'; card.style.left = (vw - w) / 2 + 'px'; card.style.top = Math.max(12, (vh - card.offsetHeight) / 2) + 'px'; return; }
    var r = el.getBoundingClientRect(), p = 6, top = Math.max(6, r.top - p), bot = Math.min(vh - 6, r.bottom + p), left = Math.max(4, r.left - p), right = Math.min(vw - 4, r.right + p), h = card.offsetHeight;
    spot.style.cssText = 'left:' + left + 'px;top:' + top + 'px;width:' + Math.max(0, right - left) + 'px;height:' + Math.max(0, bot - top) + 'px';
    card.style.left = Math.max(12, Math.min(vw - w - 12, (left + right) / 2 - w / 2)) + 'px';
    card.style.top = (bot + 14 + h < vh ? bot + 14 : top - 14 - h > 8 ? top - 14 - h : Math.max(12, vh - h - 18)) + 'px';
  }
  function follow() { cancelAnimationFrame(raf); raf = requestAnimationFrame(function () { if (!$('tour').hidden) placeCard(); }); }
  function show(i, dir) {
    at = i; while (STEPS[at] && STEPS[at].on && !target()) at += dir || 1;
    if (at >= STEPS.length) return end(); if (at < 0) at = 0;
    var s = STEPS[at], el = target();
    $('tour-step').textContent = 'Step ' + (at + 1) + ' of ' + STEPS.length; $('tour-title').textContent = s.title; $('tour-body').textContent = s.body;
    $('tour-back').hidden = at === 0; $('tour-next').textContent = at === 0 ? 'Show me' : at === STEPS.length - 1 ? 'Done' : 'Next';
    if (el && s.on !== 'help') { var r = el.getBoundingClientRect(), room = innerHeight - 90; scrollTo({ top: Math.max(0, scrollY + r.top - (r.height < room - 260 ? 90 + (room - 240 - r.height) / 2 : 84)), behavior: calm() ? 'auto' : 'smooth' }); }
    placeCard(); $('tour-card').focus({ preventScroll: true });
  }
  function start() { back = document.activeElement; $('tour').hidden = false; $('types').open = false; show(0, 1); }
  function end() { try { localStorage.setItem(KEY, '1'); } catch (e) {} $('tour').hidden = true; if (back && back.isConnected) back.focus({ preventScroll: true }); }
  function first() {
    var seen = false, ask = false;
    try { seen = localStorage.getItem(KEY) === '1'; } catch (e) {}
    try { ask = new URLSearchParams(location.search).get('tour') === '1'; } catch (e) {}
    // Don't interrupt someone who has already started using the page.
    if (first.done || (!ask && (seen || scrollY > 200 || $('address').value || document.activeElement !== document.body))) return;
    first.done = true; start();
  }
  $('tour-next').onclick = function () { show(at + 1, 1); }; $('tour-back').onclick = function () { show(at - 1, -1); }; $('tour-skip').onclick = end;
  addEventListener('scroll', follow, { passive: true }); addEventListener('resize', follow);
  document.addEventListener('keydown', function (e) {
    if ($('tour').hidden) return;
    if (e.key === 'Escape') end(); else if (e.key === 'ArrowRight' || (e.key === 'Enter' && e.target.tagName !== 'BUTTON')) { e.preventDefault(); show(at + 1, 1); } else if (e.key === 'ArrowLeft' && at) show(at - 1, -1);
    else if (e.key === 'Tab') { var b = Array.from($('tour-card').querySelectorAll('button')).filter(function (x) { return !x.hidden; }), i = b.indexOf(document.activeElement); e.preventDefault(); b[(i + (e.shiftKey ? -1 : 1) + b.length) % b.length].focus(); }
  });
  root.CH311_TOUR = { start: start, first: first };
})(window);
