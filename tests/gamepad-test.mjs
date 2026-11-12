// Gamepad support: a fake "standard" pad is fed through navigator.getGamepads and must drive the game.
import { launch, openGame } from './lib.mjs';
const { browser, page, errors } = await launch();
await openGame(page, '?test=1');
const res = await page.evaluate(async () => {
  const g = window.__DARB__.game; const { makeWeapon } = window.__DARB__.api;
  const pad = { connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), vibrationActuator: { playEffect: () => { window.__rumbles = (window.__rumbles || 0) + 1; return Promise.resolve(); } } };
  navigator.getGamepads = () => [pad];
  const press = (n, v = 1) => { pad.buttons[n] = { pressed: v > 0.3, value: v }; };
  g.startSandbox(); g.fastForward(0.3);
  const p = g.player; p.teleport(-48, 0.1, 30, 0); g.cam.yaw = 0; g.fastForward(0.2);
  const out = {};
  pad.axes[1] = -1; g.fastForward(1); out.forwardSpeed = +p.motor.horizontalSpeed().toFixed(1); out.movedNorth = p.pos.z < 29;
  press(10); g.fastForward(0.8); out.sprintSpeed = +p.motor.horizontalSpeed().toFixed(1); press(10, 0);
  pad.axes[1] = 0; pad.axes[0] = 1; g.fastForward(0.6); out.strafeRight = p.pos.x > -47.5; pad.axes[0] = 0;
  const yaw0 = g.cam.yaw; pad.axes[2] = 1; g.fastForward(0.5); out.lookTurned = +(g.cam.yaw - yaw0).toFixed(2); pad.axes[2] = 0;
  const pitch0 = g.cam.pitch; pad.axes[3] = -1; g.fastForward(0.3); out.lookUp = g.cam.pitch > pitch0; pad.axes[3] = 0;
  press(0); g.fastForward(0.15); out.jumped = !p.motor.grounded; press(0, 0); g.fastForward(0.9);
  press(1); g.fastForward(0.1); press(1, 0); g.fastForward(0.3); out.crouched = p.motor.crouched; press(1); g.fastForward(0.1); press(1, 0); g.fastForward(0.3);
  p.giveWeapon(makeWeapon('carbine')); p.giveWeapon(makeWeapon('scatter')); p.addAmmo('cell', 60); p.addAmmo('shell', 12);
  press(6, 1); g.fastForward(0.4); out.aim = +g.cam.aim.toFixed(2);
  const s0 = p.shotsFired; press(7, 1); g.fastForward(0.5); out.shots = p.shotsFired - s0; press(7, 0); press(6, 0); g.fastForward(0.2);
  const slot0 = p.slot; press(3); g.fastForward(0.1); press(3, 0); g.fastForward(0.4); out.swapped = p.slot !== slot0;
  press(7, 1); g.fastForward(0.2); press(7, 0); g.fastForward(1.0); // use a round so there is something to reload
  press(2); g.fastForward(0.1); press(2, 0); out.reloading = p.reloadLeft > 0; g.fastForward(2.5);
  press(11); g.fastForward(0.1); press(11, 0); g.fastForward(0.3); out.firstPerson = g.cam.firstPerson; press(11); g.fastForward(0.1); press(11, 0);
  out.usingGamepad = g.input.usingGamepad; out.rumbles = window.__rumbles || 0;
  // driving with triggers
  const v = g.vehicle; if (v) { const lane = window.__DARB__.api.clearLane(60); p.teleport(lane.x - 2.4, 0.1, lane.z - 3, 0); v.setSpawn(lane.x, lane.z - 3, 0); g.fastForward(0.8); press(2); g.fastForward(0.1); press(2, 0); g.fastForward(0.2); out.enteredCar = !!p.vehicle; press(7, 1); g.fastForward(1.5); out.carKmh = +(v.speed * 3.6).toFixed(0); pad.axes[0] = 0.5; g.fastForward(0.4); out.carSteered = Math.abs(v.car.steer) > 0.02; press(7, 0); pad.axes[0] = 0; }
  return out;
});
console.log(JSON.stringify(res));
const bad = [];
const need = { movedNorth: true, strafeRight: true, lookUp: true, jumped: true, crouched: true, swapped: true, reloading: true, firstPerson: true, usingGamepad: true, enteredCar: true, carSteered: true };
for (const k in need) if (res[k] !== need[k]) bad.push(k);
if (!(res.forwardSpeed > 4.5)) bad.push('forwardSpeed'); if (!(res.sprintSpeed > 7)) bad.push('sprintSpeed'); if (!(Math.abs(res.lookTurned) > 0.3)) bad.push('lookTurned');
if (!(res.aim > 0.8)) bad.push('aim'); if (!(res.shots >= 3)) bad.push('shots'); if (!(res.carKmh > 20)) bad.push('carKmh'); if (!(res.rumbles > 0)) bad.push('rumble');
if (errors.length) bad.push('browser errors');
console.log(bad.length ? `gamepad test: FAIL — ${bad.join(', ')}` : 'gamepad test: PASS');
await browser.close();
process.exit(bad.length ? 1 : 0);
