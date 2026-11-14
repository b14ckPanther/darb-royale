// Records consecutive frames and lays them out on one contact sheet, so motion can be judged across frames.
//   node tests/filmstrip.mjs <name> <setup-js> <per-frame-js> [--frames=48] [--every=3] [--cols=8] [--tile=300x300]
//                            [--crop=x,y,w,h (fractions of the canvas)] [--query=?test=1] [--dt=0.0166667] [--url=/]
// setup-js runs once (may be async; `g` is the game, `D` is window.__DARB__, `look()`/`free()` from tests/look.js).
// per-frame-js runs before every frame with `f` = frame number. Frames are stepped with a fixed dt, never skipped.
// Output: artifacts/strips/<name>.jpg (+ whatever setup/per-frame code returns, printed as JSON).
import fs from 'node:fs';
import { launch, openGame, URL } from './lib.mjs';
const [name, setup = '', each = ''] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const frames = Number(arg('frames', 48)), every = Number(arg('every', 3)), cols = Number(arg('cols', 8));
const [tw, th] = arg('tile', '300x300').split('x').map(Number);
const crop = arg('crop', '0,0,1,1').split(',').map(Number);
const dt = Number(arg('dt', 1 / 60));
const { browser, page, errors } = await launch({ width: 1280, height: 800 });
const url = arg('url', '');
if (url) { await page.goto(`${URL}${url}`, { waitUntil: 'load' }); await page.waitForFunction(() => window.__DARB__ && window.__DARB__.ready === true, null, { timeout: 90000 }); }
else await openGame(page, arg('query', '?test=1'));
if (!url) await page.addScriptTag({ path: 'tests/look.js' });
const res = await page.evaluate(async ({ setup, each, frames, every, cols, tw, th, crop, dt }) => {
  const D = window.__DARB__, g = D.game;
  const step = D.step || ((d) => g.frame(d));
  const canvas = D.canvas || g.canvas;
  if (g && g.stop) g.stop();
  const out = { setup: await (new Function('D', 'g', `return (async () => { ${setup} })()`))(D, g), log: [] };
  const shots = Math.ceil(frames / every);
  const sheet = document.createElement('canvas');
  sheet.width = cols * tw; sheet.height = Math.ceil(shots / cols) * th;
  const ctx = sheet.getContext('2d');
  const fn = new Function('D', 'g', 'f', each);
  let n = 0;
  for (let f = 0; f < frames; f++) {
    const r = fn(D, g, f);
    if (r !== undefined) out.log.push(r);
    step(dt);
    if (f % every === 0) {
      const x = (n % cols) * tw, y = Math.floor(n / cols) * th;
      ctx.drawImage(canvas, crop[0] * canvas.width, crop[1] * canvas.height, crop[2] * canvas.width, crop[3] * canvas.height, x, y, tw, th);
      ctx.fillStyle = '#fff'; ctx.font = '12px monospace'; ctx.fillText(String(f), x + 4, y + 13);
      n++;
    }
  }
  if (g && g.input) g.input.script = null;
  out.sheet = sheet.toDataURL('image/jpeg', 0.88);
  return out;
}, { setup, each, frames, every, cols, tw, th, crop, dt });
fs.mkdirSync('artifacts/strips', { recursive: true });
fs.writeFileSync(`artifacts/strips/${name}.jpg`, Buffer.from(res.sheet.split(',')[1], 'base64'));
delete res.sheet;
if (res.setup !== undefined || res.log.length) console.log(JSON.stringify(res).slice(0, 4000));
if (errors.length) console.log('ERRORS:', errors.slice(0, 8).join('\n'));
await browser.close();
