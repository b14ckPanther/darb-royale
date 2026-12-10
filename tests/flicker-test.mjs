// Records consecutive rendered frames in several places and fails if black patches blink on and off.
//   node tests/flicker-test.mjs [--scenes=street,interior,rain,car,combat,sweep] [--frames=240] [--save] [--off=bloom,...]
//                               [--no-self-check]
// Runs at a retina-like pixel ratio with the game's default 4x MSAA, because that is where the spots showed up.
// Every frame is rendered with a fixed 1/60 s step and read back in the page, so no frame is skipped. Three checks:
//   1. frames:   a solid block of pixels that is black in frame N but lit in N-1 and N+1 (the visible symptom)
//   2. HDR:      NaN / Inf texels in the scene buffer before post-processing (what bloom smears into those blocks)
//   3. geometry: vertex normals of zero length anywhere in the scene (what made the NaN texels)
// The self-check first shows a quad with zero-length normals for one frame and requires checks 1 and 2 to catch it.
// Frames around each detection go to artifacts/flicker/; --save keeps every frame of every scene.
// --off switches rendering features off to bisect a cause: bloom grade msaa shadows rain mist water env hemi lights sky
import fs from 'node:fs';
import { launch, openGame } from './lib.mjs';

const arg = (name, def) => { const a = process.argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.split('=')[1] : def; };
const scenes = arg('scenes', 'street,interior,rain,car,combat,sweep').split(',');
const frames = Number(arg('frames', 240));
const sweepFrames = Number(arg('sweep-frames', 960));
const off = arg('off', '').split(',').filter(Boolean);
const save = process.argv.includes('--save');
const selfCheck = !process.argv.includes('--no-self-check') && !off.length;
const outDir = arg('out', 'artifacts/flicker');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

const { browser, page, errors } = await launch({ dpr: 2, width: 1512, height: 982 });
await openGame(page, '?test=1');
await page.addScriptTag({ path: 'tests/flicker-scenario.js' });
await page.evaluate((off) => window.flickerSetup(off), off);

const write = (scene, images) => {
  for (const [name, dataUrl] of images) fs.writeFileSync(`${outDir}/${scene}-${name}.jpg`, Buffer.from(dataUrl.split(',')[1], 'base64'));
};
let failed = 0;
const summary = [];

if (selfCheck) {
  const res = await page.evaluate(() => window.flickerRun('street', 40, { poisonAt: 20 }));
  write('selfcheck', res.images);
  const sawFrames = res.events.some((e) => e.frame === 20), sawHdr = res.probes.some((p) => p.frame === 20);
  const clean = res.events.every((e) => e.frame === 20) && res.probes.every((p) => p.frame === 20);
  const ok = sawFrames && sawHdr && clean;
  if (!ok) failed++;
  const e = res.events.find((x) => x.frame === 20);
  console.log(`${ok ? 'PASS' : 'FAIL'}  self-check  injected a zero-normal quad on frame 20: frame scan ${sawFrames ? `caught a ${e.sizePx}+ px black block (of ${res.analysed[0]} px)` : 'MISSED it'}, HDR probe ${sawHdr ? 'caught it' : 'MISSED it'}${clean ? '' : ', but other frames were flagged too'}`);
  summary.push({ scene: 'self-check', ok, events: res.events, probes: res.probes });
}

for (const scene of scenes) {
  const n = scene === 'sweep' ? sweepFrames : frames;
  const res = await page.evaluate(([scene, n, save]) => window.flickerRun(scene, n, { save }), [scene, n, save]);
  write(scene, res.images);
  const ok = res.events.length === 0 && res.probes.length === 0;
  if (!ok) failed++;
  summary.push({ scene, ok, frames: res.frames, blackPatchFrames: res.events, nanFrames: res.probes, meanLuma: res.meanLuma, canvas: res.canvas });
  let detail = '';
  if (res.events.length) detail += `  black block of ${res.events[0].sizePx}+ px on frame ${res.events[0].frame} at ${JSON.stringify(res.events[0].at)}`;
  if (res.probes.length) detail += `  NaN texels on frame ${res.probes[0].frame} at ${JSON.stringify(res.probes[0].at[0])}`;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${scene.padEnd(10)}  ${res.frames} frames at ${res.canvas.join('x')}: ${res.events.length} with black patches, ${res.probes.length} with NaN texels${detail}`);
}

const audit = await page.evaluate(() => window.flickerGeometryAudit());
if (audit.bad.length) failed++;
console.log(`${audit.bad.length ? 'FAIL' : 'PASS'}  geometry    ${audit.meshes} meshes, ${audit.bad.length} with zero-length normals${audit.bad.length ? ': ' + JSON.stringify(audit.bad.slice(0, 5)) : ''}`);
summary.push({ scene: 'geometry', ok: !audit.bad.length, ...audit });

fs.writeFileSync(`${outDir}/summary.json`, JSON.stringify({ off, summary }, null, 1));
if (errors.length) console.log('ERRORS:', errors.slice(0, 8).join('\n'));
await browser.close();
const total = summary.reduce((s, x) => s + (x.frames || 0), 0);
console.log(failed ? `flicker test FAILED: ${failed} check(s) failed${off.length ? ` (off: ${off})` : ''}` : `flicker test PASS: no black patches or NaN texels in ${total} frames across ${scenes.length} scenes${off.length ? ` (off: ${off})` : ''}`);
process.exit(failed || errors.length ? 1 : 0);
