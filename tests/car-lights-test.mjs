// The car's lamps must follow what the car is doing, and its plates must read the owner's registration.
//   node tests/car-lights-test.mjs
// Runs in the animation lab with the real Vehicle, driven through its real states (no lamp overrides):
//   parked (nobody in it) -> driven -> braking -> reversing -> destroyed.
// Each state is checked twice: on the lamp materials (what the code asked for) and on the rendered picture, front and
// rear (what is actually on screen): the white strip and beam at the front, red at the rear that jumps when braking,
// white at the rear only when reversing.
import fs from 'node:fs';
import { launch, URL } from './lib.mjs';
const { browser, page, errors } = await launch({ width: 1280, height: 800 });
await page.goto(`${URL}/lab?test=1`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__DARB__ && window.__DARB__.ready === true, null, { timeout: 90000 });
const res = await page.evaluate(async () => {
  const D = window.__DARB__, g = D.game, lab = D.lab, v = g.vehicle;
  const V = g.player.pos.constructor;
  if (g.stop) g.stop();
  const look = v.assets.look;
  lab.setCar('parked'); lab.setView('orbit'); lab.setLights(null);
  lab.driveCar = () => {};                     // the test drives the car itself
  const driver = g.combatants.find((c) => c.name === 'Lab driver');
  const run = (n, thr = 0, steer = 0, hand = false) => { for (let i = 0; i < n; i++) { v.drive(thr, steer, hand); g.frame(1 / 60); } };
  const cv = document.createElement('canvas'); cv.width = g.canvas.width; cv.height = g.canvas.height;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const sheet = document.createElement('canvas'); sheet.width = 5 * 320; sheet.height = 2 * 200;
  const sctx = sheet.getContext('2d');
  // one frame from in front of / behind the car, then count what glows
  const view = (rear) => {
    const keep = lab.orbitCamera;
    lab.orbitCamera = (cam) => {
      const c = v.root.position.clone(); c.y += 0.62;
      const d = new V(0, 0.06, rear ? 1 : -1).applyQuaternion(v.root.quaternion).normalize();
      cam.position.copy(c).addScaledVector(d, 6.5); cam.lookAt(c); cam.fov = 30; cam.updateProjectionMatrix();
    };
    v.drive(0, 0, false); // keep whatever state the car is in; one frame only moves it a few cm
    g.frame(1 / 240);
    lab.orbitCamera = keep;
    ctx.drawImage(g.canvas, 0, 0);
    const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
    let white = 0, red = 0, amber = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], gg = d[i + 1], b = d[i + 2];
      if (r > 225 && gg > 225 && b > 215) white++;
      else if (r > 200 && gg < 110 && b < 110) red++;
      else if (r > 215 && gg > 110 && gg < 190 && b < 90) amber++;
    }
    return { white, red, amber };
  };
  const snap = (name, col) => {
    const m = look.mats;
    const out = { state: v.lightState(), levels: look.lampLevels, emissive: {}, speedKmh: +(v.speed * 3.6).toFixed(1) };
    for (const k of ['lamp_drl', 'lamp_head', 'lamp_amber', 'lamp_fog', 'lamp_tail', 'lamp_brake', 'lamp_reverse']) out.emissive[k] = +m[k].emissiveIntensity.toFixed(2);
    out.front = view(false);
    sctx.drawImage(g.canvas, 0.2 * cv.width, 0.25 * cv.height, 0.6 * cv.width, 0.5 * cv.height, col * 320, 0, 320, 200);
    out.rear = view(true);
    sctx.drawImage(g.canvas, 0.2 * cv.width, 0.25 * cv.height, 0.6 * cv.width, 0.5 * cv.height, col * 320, 200, 320, 200);
    sctx.fillStyle = '#fff'; sctx.font = '13px monospace'; sctx.fillText(name, col * 320 + 6, 16);
    out.beam = +look.beam.toFixed(2);
    return out;
  };
  const out = {};
  // 1. parked: nobody in the car
  v.eject(false); run(90, 0, 0, true);
  out.parked = snap('parked, empty', 0);
  // 2. driven: someone gets in, the car pulls away
  v.tryEnter(driver); run(150, 0.5);
  out.driven = snap('driven', 1);
  // 3. braking from speed
  run(60, 1); run(12, -1);
  out.braking = snap('braking', 2);
  // 4. reversing
  run(120, -1); run(60, -1);
  out.reversing = snap('reversing', 3);
  // 5. destroyed: the car is gone, and with it every lamp
  run(60, 0, 0, true);
  v.takeHit(99999, null, v.pos);
  for (let i = 0; i < 30; i++) g.frame(1 / 60);
  const m = look.mats;
  out.destroyed = { visible: v.root.visible, state: v.lightState(), spot: v.headlights ? v.headlights.intensity : null };
  v.reset(); run(60, 0, 0, true);
  out.afterReset = { state: v.lightState(), drl: +m.lamp_drl.emissiveIntensity.toFixed(2), visible: v.root.visible };

  // plates: both use the plate material; the texture carries the registration in heavy digits on yellow
  const plate = m.plate.map.image;
  const pctx = plate.getContext('2d', { willReadFrequently: true });
  const W = plate.width, H = plate.height;
  const px = pctx.getImageData(0, 0, W, H).data;
  let yellow = 0, dark = 0; const cols = new Uint8Array(W);
  for (let y = Math.round(H * 0.2); y < Math.round(H * 0.6); y++) for (let x = Math.round(W * 0.13); x < Math.round(W * 0.95); x++) {
    const i = (y * W + x) * 4, r = px[i], gg = px[i + 1], b = px[i + 2];
    if (r > 200 && gg > 150 && b < 90) yellow++;
    else if (r < 60 && gg < 60 && b < 60) { dark++; cols[x] = 1; }
  }
  let runs = 0, widths = [];
  for (let x = 1, start = -1; x < W; x++) { if (cols[x] && !cols[x - 1]) start = x; if (!cols[x] && cols[x - 1] && start >= 0) { runs++; widths.push(x - start); start = -1; } }
  const users = [];
  for (const n of ['plate_front', 'plate_rear']) { let ok = false; v.assets.parts[n]?.traverse((o) => { if (o.isMesh && o.material === m.plate) ok = true; }); users.push(ok); }
  out.plate = { text: look.plateText, runs, widths, inkShare: +(dark / (dark + yellow)).toFixed(3), users, size: [W, H] };
  out.sheet = sheet.toDataURL('image/jpeg', 0.9);
  return out;
});
await browser.close();
fs.mkdirSync('artifacts/strips', { recursive: true });
fs.writeFileSync('artifacts/strips/car-lights.jpg', Buffer.from(res.sheet.split(',')[1], 'base64'));
delete res.sheet;
let failed = 0;
const check = (ok, label, detail) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(22)} ${detail}`); };
const { parked: P, driven: D, braking: B, reversing: R } = res;
const px = (o) => `front ${o.front.white} white / ${o.front.amber} amber px, rear ${o.rear.red} red / ${o.rear.white} white px`;
check(P.state.mode === 'parked' && !P.state.brake && !P.state.reverse && P.emissive.lamp_head === 0 && P.emissive.lamp_brake === 0 && P.emissive.lamp_reverse === 0 && P.emissive.lamp_drl > 1 && P.beam === 0,
  'parked, empty', `mode ${P.state.mode}; strip ${P.emissive.lamp_drl}, beam ${P.emissive.lamp_head}, tail ${P.emissive.lamp_tail}; ${px(P)}`);
check(D.state.mode === 'on' && !D.state.brake && !D.state.reverse && D.emissive.lamp_head > 5 && D.emissive.lamp_drl > P.emissive.lamp_drl * 2 && D.emissive.lamp_tail > P.emissive.lamp_tail * 1.5 && D.emissive.lamp_brake === 0 && D.emissive.lamp_reverse === 0
  && D.front.white > P.front.white * 1.5 + 200 && D.rear.red > 100 && D.speedKmh > 5,
  'driven', `mode ${D.state.mode} at ${D.speedKmh} km/h; strip ${D.emissive.lamp_drl}, beam ${D.emissive.lamp_head}, tail ${D.emissive.lamp_tail}; ${px(D)}`);
check(B.state.brake && !B.state.reverse && B.emissive.lamp_brake > 5 && B.emissive.lamp_reverse === 0 && B.rear.red > D.rear.red * 1.25 && B.speedKmh > 3,
  'braking', `brake ${B.state.brake} at ${B.speedKmh} km/h; brake lamp ${B.emissive.lamp_brake}; ${px(B)} (driven: ${D.rear.red} red)`);
check(R.state.reverse && !R.state.brake && R.emissive.lamp_reverse > 3 && R.emissive.lamp_brake === 0 && R.rear.white > D.rear.white + 150 && R.speedKmh < -3,
  'reversing', `reverse ${R.state.reverse} at ${R.speedKmh} km/h; reverse lamp ${R.emissive.lamp_reverse}; ${px(R)} (driven: ${D.rear.white} white)`);
check(res.destroyed.state.mode === 'off' && !res.destroyed.visible && res.afterReset.state.mode === 'parked' && res.afterReset.visible && res.afterReset.drl > 1,
  'destroyed / reset', `destroyed: mode ${res.destroyed.state.mode}, car shown ${res.destroyed.visible}; after reset: mode ${res.afterReset.state.mode}, strip ${res.afterReset.drl}`);
const pl = res.plate;
// 40-588-53 = seven digits and two separators: nine separate marks; digits heavy (bold), separators short
const digits = pl.widths.filter((w) => w > pl.size[0] * 0.06).length, seps = pl.widths.filter((w) => w <= pl.size[0] * 0.06).length;
check(pl.text === '40-588-53' && pl.runs === 9 && digits === 7 && seps === 2 && pl.inkShare > 0.2 && pl.users.every(Boolean),
  'plates', `text "${pl.text}", ${digits} digits + ${seps} separators drawn, ink covers ${(pl.inkShare * 100).toFixed(0)}% of the yellow field (bold), on front and rear: ${pl.users.join(' / ')}`);
if (errors.length) console.log('ERRORS:', errors.slice(0, 8).join('\n'));
console.log(failed || errors.length ? `car lights test FAILED (${failed} check(s))` : 'car lights test PASS: lamps follow the car (parked, driven, braking, reversing, destroyed); plates read 40-588-53');
process.exit(failed || errors.length ? 1 : 0);
