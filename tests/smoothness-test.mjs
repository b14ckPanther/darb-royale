// Movement smoothness: samples the player after every physics step along several routes and fails if steady
// walking on open ground stalls (the "moves then freezes" bug).
import { readFileSync } from 'node:fs';
import { launch, openGame } from './lib.mjs';
const { browser, page, errors } = await launch();
await openGame(page, '?test=1');
const runs = await page.evaluate(readFileSync('tests/smoothness-scenario.js', 'utf8'));
let bad = 0;
for (const r of runs) {
  if (r.of === undefined) { console.log(`${r.name}: end ${JSON.stringify(r.end)} swimming=${r.swimming} grounded=${r.grounded}`); if (r.swimming) bad++; continue; }
  // stalls = slow steps with nothing in the way. A kerb step-up costs a handful of steps; anything longer is the bug.
  const fail = r.slowSteps > 16 || r.longestSlowRun > 10; // (stepping off a low prop puts you in the air briefly; that is fine)
  if (fail) bad++;
  console.log(`${fail ? 'FAIL' : 'ok  '} ${r.name}: ${r.slowSteps}/${r.of} stalled steps (longest run ${r.longestSlowRun}), ${r.blockedSteps} steps sliding along or climbing obstacles, ${r.airborneSteps} airborne, safety net ${r.safetyNet}`);
}
if (errors.length) { console.log(errors.slice(0, 3).join('\n')); bad++; }
console.log(bad ? 'smoothness test: FAIL' : 'smoothness test: PASS');
await browser.close();
process.exit(bad ? 1 : 0);
