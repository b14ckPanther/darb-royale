// Quick look: node tests/shot.mjs <name> [js-to-eval-before-shot] [query] [waitMs]
import { launch, openGame } from './lib.mjs';
// usage: several shots: name1 code1 ... via SHOTS env JSON [[name, code, waitMs], ...]
const name = process.argv[2] || 'shot';
const code = process.argv[3] || '';
const query = process.argv[4] || '';
const wait = Number(process.argv[5] || 1500);
const { browser, page, errors } = await launch();
await openGame(page, query);
await page.waitForTimeout(2500);
await page.addScriptTag({ path: 'tests/look.js' });
const shots = process.env.SHOTS ? JSON.parse(process.env.SHOTS) : [[name, code, wait]];
for (const [n, c, w] of shots) {
  if (c) { const r = await page.evaluate(c); if (r !== undefined) console.log(`eval ${n}:`, JSON.stringify(r)); }
  await page.waitForTimeout(w ?? 1200);
  await page.screenshot({ path: `artifacts/shots/${n}.png` });
}
const d = await page.evaluate(() => window.__THREE_GAME_DIAGNOSTICS__);
console.log(JSON.stringify({ fps: d.fps, ms: d.frameMs, res: d.resScale, player: d.player, r: d.renderer }));
if (errors.length) console.log('ERRORS:', errors.slice(0, 12).join('\n'));
await browser.close();
