// Frame-by-frame comparison of a clip on the source skeleton and on our character (the same view as /lab's
// "Compare with the source animation").   node tests/retarget-compare.mjs [clip ...] [--old=<url of another clip file>]
// For a whole cycle, 96 moments, the same body measurements are taken from three figures: the source skeleton (scaled
// to our leg length), our character with the plain retarget (or, with --old, another clip file such as the previous
// retarget), and our character with the clip the game plays. Listed per measurement: its range over the cycle on the
// source, and for both characters the average offset from the source and the largest difference left once that
// offset is removed. Results also go to artifacts/gait/compare-<label>.json.
import fs from 'node:fs';
import { launch, URL } from './lib.mjs';
const args = process.argv.slice(2);
const old = (args.find((a) => a.startsWith('--old=')) ?? '').slice(6);
const all = args.includes('--all');
const clips = args.filter((a) => !a.startsWith('--'));
const { browser, page, errors } = await launch({ width: 1280, height: 800 });
await page.goto(`${URL}/lab?test=1`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__DARB__ && window.__DARB__.ready === true, null, { timeout: 90000 });
const out = await page.evaluate(async ({ clips, old }) => {
  const lab = window.__DARB__.lab, res = [];
  for (const c of clips) {
    try { await lab.setCompare(c, old || undefined); res.push(lab.compare.report(96)); } catch (e) { res.push({ clip: c, error: String(e) }); }
  }
  return res;
}, { clips: clips.length ? clips : ['walk', 'run', 'sprint', 'rifleWalk', 'rifleRun'], old });
await browser.close();
fs.mkdirSync('artifacts/gait', { recursive: true });
fs.writeFileSync(`artifacts/gait/compare-${old ? 'old' : 'new'}.json`, JSON.stringify(out, null, 1));
const f = (v) => (Number.isFinite(v) ? v.toFixed(1) : '   -').padStart(6);
for (const r of out) {
  if (r.error) { console.log(`\n${r.clip}: ${r.error}`); continue; }
  console.log(`\n=== ${r.clip}  (source ${r.source}.glb)   middle figure: ${r.middle}`);
  console.log(`${'measurement'.padEnd(34)} source range | ${r.middle.padEnd(18)} offset  diff  range | game clip  offset  diff  range`);
  for (const row of r.rows) {
    // a difference is worth listing when it is more than 1 cm / 2 degrees in offset or in shape
    const lim = row.unit === 'cm' ? 1 : 2;
    const mark = (o, d) => (Math.abs(o) > lim || d > lim ? '*' : ' ');
    if (!all && mark(row.plainOffset, row.plainDiff) === ' ' && mark(row.gameOffset, row.gameDiff) === ' ') continue;
    console.log(`${`${row.label} (${row.unit})`.padEnd(34)} ${f(row.sourceRange)}       | ${''.padEnd(18)} ${f(row.plainOffset)} ${f(row.plainDiff)} ${f(row.plainRange)} ${mark(row.plainOffset, row.plainDiff)}|           ${f(row.gameOffset)} ${f(row.gameDiff)} ${f(row.gameRange)} ${mark(row.gameOffset, row.gameDiff)}`);
  }
}
if (errors.length) console.log('ERRORS:', errors.slice(0, 8).join('\n'));
process.exit(errors.length ? 1 : 0);
