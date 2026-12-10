// Stills of the car in the animation lab, for looking at (not a pass/fail test).
//   node tests/car-shots.mjs [name ...]        -> artifacts/shots/car/<name>.png
// Each shot is a few lines of lab script; see SHOTS below. `--panel` keeps the lab's control panel in the picture.
import fs from 'node:fs';
import { launch, URL } from './lib.mjs';

const orbit = (yaw, pitch, dist) => `lab.setCarView('orbit'); lab.setFocus('car'); lab.orbitYaw = ${yaw}; lab.orbitPitch = ${pitch}; lab.orbitDist = ${dist};`;
const SHOTS = {
  'photo-compare': `lab.setCar('turntable'); lab.setLights('day'); lab.setCarView('photo');`,
  'photo-angle': `lab.setCar('turntable'); lab.setLights('day'); lab.setCarView('front');`,
  'front-quarter': `lab.setCar('turntable'); lab.setTurnAngle(0); lab.setLights('on'); ${orbit(Math.PI + 0.6, 0.16, 6.2)}`,
  'rear-quarter': `lab.setCar('turntable'); lab.setTurnAngle(0); lab.setLights('on'); lab.setBrake(true); ${orbit(-0.62, 0.2, 6.4)}`,
  side: `lab.setCar('turntable'); lab.setTurnAngle(0); lab.setLights('parked'); ${orbit(Math.PI / 2, 0.04, 7.4)}`,
  'plate-close': `lab.setCar('turntable'); lab.setTurnAngle(0); lab.setLights('day'); lab.setDaylight(true); ${orbit(Math.PI + 0.12, -0.03, 3.6)}`,
  'day-quarter': `lab.setCar('turntable'); lab.setTurnAngle(0); lab.setLights('day'); lab.setDaylight(true); ${orbit(Math.PI + 0.6, 0.16, 6.2)}`,
  top: `lab.setCar('turntable'); lab.setTurnAngle(0); lab.setLights('off'); ${orbit(Math.PI + 0.01, 1.3, 7.5)}`,
  'hood-close': `lab.setCar('turntable'); lab.setTurnAngle(0); lab.setLights('on'); ${orbit(Math.PI + 0.35, 0.5, 2.6)}`,
  'wheel-close': `lab.setCar('turntable'); lab.setTurnAngle(0); lab.setSteer(-1); lab.setLights('parked'); ${orbit(Math.PI + 1.05, 0.06, 3.3)}`,
  'reverse-lights': `lab.setCar('turntable'); lab.setTurnAngle(0); lab.setLights('on'); lab.setReverse(true); ${orbit(0, 0.12, 5.6)}`,
  'lights-off': `lab.setCar('turntable'); lab.setTurnAngle(0); lab.setLights('off'); ${orbit(Math.PI + 0.6, 0.16, 6.2)}`,
  cabin: `lab.setCar('turntable'); lab.setTurnAngle(0); lab.setLights('on'); lab.setDaylight(true); lab.setSteer(0.6); lab.setCarView('cabin');`,
  'lod1': `lab.setCar('turntable'); lab.setTurnAngle(0); lab.setLights('on'); lab.setLod(1); ${orbit(Math.PI + 0.6, 0.16, 6.2)}`,
  'lod2': `lab.setCar('turntable'); lab.setTurnAngle(0); lab.setLights('on'); lab.setLod(2); ${orbit(Math.PI + 0.6, 0.16, 6.2)}`,
};

const args = process.argv.slice(2);
const names = args.filter((a) => !a.startsWith('--'));
const want = names.length ? names : Object.keys(SHOTS);
const { browser, page, errors } = await launch({ width: 1600, height: 900 });
await page.goto(`${URL}/lab?test=1`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__DARB__ && window.__DARB__.ready === true, null, { timeout: 90000 });
if (!args.includes('--panel')) await page.addStyleTag({ content: 'aside.lab { display: none !important; }' });
await page.waitForTimeout(1500); // let the loading screen finish fading out
fs.mkdirSync('artifacts/shots/car', { recursive: true });
for (const name of want) {
  if (!SHOTS[name]) { console.log(`unknown shot ${name}`); continue; }
  const info = await page.evaluate(async (code) => {
    const D = window.__DARB__, g = D.game, lab = D.lab;
    if (g.stop) g.stop();
    lab.setDaylight(false); lab.setLights(null); lab.setBrake(false); lab.setReverse(false); lab.setSteer(0); lab.setSpin(0); lab.setLod(null); lab.setCarView('orbit');
    new Function('lab', 'g', code)(lab, g);
    for (let i = 0; i < 90; i++) g.frame(1 / 60);
    const v = g.vehicle;
    return { lod: v.lod, triangles: g.engine.renderer.info.render.triangles, calls: g.engine.renderer.info.render.calls, lights: v.lightState() };
  }, SHOTS[name]);
  await page.screenshot({ path: `artifacts/shots/car/${name}.png` });
  console.log(name, JSON.stringify(info));
}
if (errors.length) console.log('ERRORS:', errors.slice(0, 8).join('\n'));
await browser.close();
