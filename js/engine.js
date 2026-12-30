/* Service grade engine, version 4: calendar year, adjusted for change from the year before. No page code here, so it can be tested on its own:
 *   node tests/run.js
 * Input: requests shaped by data.js. Output: a 0-100 score and letter for each unit
 * (a district or an agency), with the parts that made it. */
(function (root) {
  var DAY = 864e5;
  var SETTINGS = {
    maturityDays: 14, repeatDays: 30, repeatMeters: 50,
    weights: { onTime: 0.25, resolution: 0.17, integrity: 0.17, durability: 0.13, backlog: 0.14, timeToClose: 0.14 },
    priority: { EMERGENCY: 3, HIGH: 2, URGENT: 2, LOW: 0.75 },
    backlogCurve: [[0, 100], [2, 90], [5, 75], [10, 55], [20, 30], [35, 10], [50, 0]],
    speedCurve: [[0.25, 100], [0.5, 92], [1.0, 72], [1.5, 52], [2.0, 36], [3.0, 16], [4.0, 0]],
    mixMinN: 20,
    confidence: [[100, 'high'], [30, 'moderate'], [0, 'low']],
    bands: [[97, 'A+'], [93, 'A'], [90, 'A-'], [87, 'B+'], [83, 'B'], [80, 'B-'], [77, 'C+'], [73, 'C'], [70, 'C-'], [67, 'D+'], [63, 'D'], [60, 'D-'], [-Infinity, 'F']]
  };
  // Which rules to score by. cfg.scheme names one of these.
  //   weights     how much each measure counts
  //   byService   each request type is scored first, then averaged, so thousands of easy requests can't hide a
  //               service that is failing. A type's say grows with the square root of its volume.
  //   minRequests requests an agency needs in the year to be graded
  //   listedOnly  district grades leave out the agencies left off the report card
  //   paceDays    for speed, a deadline longer than this is treated as this many days
  //   failing     [on-time share, requests, highest score allowed]: a service that size below that share limits the grade
  var SCHEMES = {
    current: { weights: SETTINGS.weights },
    outcomes: { minRequests: 50, weights: { onTime: .40, durability: .20, backlog: .20, timeToClose: .10, resolution: .05, integrity: .05 }, listedOnly: true, paceDays: 30 },
    services: { minRequests: 50, weights: { onTime: .40, durability: .20, backlog: .20, timeToClose: .10, resolution: .05, integrity: .05 }, listedOnly: true, paceDays: 30, byService: true },
    strict: { minRequests: 50, weights: { onTime: .40, durability: .20, backlog: .20, timeToClose: .10, resolution: .05, integrity: .05 }, listedOnly: true, paceDays: 30, byService: true, failing: [50, 50, 79.9] }
  };
  var MIN_SERVICE = 20;   // rarer types are pooled and scored together
  var LABELS = {
    onTime: 'Closed by due date', resolution: 'Resolved', integrity: 'Closures that look real',
    durability: 'Problem stayed fixed (30 days)', backlog: 'Overdue backlog', timeToClose: 'Speed against deadline'
  };
  var has = function (v) { return v !== null && v !== undefined; };
  var clamp = function (x, a, b) { return Math.min(b, Math.max(a, x)); };
  function median(a) { if (!a.length) return null; var s = a.slice().sort(function (x, y) { return x - y; }), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
  function curve(c, x) {
    if (x <= c[0][0]) return c[0][1];
    for (var i = 1; i < c.length; i++) if (x <= c[i][0]) return c[i - 1][1] + (x - c[i - 1][0]) / (c[i][0] - c[i - 1][0]) * (c[i][1] - c[i - 1][1]);
    return c[c.length - 1][1];
  }
  function shrink(v, n, prior, k) { return !has(v) ? (has(prior) && k ? prior : null) : (!has(prior) || !k ? v : (n * v + k * prior) / (n + k)); }
  function rate(rows, pred, w) { var a = 0, b = 0; rows.forEach(function (r) { var x = w ? w(r) : 1; b += x; if (pred(r)) a += x; }); return b ? 100 * a / b : null; }
  function starts(list, type) { type = type.toLowerCase(); return list.some(function (p) { return type.indexOf(p.toLowerCase()) === 0; }); }
  function meters(a, b) {
    var r = Math.PI / 180, x = (b.lng - a.lng) * r * Math.cos((a.lat + b.lat) / 2 * r), y = (b.lat - a.lat) * r;
    return Math.sqrt(x * x + y * y) * 6371000;
  }

  // Work out the facts about each request opened from `start` up to `now`, as things stood at
  // `now`. For last year that means a request closed later still counts as open, so
  // both years are judged with the same amount of time to finish the work.
  function prepare(requests, cfg, start, now) {
    var rows = requests.filter(function (r) { return !r.setAside && r.addedRaw >= start && r.addedRaw < now; }).map(function (r) {
      var isClosed = !r.open && (!r.resolvedRaw || r.resolvedRaw <= now);
      var closed = isClosed && !!r.resolvedRaw, ms = closed ? r.resolvedRaw - r.addedRaw : null;
      var due = r.dueRaw || null;
      return {
        req: r, smd: r.smd, agency: r.agency, type: r.type, lat: r.lat, lng: r.lng,
        added: r.addedRaw, closed: closed ? r.resolvedRaw : null, isClosed: isClosed, due: due,
        days: closed && ms >= 0 ? ms / DAY : null,
        tooSoon: closed && ms >= 0 && ms < cfg.tooSoonMinutes * 6e4 && !starts(cfg.fastCloseOk, r.type),
        impossible: closed && ms < 0,
        met: !!(closed && due && ms >= 0 && r.resolvedRaw <= due),
        lateDays: !isClosed && due && due < now ? (now - due) / DAY : 0,
        slaDays: due ? (due - r.addedRaw) / DAY : null,
        w: SETTINGS.priority[String(r.priority || '').toUpperCase()] || 1,
        durable: starts(cfg.durabilityTypes, r.type)
      };
    });
    var groups = {};
    rows.forEach(function (r) { if (r.durable) (groups[r.type] = groups[r.type] || []).push(r); });
    rows.forEach(function (r) {
      r.judged = r.durable && !!r.closed && now - r.closed >= SETTINGS.repeatDays * DAY;
      r.repeated = r.judged && groups[r.type].some(function (c) {
        var gap = c.added - r.closed;
        if (c === r || gap <= 0 || gap > SETTINGS.repeatDays * DAY) return false;
        return r.req.addressId && c.req.addressId ? r.req.addressId === c.req.addressId : meters(r, c) <= SETTINGS.repeatMeters;
      });
    });
    return rows;
  }

  // Score each service on its own, then average them.
  function measureByService(rows, now, sch) {
    var all = measure(rows, now, sch), t = {}, groups = {};
    rows.forEach(function (r) { (t[r.type] = t[r.type] || []).push(r); });
    Object.keys(t).forEach(function (k) { var g = t[k].length >= MIN_SERVICE ? k : 'Everything else'; groups[g] = (groups[g] || []).concat(t[k]); });
    // A handful of odd requests shouldn't stand as a service of their own; fold them into the biggest one.
    var rest = groups['Everything else'], big = Object.keys(groups).filter(function (k) { return k !== 'Everything else'; }).sort(function (a, b) { return groups[b].length - groups[a].length; })[0];
    if (rest && big && rest.length < MIN_SERVICE) { groups[big] = groups[big].concat(rest); delete groups['Everything else']; }
    var ms = Object.keys(groups).map(function (k) { var m = measure(groups[k], now, sch); m.name = k; return m; });
    ['onTime', 'resolution', 'integrity', 'durability', 'backlog', 'timeToClose'].forEach(function (key) {
      var a = 0, b = 0, by = {};
      ms.forEach(function (m) { var x = m[key], v = key === 'onTime' ? x.plain : key === 'backlog' && has(x.v) ? Math.min(100, x.v) : x.v; if (!has(v) || !x.n) return; var w = Math.sqrt(x.n); a += w * v; b += w; by[m.name] = { w: w, v: v, n: x.n }; });
      all[key].v = b ? a / b : null; all[key].by = by;
    });
    return all;
  }
  function measure(rows, now, sch) {
    var S = SETTINGS;
    var closures = rows.filter(function (r) { return r.closed; });
    var due = rows.filter(function (r) { return r.due && (r.due <= now || r.met); });
    var mature = rows.filter(function (r) { return now - r.added >= S.maturityDays * DAY || (r.due && r.due < now); });
    var judged = rows.filter(function (r) { return r.judged; });
    var late = rows.filter(function (r) { return r.lateDays > 0; });
    var speed = closures.filter(function (r) { return !r.tooSoon && !r.impossible && r.slaDays > 0; }).map(function (r) { return clamp(r.days / Math.min(r.slaDays, sch.paceDays || Infinity), 0, 10); });
    var met = function (r) { return r.met; }, w = function (r) { return r.w; };
    var mix = {};
    due.forEach(function (r) { var m = mix[r.type] = mix[r.type] || { n: 0, met: 0 }; m.n++; if (r.met) m.met++; });
    var suspect = closures.filter(function (r) { return r.tooSoon || r.impossible; }).length;
    var idx = late.reduce(function (s, r) { return s + (r.lateDays > 90 ? 3 : r.lateDays > 30 ? 2 : 1); }, 0);
    return {
      n: rows.length, open: rows.length - rows.filter(function (r) { return r.isClosed; }).length,
      onTime: { n: due.length, v: rate(due, met, w), plain: rate(due, met), mix: mix },
      resolution: { n: mature.length, v: rate(mature, function (r) { return r.isClosed; }) },
      integrity: { n: closures.length, v: closures.length ? 100 * (1 - suspect / closures.length) : null, suspect: suspect },
      durability: { n: judged.length, v: rate(judged, function (r) { return !r.repeated; }), repeated: judged.filter(function (r) { return r.repeated; }).length },
      backlog: { n: rows.length, v: rows.length ? 100 * idx / rows.length : null, late: late.length, late90: late.filter(function (r) { return r.lateDays > 90; }).length },
      timeToClose: { n: speed.length, v: median(speed) },
      medianDays: median(closures.filter(function (r) { return r.days !== null; }).map(function (r) { return r.days; })),
      noDue: rows.filter(function (r) { return !r.due; }).length
    };
  }
  function letter(score) { for (var i = 0; i < SETTINGS.bands.length; i++) if (score >= SETTINGS.bands[i][0]) return SETTINGS.bands[i][1]; }

  function score(m, pool, k, adjustMix, sch) {
    var S = SETTINGS, parts = [], p = pool || {};
    var pv = function (key) { return p[key] ? p[key].v : null; };
    var pct = function (v) { return has(v) ? v.toFixed(0) + '%' : 'no data'; };
    var push = function (key, s, raw, n, notes) { parts.push({ key: key, label: LABELS[key], weight: sch.weights[key], score: has(s) ? clamp(s, 0, 100) : null, raw: raw, n: n, notes: notes }); };
    var pull = function (key, before, after, notes) { if (has(before) && has(after) && Math.abs(before - after) >= 1) notes.push('evened toward the ANC average because of low volume (' + before.toFixed(0) + ' → ' + after.toFixed(0) + ')'); return after; };

    var notes = [], v = m.onTime.v;
    if (adjustMix && has(v) && p.onTime && m.onTime.n >= S.mixMinN) {
      var exp = 0, n = 0;
      if (m.onTime.by) Object.keys(m.onTime.by).forEach(function (t) { var q = p.onTime.by[t] || p.onTime.by['Everything else'], x = m.onTime.by[t]; if (q) { exp += x.w * q.v; n += x.w; } });
      else Object.keys(m.onTime.mix).forEach(function (t) { var q = p.onTime.mix[t]; if (q) { exp += m.onTime.mix[t].n * 100 * q.met / q.n; n += m.onTime.mix[t].n; } });
      if (n) {
        var adj = clamp(pv('onTime') + v - exp / n, 0, 100);
        if (Math.abs(adj - v) >= 1) notes.push('adjusted for request types: this mix would average ' + (exp / n).toFixed(0) + '% across ANC 1A');
        v = adj;
      }
    }
    push('onTime', pull('onTime', v, shrink(v, m.onTime.n, pv('onTime'), k), notes), has(m.onTime.plain) ? (m.onTime.by ? pct(m.onTime.plain) + ' of all requests, or ' + pct(m.onTime.v) + ' when each service is scored on its own' : pct(m.onTime.plain) + ' of requests with a deadline') : 'no data', m.onTime.n, notes);
    ['resolution', 'integrity', 'durability'].forEach(function (key) {
      var nt = [], x = m[key];
      if (key === 'integrity' && x.suspect) nt.push(x.suspect + ' closed within an hour or dated before they opened');
      if (key === 'durability' && x.repeated) nt.push(x.repeated + ' came back at the same address');
      push(key, pull(key, x.v, shrink(x.v, x.n, pv(key), k), nt), pct(x.v), x.n, nt);
    });
    var b = shrink(m.backlog.v, m.backlog.n, pv('backlog'), k);
    push('backlog', has(b) ? curve(S.backlogCurve, b) : null, m.backlog.late + ' overdue', m.backlog.n, m.backlog.late90 ? [m.backlog.late90 + ' by more than 90 days, which count triple'] : []);
    var t = shrink(m.timeToClose.v, m.timeToClose.n, pv('timeToClose'), k);
    push('timeToClose', has(t) ? curve(S.speedCurve, t) : null, has(m.timeToClose.v) ? 'typical request uses ' + (m.timeToClose.v * 100).toFixed(0) + '% of time allowed' : 'no data', m.timeToClose.n, []);
    var use = parts.filter(function (x) { return has(x.score); }), sum = use.reduce(function (s, x) { return s + x.weight; }, 0);
    parts.forEach(function (x) { x.share = has(x.score) && sum ? x.weight / sum : 0; });
    // Services with enough volume that miss the deadline more often than the rule allows.
    var fl = sch.failing || [50, 50], failing = Object.keys(m.onTime.mix).filter(function (t) { var q = m.onTime.mix[t]; return q.n >= fl[1] && 100 * q.met / q.n < fl[0]; })
      .map(function (t) { var q = m.onTime.mix[t]; return { type: t, n: q.n, rate: 100 * q.met / q.n }; }).sort(function (x, y) { return y.n - x.n; });
    var total = m.n && sum ? Math.round(use.reduce(function (s, x) { return s + x.share * x.score; }, 0) * 10) / 10 : null;
    return { score: total, grade: has(total) ? letter(total) : null, parts: parts, m: m, n: m.n, failing: failing,
      confidence: S.confidence.filter(function (c) { return m.n >= c[0]; })[0][1] };
  }

  // Which dates are graded, and the matching dates a year earlier.
  function period(now, cfg) {
    var d = new Date(now), y = d.getFullYear(), whole = d.getMonth() + 1 < (cfg.newYearGradesStart || 1);
    if (whole) y--;
    var end = whole ? new Date(y + 1, 0, 1) : d;
    var before = whole ? new Date(y, 0, 1) : new Date(y - 1, d.getMonth(), d.getDate(), d.getHours(), d.getMinutes());
    return { year: y, whole: whole, start: +new Date(y, 0, 1), end: +end, priorStart: +new Date(y - 1, 0, 1), priorEnd: +before };
  }

  // The last so many days, and the same days a year earlier.
  function recentPeriod(now, cfg) {
    var d = new Date(now), n = cfg.recentDays, back = new Date(d.getFullYear() - 1, d.getMonth(), d.getDate(), d.getHours(), d.getMinutes());
    return { recent: true, year: d.getFullYear(), start: now - n * DAY, end: +now, priorStart: +back - n * DAY, priorEnd: +back };
  }

  function scoreYear(requests, cfg, start, end) {
    var sch = SCHEMES[cfg.scheme] || SCHEMES.current, hide = cfg.reportCardHide || [], work = sch.byService ? measureByService : measure;
    var rows = prepare(requests, cfg, start, end), dist = sch.listedOnly ? rows.filter(function (r) { return hide.indexOf(r.agency) < 0; }) : rows, pool = work(dist, end, sch), out = { smd: {}, agency: {} };
    var by = function (key, list) { var o = {}; list.forEach(function (r) { (o[r[key]] = o[r[key]] || []).push(r); }); return o; };
    var s = by('smd', dist), a = by('agency', rows);
    Object.keys(s).forEach(function (id) { out.smd[id] = score(work(s[id], end, sch), pool, 25, true, sch); });
    // Agencies do different work, so they are not evened toward an average or mix-adjusted.
    Object.keys(a).forEach(function (id) { out.agency[id] = score(work(a[id], end, sch), null, 0, false, sch); });
    return out;
  }

  // hasPrior: whether last year's records are loaded. Without them the score is this year's alone.
  function gradeRecent(requests, cfg, now, hasPrior) { return gradeAll(requests, cfg, now, hasPrior, recentPeriod(now, cfg)); }
  function gradeAll(requests, cfg, now, hasPrior, dates) {
    var p = dates || period(now, cfg), cur = scoreYear(requests, cfg, p.start, p.end);
    var was = hasPrior ? scoreYear(requests, cfg, p.priorStart, p.priorEnd) : { smd: {}, agency: {} };
    ['smd', 'agency'].forEach(function (kind) {
      Object.keys(cur[kind]).forEach(function (id) {
        var g = cur[kind][id], b = was[kind][id], min = p.recent ? cfg.recentMinRequests : (SCHEMES[cfg.scheme] || {}).minRequests || cfg.agencyMinRequests;
        g.yearScore = g.score; g.before = null; g.change = null; g.adjust = 0;
        if (kind === 'agency' && g.n < min) { g.score = null; g.grade = null; g.tooFew = true; return; }
        if (b && b.score !== null && b.n >= min && g.score !== null) {
          g.before = b;
          g.change = Math.round((g.score - b.score) * 10) / 10;
          // the 90-day score is shown as earned; its change from last year is stated beside it, not added in
          g.adjust = p.recent ? 0 : Math.round(clamp(g.change * cfg.changeWeight, -cfg.changeCap, cfg.changeCap) * 10) / 10;
          g.score = Math.round(clamp(g.score + g.adjust, 0, 100) * 10) / 10;
          g.grade = letter(g.score);
        }
        // Only an agency is limited: a district's services are run by several agencies.
        var lim = (SCHEMES[cfg.scheme] || {}).failing;
        if (kind === 'agency' && lim && g.failing.length && g.score > lim[2]) { g.limitedFrom = g.score; g.score = lim[2]; g.grade = letter(g.score); }
      });
    });
    cur.period = p;
    return cur;
  }
  var api = { gradeAll: gradeAll, gradeRecent: gradeRecent, period: period, letter: letter, SETTINGS: SETTINGS, SCHEMES: SCHEMES, LABELS: LABELS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CH311_ENGINE = api;
})(typeof window !== 'undefined' ? window : globalThis);
