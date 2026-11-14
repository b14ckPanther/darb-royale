// Bot playtest of the HUMAN side: an autoplayer plays whole matches through real intents. node tests/autoplay.mjs [matches=4] [seed=5]
import { readFileSync } from 'node:fs';
import { launch, openGame } from './lib.mjs';
const matches = Number(process.argv[2] || 4), seed = Number(process.argv[3] || 5);
const { browser, page, errors } = await launch();
await openGame(page, '?test=1');
const res = await page.evaluate(`(${readFileSync('tests/autoplay-scenario.js', 'utf8')})(${JSON.stringify({ matches, seed })})`);
let bad = 0;
for (const r of res) { // must finish, never get stuck, and find loot (unless eliminated in the opening minute before reaching any)
  const ok = r.result !== 'timeout' && r.stuckEvents === 0 && (r.pickups > 0 || r.seconds < 60); if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${JSON.stringify(r)}`); }
const wins = res.filter((r) => r.result === 'victory').length;
console.log(`autoplayer: ${wins}/${res.length} wins, avg place ${(res.reduce((a, r) => a + (r.place || 13), 0) / res.length).toFixed(1)}, avg kills ${(res.reduce((a, r) => a + r.kills, 0) / res.length).toFixed(1)}`);
if (errors.length) { console.log('browser errors:\n' + errors.slice(0, 5).join('\n')); bad++; }
console.log(bad ? 'autoplay: FAIL' : 'autoplay: PASS');
await browser.close();
process.exit(bad ? 1 : 0);
