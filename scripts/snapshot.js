/* Saves one day's copy of ANC 1A 311 data to snapshot.json. Run by the daily workflow:
 *   node scripts/snapshot.js snapshot.json */
const fs = require('fs'), path = require('path');
const cfg = require('../js/config.js'), data = require('../js/data.js'), engine = require('../js/engine.js');
(async () => {
  const now = Date.now(), smds = await data.loadBoundaries(cfg), locate = data.locator(smds);
  // Far enough back to compare this year's grades and trends with the year before.
  const d = new Date(now), from = Math.min(engine.period(now, cfg).priorStart, +new Date(d.getFullYear() - 1, d.getMonth() - 11, 1));
  const res = await data.loadRange(cfg, locate.envelope, from, now + 864e5);
  // Never publish a partial copy: yesterday's complete one is better.
  if (res.missingPages) throw new Error(res.missingPages + ' pages missing');
  const snap = data.packSnapshot(res.rows, smds, locate, { generated: now, from: from });
  if (snap.rows.length < 1000) throw new Error('Only ' + snap.rows.length + ' ANC 1A records. Not saving.');
  const out = path.resolve(process.argv[2] || 'snapshot.json');
  fs.writeFileSync(out, JSON.stringify(snap));
  console.log('Saved ' + snap.rows.length + ' requests, ' + Math.round(fs.statSync(out).size / 1024) + ' KB');
})().catch(e => { console.error('Snapshot not saved. ' + e.message); process.exit(1); });
