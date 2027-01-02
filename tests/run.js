// Quick checks of loading rules and scoring. Run: node tests/run.js
const assert = require('assert'), D = require('../js/data.js'), E = require('../js/engine.js'), cfg = require('../js/config.js');
const DAY = 864e5, H = 36e5, now = Date.parse('2027-06-10T17:00:00Z');
let id = 0;
const rq = o => Object.assign({ id: 'x' + (++id), type: 'Pothole', smd: '1A06', agency: 'DDOT', open: false, setAside: false, addedRaw: now - 60 * DAY, resolvedRaw: now - 58 * DAY, dueRaw: now - 50 * DAY, addressId: id, lat: 38.93, lng: -77.03 }, o);
const many = (n, o) => Array.from({ length: n }, () => rq(typeof o === 'function' ? o() : o));
const test = (n, f) => Promise.resolve().then(f).then(() => console.log('ok   ' + n), e => { console.log('FAIL ' + n + '\n     ' + e.message); process.exitCode = 1; });
(async () => {
  await test('statuses: duplicates, cancellations and transfers are neither open nor done', () => {
    assert.deepEqual(['OPEN', 'IN-PROGRESS', 'CLOSED', 'CLOSED (DUPLICATE)', 'OPEN (DUPLICATE)', 'CANCELED', 'CLOSED (TRANSFERRED)'].map(s => { const r = D.readStatus(s); return r.label + (r.open ? '+' : '') + (r.setAside ? '-' : ''); }),
      ['Open+', 'In progress+', 'Closed', 'Duplicate-', 'Duplicate-', 'Canceled-', 'Transferred-']);
  });
  await test('set-aside requests do not change a grade', () => {
    const a = many(50), b = a.concat(many(40, { setAside: true }));
    assert.equal(E.gradeAll(a, cfg, now).smd['1A06'].score, E.gradeAll(b, cfg, now).smd['1A06'].score);
  });
  await test('on-time follows the due date, even for a fast close', () => {
    const g = E.gradeAll(many(50, { resolvedRaw: now - 60 * DAY + H / 2 }), cfg, now).agency.DDOT;
    assert.equal(g.m.onTime.plain, 100); assert.equal(g.m.integrity.v, 0);
  });
  await test('fast parking enforcement closures are not suspect', () => {
    assert.equal(E.gradeAll(many(50, { type: 'Parking Enforcement', resolvedRaw: now - 60 * DAY + H / 2 }), cfg, now).agency.DDOT.m.integrity.v, 100);
  });
  await test('a repeat pothole counts against the fix; a repeat parking call does not', () => {
    const pair = type => [rq({ type, addressId: 9 }), rq({ type, addressId: 9, addedRaw: now - 50 * DAY, resolvedRaw: now - 49 * DAY })];
    assert.equal(E.gradeAll(pair('Pothole'), cfg, now).smd['1A06'].m.durability.repeated, 1);
    assert.equal(E.gradeAll(pair('Parking Enforcement'), cfg, now).smd['1A06'].m.durability.n, 0);
  });
  await test('agencies below the minimum get no grade', () => assert.equal(E.gradeAll(many(29), cfg, now).agency.DDOT.grade, null));
  await test('grades cover January 1 to today and the same dates last year', () => {
    const p = E.period(now, cfg), day = t => new Date(t).toLocaleDateString('en-CA');
    assert.deepEqual([p.year, day(p.start), day(p.end), day(p.priorStart), day(p.priorEnd)], [2027, '2027-01-01', '2027-06-10', '2026-01-01', '2026-06-10']);
    const g = E.gradeAll(many(40).concat(many(40, { addedRaw: p.start + DAY, resolvedRaw: p.start + 2 * DAY, dueRaw: p.start + 9 * DAY }), many(9, { addedRaw: p.start - DAY })), cfg, now);
    assert.equal(g.agency.DDOT.n, 80);
  });
  await test('in January, grades show the full year just ended', () => {
    const p = E.period(+new Date(2027, 0, 15), cfg);
    assert.equal(p.year, 2026); assert.equal(p.end, +new Date(2027, 0, 1)); assert.equal(p.priorEnd, +new Date(2026, 0, 1));
  });
  const Y = 365 * DAY, late = { resolvedRaw: now - 40 * DAY }, past = o => Object.assign({ addedRaw: now - 60 * DAY - Y, resolvedRaw: now - 58 * DAY - Y, dueRaw: now - 50 * DAY - Y }, o);
  await test('improvement raises a grade, decline lowers it, steady is left alone, and the cap holds', () => {
    const f = (c, b) => E.gradeAll(many(50, c).concat(many(50, b)), cfg, now, true).agency.DDOT;
    const up = f({}, past({ resolvedRaw: now - 40 * DAY - Y })), down = f(late, past()), same = f(late, past({ resolvedRaw: now - 40 * DAY - Y }));
    assert.ok(up.change > 0 && up.score >= up.yearScore); assert.ok(down.change < 0 && down.score < down.yearScore);
    assert.equal(down.adjust, -10); assert.equal(same.change, 0); assert.equal(same.score, same.yearScore);
  });
  await test('last year is judged as it stood then, without credit for later closures', () => {
    const g = E.gradeAll(many(50).concat(many(50, past({ resolvedRaw: now - 100 * DAY }))), cfg, now, true).agency.DDOT;
    assert.equal(g.before.m.resolution.v, 0); assert.equal(g.before.m.backlog.late, 50);
  });
  await test('no comparison without enough requests last year', () => {
    const g = E.gradeAll(many(50).concat(many(29, past())), cfg, now, true).agency.DDOT;
    assert.equal(g.change, null); assert.equal(g.score, g.yearScore);
  });
  await test('roster switches at noon on January 2, 2027', () => {
    assert.equal(cfg.termFor(new Date('2027-01-02T11:59:00-05:00')).label, '2025–2027');
    assert.equal(cfg.termFor(new Date('2027-01-02T12:01:00-05:00')).label, '2027–2029');
    cfg.terms.forEach(t => assert.equal(Object.keys(t.seats).length, 10));
  });
  await test('a request exactly on the ANC line counts as inside', () => {
    const box = [[-77.04, 38.92], [-77.02, 38.921], [-77.02, 38.94], [-77.04, 38.94], [-77.04, 38.92]];
    const f = D.locator([{ id: '1A01', feature: { geometry: { type: 'Polygon', coordinates: [box] } } }]);
    assert.equal(f(-77.03, 38.9205), '1A01'); assert.equal(f(-77.03, 38.93), '1A01'); assert.equal(f(-77.03, 38.9203), null);
  });
  await test('a renamed type is one type, but two in use together stay apart', () => {
    const m = (code, name, day) => ({ code, typeRaw: name, addedRaw: now - day * DAY });
    const a = [m('S1', 'Old name', 300), m('S1', 'Old name', 200), m('S1', 'New name', 199), m('S1', 'New name', 5), m('S2', 'Trees', 300), m('S2', 'Down trees', 100), m('S2', 'Trees', 5)];
    D.joinRenamed(a); assert.deepEqual(a.map(r => r.type), ['New name', 'New name', 'New name', 'New name', 'Trees', 'Down trees', 'Trees']);
  });
  await test('on-time share ignores requests that are not due yet, even if closed', () => {
    const s = [new Date(now - 20 * DAY)], q = (due, done) => ({ addedRaw: now - 10 * DAY, dueRaw: now + due * DAY, resolvedRaw: done === null ? null : now + done * DAY });
    const x = D.monthly([q(-2, -3), q(-2, null), q(5, -4), q(5, null)], s, now, now)[0];
    assert.equal(x.n, 4); assert.equal(x.due, 2); assert.equal(x.rate, 50);
  });
  await test('scoring by service keeps easy volume from hiding a failing service', () => {
    const l = many(400, { agency: 'DPW', type: 'Parking', code: 'P' }).concat(many(100, { agency: 'DPW', type: 'Trash', code: 'T', open: true, resolvedRaw: null, addedRaw: now - 20 * DAY, dueRaw: now - 18 * DAY }));
    const run = s => E.gradeAll(l.map((r, i) => Object.assign({}, r, { id: i })), Object.assign({}, cfg, { scheme: s }), now, false).agency.DPW, a = run('outcomes'), b = run('services'), c = run('strict');
    assert.ok(Math.abs(a.m.onTime.v - 80) < .01); assert.ok(Math.abs(b.m.onTime.v - 100 * 20 / 30) < .01);
    assert.deepEqual(c.failing.map(f => f.type), ['Trash']); assert.ok(c.score <= 79.9);
  });
  await test('the 90-day score covers 90 days, and the same 90 a year earlier', () => {
    const l = many(40, { addedRaw: now - 80 * DAY, resolvedRaw: now - 78 * DAY, dueRaw: now - 70 * DAY }).concat(many(60, { addedRaw: now - 100 * DAY }), many(35, { addedRaw: now - (365 + 50) * DAY, resolvedRaw: now - (365 + 49) * DAY, dueRaw: now - (365 + 40) * DAY }));
    const g = E.gradeRecent(l, cfg, now, true); assert.equal(g.agency.DDOT.n, 40); assert.equal(g.agency.DDOT.before.n, 35);
    assert.equal(g.agency.DDOT.adjust, 0); assert.equal(g.agency.DDOT.score, g.agency.DDOT.yearScore);
    assert.equal(E.gradeRecent(l.slice(0, 20), cfg, now, true).agency.DDOT.grade, null);
  });
  await test('CSV escapes formulas and commas', () => assert.ok(D.csv([rq({ address: '=1+1, x' })], now).includes("\"'=1+1, x\"")));

  await test('website: last 180 days reaches back past January 1, and the grade is the year just ended', async () => {
    const at = +new Date('2027-01-01T18:00:00-05:00'), Real = Date, el = { querySelectorAll: () => [], getElementById: () => null, readyState: 'complete', head: { appendChild: s => setTimeout(s.onload, 0) }, createElement: () => ({}) };
    const row = (id, t, o) => Object.assign({ id, type: 'Pothole', typeRaw: 'Pothole', code: 'S1', smd: '1A06', agency: 'DDOT', open: false, status: 'Closed', statusRaw: 'Closed', setAside: false, addedRaw: t, resolvedRaw: t + DAY, dueRaw: t + 5 * DAY, address: '—', addressId: 1e6 + id, lat: 38.93, lng: -77.03 }, o);
    const last = Array.from({ length: 300 }, (_, i) => row(i, at - (i + 1) * DAY)), ctx = { period: 'window', requests: [{ id: 'new', added: at - H, smd: '1A06' }], asOf: new Date(at), windowStart: at - 180 * DAY };
    ctx.inWindow = ctx.requests.slice();
    const win = { ATD311: { load: async () => ctx, grade: () => ({ smd: { '1A06': { n: 1 } }, anc: {} }), part: u => u } };
    class Fake extends Real { constructor(...a) { a.length ? super(...a) : super(at); } static now() { return at; } }
    new Function('window', 'document', 'localStorage', 'CH311_CONFIG', 'CH311_ENGINE', 'CH311_DATA', 'fetch', 'Date', require('fs').readFileSync(require('path').join(__dirname, '../embed/commissioner-311.js'), 'utf8'))(
      win, el, { getItem: () => null, removeItem() {}, setItem() {} }, cfg, E, { unpackSnapshot: () => [], locator: () => 0, shape: () => last, joinRenamed: r => r }, async () => ({ json: async () => ({ generated: at }) }), Fake);
    const r = await win.ATD311.load('window'), first = Math.min(...r.inWindow.map(q => q.added));
    assert.equal(r.inWindow.length, 181); assert.ok(first >= at - 180 * DAY && first < at - 179 * DAY);
    assert.equal(r.live.p.year, 2026); assert.ok(r.live.p.whole); assert.equal(win.ATD311.grade(r).smd['1A06'].grade, 'A+');
  });

  // A stand-in for DC's server: stalls sometimes, splits years across layers.
  const db = { 18: 1200, 21: 2500, 22: 40 }, calls = {}; let hang = true, dead = false; const jan = Date.parse('2027-01-10T17:00:00Z');
  global.fetch = (u, o) => new Promise((ok, no) => {
    o.signal.addEventListener('abort', () => no(Object.assign(new Error('x'), { name: 'AbortError' })));
    const url = new URL(u), p = url.searchParams, m = /MapServer\/(\d+)\/query/.exec(u), send = j => ok({ ok: true, json: async () => j });
    if (!m) return send({ layers: [[13, 'Last 90 Days'], [18, '2025'], [21, '2026'], [22, '2027']].map(l => ({ id: l[0], name: 'All Service Requests - ' + l[1] })) });
    const n = db[m[1]]; assert.ok(!p.get('returnCountOnly'));
    const off = +p.get('resultOffset'); if (hang && off === 1000 && !calls[m[1]]) { calls[m[1]] = 1; return; }
    if (dead && off === 0 && m[1] === '21') return;
    send({ features: Array.from({ length: Math.max(0, Math.min(1000, n - off)) }, (_, i) => ({ attributes: { OBJECTID: off + i, SERVICEREQUESTID: m[1] + '-' + (off + i) } })) });
  });
  const c = Object.assign({}, cfg, { yearLayers: { 2026: 21 }, timeoutMs: 80, backupMs: 30, tries: 2 });
  await test('January load joins the 2026 and 2027 feeds and survives a stall', async () => {
    const r = await D.loadRange(c, {}, jan - 15 * DAY, jan);
    assert.equal(r.rows.length, 2540); assert.equal(r.missingPages, 0);
    assert.deepEqual([...new Set(r.rows.map(x => x._layer))].sort(), [21, 22]);
  });
  await test('a page that never arrives is reported, not hidden', async () => {
    dead = true; const r = await D.loadRange(c, {}, jan - 15 * DAY, jan);
    assert.equal(r.missingPages, 1); assert.equal(r.rows.length, 1540);
  });
})();
