/* Trends view: monthly volume, monthly on-time rate and the biggest changes by type. */
(function (root) {
  var D = root.CH311_DATA, NOW = '#13716f', WAS = '#f0a83a';
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var mon = function (d) { return d.toLocaleDateString('en-US', { month: 'short' }); };
  var full = function (d) { return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }); };
  function nice(max) { var p = Math.pow(10, Math.floor(Math.log10(max || 1))), m = max / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 4 ? 4 : m <= 5 ? 5 : m <= 8 ? 8 : 10) * p; }

  function frame(W, H, max, fmt, cur) {
    var L = 42, R = 10, T = 12, B = 26, w = W - L - R, h = H - T - B, step = w / cur.length;
    var y = function (v) { return T + h - v / max * h; }, x = function (i) { return L + step * (i + 0.5); };
    var s = '';
    for (var k = 0; k <= 4; k++) {
      var v = max * k / 4;
      s += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="' + (k ? '#e9ecef' : '#b6c0cb') + '"/>' +
        '<text x="' + (L - 7) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + fmt(v) + '</text>';
    }
    cur.forEach(function (m, i) { if (step < 32 && i % 2 === 0) return; s += '<text x="' + x(i) + '" y="' + (H - 7) + '" text-anchor="middle">' + mon(m.start) + (i === cur.length - 1 ? '*' : '') + '</text>'; });
    return { s: s, x: x, y: y, step: step, T: T, h: h };
  }
  function bars(W, H, cur, pri) {
    var max = nice(Math.max.apply(0, cur.concat(pri || []).map(function (m) { return m.n; }).concat(4)));
    var f = frame(W, H, max, function (v) { return Math.round(v).toLocaleString(); }, cur), s = f.s, bw = Math.min(16, f.step * 0.34);
    var bar = function (cx, v, c) {
      var top = f.y(v), hh = f.T + f.h - top, r = Math.min(3, hh);
      return hh <= 0 ? '' : '<path fill="' + c + '" d="M' + cx + ' ' + (top + hh) + 'V' + (top + r) + 'q0 -' + r + ' ' + r + ' -' + r + 'h' + (bw - 2 * r) + 'q' + r + ' 0 ' + r + ' ' + r + 'V' + (top + hh) + 'z"/>';
    };
    cur.forEach(function (m, i) {
      if (pri) s += bar(f.x(i) - bw - 1, pri[i].n, WAS);
      s += bar(pri ? f.x(i) + 1 : f.x(i) - bw / 2, m.n, NOW);
    });
    return { s: s, f: f };
  }
  function lines(W, H, cur, pri) {
    var f = frame(W, H, 100, function (v) { return v + '%'; }, cur), s = f.s;
    var line = function (arr, c) {
      var d = '', pen = false, dots = '';
      arr.forEach(function (m, i) {
        if (m.rate === null) { pen = false; return; }
        d += (pen ? 'L' : 'M') + f.x(i) + ' ' + f.y(m.rate); pen = true;
        dots += '<circle cx="' + f.x(i) + '" cy="' + f.y(m.rate) + '" r="4" fill="' + c + '" stroke="#fff" stroke-width="2"/>';
      });
      return '<path d="' + d + '" fill="none" stroke="' + c + '" stroke-width="2"/>' + dots;
    };
    if (pri) s += line(pri, WAS);
    s += line(cur, NOW);
    return { s: s, f: f };
  }

  function draw(el, o) {
    var starts = D.monthStarts(o.now, 12), end = o.now + 1, cur = D.monthly(o.current, starts, end, o.now), pri = null;
    if (o.prior) {
      var back = function (d) { return new Date(d.getFullYear() - 1, d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()); };
      pri = D.monthly(o.prior, starts.map(back), +back(new Date(o.now)), +back(new Date(o.now)));
    }
    var W = Math.max(300, Math.min(el.clientWidth || 600, 1180)), two = W > 760, cw = two ? (W - 56) / 2 : W, H = 240;
    var yr = function (a) { var p = a[0].start, q = a[a.length - 1].start; return p.getFullYear() === q.getFullYear() ? String(q.getFullYear()) : mon(p) + ' ' + p.getFullYear() + '–' + mon(q) + ' ' + q.getFullYear(); };
    var legend = '<div class="tr-legend"><span><i style="background:' + NOW + '"></i>' + yr(cur) + '</span>' + (pri ? '<span><i style="background:' + WAS + '"></i>' + yr(pri) + '</span>' : '') + '</div>';
    var card = function (title, note, c, label, key) {
      var hits = cur.map(function (m, i) { return '<rect data-i="' + i + '" x="' + (c.f.x(i) - c.f.step / 2) + '" y="' + c.f.T + '" width="' + c.f.step + '" height="' + c.f.h + '" fill="transparent"/>'; }).join('');
      return '<section class="tr-card" data-k="' + key + '"><h3>' + title + '</h3><p>' + note + '</p>' + legend +
        '<div class="tr-plot"><svg viewBox="0 0 ' + cw + ' ' + H + '" width="100%" role="img" aria-label="' + label + '">' + c.s + hits + '</svg><div class="tr-tip" hidden></div></div>' + (key === 'rate' ? lowNote : '') + '</section>';
    };
    var total = function (a) { return a.reduce(function (s, m) { return s + m.n; }, 0); }, sum = function (a, k) { return a.reduce(function (s, m) { return s + m[k]; }, 0); };
    var pct = function (a) { var d = sum(a, 'due'); return d ? 100 * sum(a, 'met') / d : null; };
    var nT = total(cur), pT = pri ? total(pri) : null, nR = pct(cur), pR = pri ? pct(pri) : null;
    var volNote = nT.toLocaleString() + ' requests' + (pT ? ', ' + (nT === pT ? 'the same as' : Math.abs(Math.round(100 * (nT - pT) / pT)) + '% ' + (nT > pT ? 'more than' : 'fewer than')) + ' the same months a year earlier (' + pT.toLocaleString() + ')' : '') + '.';
    var otNote = nR === null ? 'No requests with a due date.' : nR.toFixed(0) + '% closed by the agency’s due date' + (pR === null ? '' : ', compared with ' + pR.toFixed(0) + '% a year earlier') + '.';
    var lowNote = '';
    // Name the low point and what drove it, when one month falls well below the rest.
    var low = cur.reduce(function (a, m, i) { return m.due >= 30 && (a < 0 || m.rate < cur[a].rate) ? i : a; }, -1);
    if (low >= 0 && nR - cur[low].rate >= 12) {
      var a0 = +starts[low], b0 = low < 11 ? +starts[low + 1] : end, why = {}, missed = 0;
      o.current.forEach(function (r) { if (!r.setAside && r.addedRaw >= a0 && r.addedRaw < b0 && r.dueRaw && r.dueRaw <= o.now && !(r.resolvedRaw && r.resolvedRaw <= r.dueRaw)) { missed++; why[r.type] = (why[r.type] || 0) + 1; } });
      var top = Object.keys(why).sort(function (x, y) { return why[y] - why[x]; })[0];
      lowNote = '<p class="tr-low">The low point was ' + full(starts[low]) + ', at ' + cur[low].rate.toFixed(0) + '%' + (why[top] >= missed * .25 ? ': ' + why[top].toLocaleString() + ' of the ' + missed.toLocaleString() + ' late requests were “' + esc(top) + '.”' : '.') + '</p>';
    }

    var h = '<div class="tr-grid" style="grid-template-columns:' + (two ? '1fr 1fr' : '1fr') + '">' +
      card('Requests opened each month', volNote, bars(cw, H, cur, pri), 'Requests opened per month. Values are in the table below.', 'n') +
      card('Closed on time, by month opened', otNote, lines(cw, H, cur, pri), 'Share closed by the due date, per month. Values are in the table below.', 'rate') + '</div>' +
      '<p class="tr-foot">* ' + full(starts[11]) + ' is through ' + new Date(o.now).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + (pri ? ', and the year before is cut at the same date' : '') + '. Duplicates, cancellations and transfers are left out. Requests that aren’t due yet don’t count in the on-time share.</p>';

    if (pri) {
      var t = {}, add = function (list, k, a, b) { list.forEach(function (r) { if (r.setAside || r.addedRaw < a || r.addedRaw >= b) return; (t[r.type] = t[r.type] || { n: 0, p: 0 })[k]++; }); };
      add(o.current, 'n', +starts[0], end); add(o.prior, 'p', +pri[0].start, +back(new Date(o.now)));
      var rows = Object.keys(t).map(function (k) { return { k: k, n: t[k].n, p: t[k].p, d: t[k].n - t[k].p }; }).filter(function (r) { return r.d; })
        .sort(function (a, b) { return Math.abs(b.d) - Math.abs(a.d); }).slice(0, 10);
      if (rows.length) h += '<section class="tr-card"><h3>Biggest changes by request type</h3><p>Same months, this year against last. When DC renames a type, the old and new names are counted together. A type with 0 the year before is new.</p><div class="tr-scroll"><table><thead><tr><th scope="col">Request type</th><th scope="col">' + yr(cur) + '</th><th scope="col">' + yr(pri) + '</th><th scope="col">Change</th></tr></thead><tbody>' +
        rows.map(function (r) { return '<tr><th scope="row">' + esc(r.k) + '</th><td>' + r.n.toLocaleString() + '</td><td>' + r.p.toLocaleString() + '</td><td>' + (r.d > 0 ? '+' : '−') + Math.abs(r.d).toLocaleString() + '</td></tr>'; }).join('') + '</tbody></table></div></section>';
    }
    var R = function (v) { return v === null ? '—' : v.toFixed(0) + '%'; };
    h += '<details class="tr-card"><summary>Monthly figures as a table</summary><div class="tr-scroll"><table><thead><tr><th scope="col">Month</th><th scope="col">Requests</th>' + (pri ? '<th scope="col">Year before</th>' : '') + '<th scope="col">On time</th>' + (pri ? '<th scope="col">Year before</th>' : '') + '</tr></thead><tbody>' +
      cur.map(function (m, i) { return '<tr><th scope="row">' + full(m.start) + '</th><td>' + m.n.toLocaleString() + '</td>' + (pri ? '<td>' + pri[i].n.toLocaleString() + '</td>' : '') + '<td>' + R(m.rate) + '</td>' + (pri ? '<td>' + R(pri[i].rate) + '</td>' : '') + '</tr>'; }).join('') + '</tbody></table></div></details>';
    var open = el.querySelector('details') && el.querySelector('details').open;
    el.innerHTML = h;
    if (open) el.querySelector('details').open = true;

    el.querySelectorAll('.tr-plot').forEach(function (p) {
      var key = p.parentNode.getAttribute('data-k'), tip = p.querySelector('.tr-tip');
      p.addEventListener('pointermove', function (e) {
        var i = e.target.getAttribute && e.target.getAttribute('data-i');
        if (i === null) { tip.hidden = true; return; }
        var f = function (m) { return key === 'n' ? m.n.toLocaleString() + ' requests' : (m.rate === null ? 'none due yet' : m.rate.toFixed(1) + '% on time (' + m.met + ' of ' + m.due + ')'); };
        tip.innerHTML = '<b>' + full(cur[i].start) + '</b>' + f(cur[i]) + (pri ? '<b>' + full(pri[i].start) + '</b>' + f(pri[i]) : '');
        tip.hidden = false;
        var b = p.getBoundingClientRect(), x = e.clientX - b.left;
        tip.style.left = Math.max(0, Math.min(b.width - tip.offsetWidth, x + (x > b.width / 2 ? -tip.offsetWidth - 14 : 14))) + 'px';
        tip.style.top = '8px';
      });
      p.addEventListener('pointerleave', function () { tip.hidden = true; });
    });
  }
  root.CH311_TRENDS = { draw: draw };
})(window);
