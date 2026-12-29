/* Draws the 311 dashboard logo files.  node scripts/logo.js scripts/letters.json */
const fs = require('fs'), path = require('path'), { house } = require('./houses.js'), lockup = require('./lockup.js'), T = JSON.parse(fs.readFileSync(process.argv[2])), dir = path.join(__dirname, '../img');
const SK = {
  reversed: { house: '#fff', hi: '#5cc3be', name: '#fff', data: '#f0a83a', sub: '#7fd3ce', line: '#f8c96f', bubble: '#f8c96f', late: '#ea7358', text: '#161d38', paper: '#161d38' },
  color: { house: '#1e2747', hi: '#1c8c8a', name: '#161d38', data: '#c4472c', sub: '#13716f', line: '#1e2747', bubble: '#f0a83a', late: '#d2553a', text: '#161d38', paper: '#fff' }
};
const ROW = [['cornice', 28, 40], ['gable', 28, 64], ['cornice', 28, 47], ['turret', 30, 74], ['mansard', 28, 60]];
// Rowhouses with a map pin over each request. The site's data line runs through the pins.
function mark(k, x0, base) {
  const s = SK[k], pin = ([x, y], f) => `<path d="M${x} ${y + 22}c-3-8.500-11.500-13-11.500-22a11.500 11.500 0 1 1 23 0c0 9-8.500 13.500-11.500 22z" fill="${f}" stroke="${s.paper}" stroke-width="1.6"/><circle cx="${x}" cy="${y}" r="4.4" fill="${s.paper}"/>`; let x = x0, o = '', p = [];
  ROW.forEach(([kind, w, h], i) => { const f = i === 1 ? s.hi : s.house; o += house(kind, x, w, h, base, { fill: f, stroke: f, sw: .6, win: s.paper, detail: s.paper, floor: 16 }); p.push([x + (kind === 'turret' ? w * .25 : w / 2), base - h - (i % 2 ? 12 : 26)]); x += w + 3; });
  o += `<path d="M${p.map(q => q.join(' ')).join('L')}" fill="none" stroke="${s.line}" stroke-width="3.4" stroke-linejoin="round" stroke-linecap="round"/>` + p.map((q, i) => i % 2 ? `<circle cx="${q[0]}" cy="${q[1]}" r="4.1" fill="${s.paper}" stroke="${s.line}" stroke-width="2.8"/>` : pin(q, i === 2 ? s.late : s.bubble)).join('');
  return { w: x - x0, svg: o };
}
const wrap = (w, h, i, l) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w.toFixed(1)} ${h}" role="img" aria-label="${l}">${i}</svg>`, L = 'Columbia Heights Data, Washington, D.C., DC 311 Requests';
for (const k in SK) { const s = SK[k], t = lockup(T, 'DC 311 Requests', s, 46), m = mark(k, t.w + 18, 110); fs.writeFileSync(`${dir}/logo-${k}.svg`, wrap(t.w + 20 + m.w, 118, t.svg + m.svg, L)); const m2 = mark(k, 4, 110); fs.writeFileSync(`${dir}/mark-${k}.svg`, wrap(m2.w + 10, 114, m2.svg, L)); }
fs.writeFileSync(`${dir}/favicon.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="10" fill="#161d38"/>${house('gable', 6, 24, 30, 58, { fill: '#fff', stroke: '#fff', sw: .5, win: '#161d38', detail: '#fff', floor: 14 })}${house('cornice', 33, 25, 22, 58, { fill: '#5cc3be', stroke: '#5cc3be', sw: .5, win: '#161d38', detail: '#5cc3be', floor: 12 })}<path d="M18 17L45 15" stroke="#f8c96f" stroke-width="3"/><circle cx="18" cy="17" r="4.5" fill="#f8c96f"/><path d="M45 34c-3-7-11-11-11-19a11 11 0 1 1 22 0c0 8-8 12-11 19z" fill="#f8c96f"/><circle cx="45" cy="15" r="4.200" fill="#161d38"/></svg>`);
