// The Toyota must show four wheels with tyres, each bound to its own physics wheel.
//   node tests/wheels-test.mjs
// Runs in the animation lab (/lab) with the real Vehicle. Checks, per wheel:
//   model    - a tyre mesh is part of the wheel (both detail levels), dark rubber, same radius as the physics wheel;
//   picture  - seen side-on, the ring where the tyre is renders dark and the rim inside it renders lighter;
//   spin     - over a driven circle the wheel model rolls by exactly the physics wheel's rotation, that rotation times
//              the radius matches the ground the wheel covered, and inner and outer wheels roll different amounts;
//   steer    - front wheel models turn by the physics steering angle, rear ones stay straight;
//   suspension - the wheel model rides at the physics suspension length, and moves when the car is bounced.
import fs from 'node:fs';
import { launch, URL } from './lib.mjs';
const { browser, page, errors } = await launch({ width: 1280, height: 800 });
await page.goto(`${URL}/lab?test=1`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__DARB__ && window.__DARB__.ready === true, null, { timeout: 90000 });
const res = await page.evaluate(async () => {
  const D = window.__DARB__, g = D.game, lab = D.lab, v = g.vehicle, a = g.carAssets;
  const V = g.player.pos.constructor;
  const NAMES = ['front-left', 'front-right', 'rear-left', 'rear-right'];
  const out = { wheels: NAMES.map((name) => ({ name })), images: {} };
  const c = v.car.ctrl;
  const REST = 0.3; // CAR.suspRest

  // ---- model
  const describe = (grp) => {
    let tris = 0, radius = 0, color = null, mats = [], alloyTris = 0, alloy = null;
    for (const m of grp.children) {
      mats.push(m.material.name);
      if (m.material.name === 'alloy') { alloyTris += m.geometry.attributes.position.count / 3; const k = m.material.color; alloy = 0.2126 * k.r + 0.7152 * k.g + 0.0722 * k.b; }
      if (m.material.name !== 'tyre') continue;
      const p = m.geometry.attributes.position;
      tris += p.count / 3;
      for (let i = 0; i < p.count; i++) radius = Math.max(radius, Math.hypot(p.getY(i), p.getZ(i)));
      const col = m.material.color; color = 0.2126 * col.r + 0.7152 * col.g + 0.0722 * col.b;
    }
    return { tris, radius, color, mats, alloyTris, alloy, inner: grp.userData.tyreInner };
  };
  out.wheels.forEach((w, i) => {
    w.high = describe(a.wheels[i]);
    w.low = a.lod ? describe(a.lod.wheels[i]) : null;
    w.physicsRadius = c.wheelRadius(i);
    w.holderChildren = v.wheelMeshes[i].children.length;
  });

  // ---- picture: side-on view of each wheel, car parked
  lab.setCar('parked'); lab.setView('orbit');
  for (let i = 0; i < 60; i++) g.frame(1 / 60);
  const cv = document.createElement('canvas'); cv.width = g.canvas.width; cv.height = g.canvas.height;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const frameWith = (fn) => { const keep = lab.orbitCamera; lab.orbitCamera = fn; g.frame(1 / 60); lab.orbitCamera = keep; };
  out.wheels.forEach((w, i) => {
    const holder = v.wheelMeshes[i];
    const centre = holder.getWorldPosition(new V());
    const side = new V(a.wheelCenters[i].x < 0 ? -1 : 1, 0, 0).applyQuaternion(v.root.quaternion);
    const DIST = 1.6, FOV = 40;
    frameWith((cam) => { cam.position.copy(centre).addScaledVector(side, DIST); cam.lookAt(centre); cam.fov = FOV; cam.updateProjectionMatrix(); });
    ctx.drawImage(g.canvas, 0, 0);
    const R = (w.physicsRadius / (DIST * Math.tan((FOV * Math.PI) / 360))) * (cv.height / 2); // wheel radius in pixels
    const cx = cv.width / 2, cy = cv.height / 2;
    const ring = (r0, r1) => { let s = 0, n = 0; for (let k = 0; k < 720; k++) { const ang = (k / 720) * Math.PI * 2, r = (r0 + (r1 - r0) * ((k * 7) % 10) / 10) * R; const d = ctx.getImageData(Math.round(cx + Math.cos(ang) * r), Math.round(cy + Math.sin(ang) * r), 1, 1).data; s += (d[0] * 54 + d[1] * 183 + d[2] * 19) >> 8; n++; } return s / n; };
    w.picture = { tyre: ring(0.9, 0.97), rim: ring(0.3, 0.78), radiusPx: Math.round(R) };
    if (i === 0 || i === 3) { const S = Math.round(R * 3.2); const crop = document.createElement('canvas'); crop.width = crop.height = 320; crop.getContext('2d').drawImage(cv, cx - S / 2, cy - S / 2, S, S, 0, 0, 320, 320); out.images[w.name] = crop.toDataURL('image/jpeg', 0.9); }
  });

  // ---- spin + steer: a driven circle
  lab.setCar('circle');
  for (let i = 0; i < 150; i++) g.frame(1 / 60); // up to speed
  const track = out.wheels.map((w, i) => ({ vis: 0, last: null, phys0: v.wheelState(i).rotation, ground: 0, lastPos: null }));
  let maxSteerErr = 0, maxRearSteer = 0, minContact = 4;
  for (let f = 0; f < 240; f++) {
    g.frame(1 / 60);
    let contacts = 0;
    for (let i = 0; i < 4; i++) {
      const holder = v.wheelMeshes[i], t = track[i], st = v.wheelState(i);
      // holder = turn about Y by the steering angle, then roll about X: read both back from its axes
      const ax = new V(1, 0, 0).applyQuaternion(holder.quaternion), ay = new V(0, 1, 0).applyQuaternion(holder.quaternion), az = new V(0, 0, 1).applyQuaternion(holder.quaternion);
      const roll = Math.atan2(-az.y, ay.y), yaw = Math.atan2(-ax.z, ax.x);
      if (t.last !== null) { let d = roll - t.last; d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2; t.vis += d; }
      t.last = roll;
      // ground covered by the wheel's own hub (each wheel takes its own path round the circle)
      const pos = holder.getWorldPosition(new V());
      if (t.lastPos) t.ground += Math.hypot(pos.x - t.lastPos.x, pos.z - t.lastPos.z);
      t.lastPos = pos;
      if (i < 2) maxSteerErr = Math.max(maxSteerErr, Math.abs(yaw - st.steering)); else maxRearSteer = Math.max(maxRearSteer, Math.abs(yaw));
      if (st.contact) contacts++;
    }
    minContact = Math.min(minContact, contacts);
  }
  out.wheels.forEach((w, i) => { const t = track[i]; w.spin = { visual: t.vis, physics: v.wheelState(i).rotation - t.phys0, ground: t.ground }; });
  out.steer = { maxFrontErrorDeg: (maxSteerErr * 180) / Math.PI, maxRearDeg: (maxRearSteer * 180) / Math.PI, frontDeg: (Math.abs(v.wheelState(0).steering) * 180) / Math.PI, minContact };
  out.speedKmh = v.speed * 3.6;

  // ---- suspension: bounce the parked car
  lab.setCar('bounce');
  const lo = [9, 9, 9, 9], hi = [-9, -9, -9, -9]; let maxErr = 0; const before = [0, 1, 2, 3].map((i) => v.wheelState(i).suspension);
  for (let f = 0; f < 300; f++) {
    g.frame(1 / 60);
    for (let i = 0; i < 4; i++) {
      const y = v.wheelMeshes[i].position.y - a.wheelCenters[i].y; // how far the wheel model sits above its rest height
      lo[i] = Math.min(lo[i], y); hi[i] = Math.max(hi[i], y);
      // the model is drawn between the last two physics steps, so it must lie between their suspension lengths
      const now = v.wheelState(i).suspension, a0 = REST - Math.max(now, before[i]), a1 = REST - Math.min(now, before[i]);
      if (f > 2) maxErr = Math.max(maxErr, y < a0 ? a0 - y : y > a1 ? y - a1 : 0);
      before[i] = now;
    }
  }
  out.wheels.forEach((w, i) => { w.suspensionTravel = hi[i] - lo[i]; });
  out.suspensionMaxError = maxErr;
  lab.setCar('parked');
  return out;
});
await browser.close();
fs.mkdirSync('artifacts/strips', { recursive: true });
for (const [k, v] of Object.entries(res.images)) fs.writeFileSync(`artifacts/strips/wheel-${k}.jpg`, Buffer.from(v.split(',')[1], 'base64'));
let failed = 0;
const check = (ok, label, detail) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(26)} ${detail}`); };
for (const w of res.wheels) {
  const m = w.high;
  check(m.tris > 400 && m.color !== null && m.color < 0.05 && m.alloyTris > 200 && m.alloy > 0.3 && Math.abs(m.radius - w.physicsRadius) < 0.02 && (!w.low || (w.low.tris > 60 && w.low.color < 0.05 && w.low.alloyTris > 30)),
    `${w.name} model`, `tyre ${m.tris} triangles from ${(m.inner * 100).toFixed(1)} cm out to ${(m.radius * 100).toFixed(1)} cm (physics wheel ${(w.physicsRadius * 100).toFixed(1)} cm), alloy ${m.alloyTris} triangles; far model ${w.low ? `${w.low.tris} + ${w.low.alloyTris}` : '-'}; parts: ${m.mats.join(', ')}`);
  check(w.picture.tyre < 45 && w.picture.rim > w.picture.tyre + 12 && w.picture.rim > w.picture.tyre * 1.8, `${w.name} picture`, `tyre ring brightness ${w.picture.tyre.toFixed(0)}, rim ${w.picture.rim.toFixed(0)} (of 255), wheel ${w.picture.radiusPx} px`);
  const s = w.spin, turns = Math.abs(s.physics) / (Math.PI * 2);
  // the model is drawn one physics step behind at most, so it may trail by one step's worth of rolling
  check(Math.abs(s.visual - s.physics) < 0.9 && turns > 3 && Math.abs(Math.abs(s.physics) * w.physicsRadius - s.ground) / s.ground < 0.08,
    `${w.name} spin`, `model rolled ${s.visual.toFixed(2)} rad, physics wheel ${s.physics.toFixed(2)} rad (${turns.toFixed(1)} turns) = ${(Math.abs(s.physics) * w.physicsRadius).toFixed(2)} m over ${s.ground.toFixed(2)} m of ground`);
  check(w.suspensionTravel > 0.02, `${w.name} suspension`, `wheel moved ${(w.suspensionTravel * 100).toFixed(1)} cm when the car was bounced`);
}
const fl = Math.abs(res.wheels[0].spin.physics), fr = Math.abs(res.wheels[1].spin.physics);
check(Math.abs(fl - fr) / Math.max(fl, fr) > 0.04, 'inner / outer wheels', `in the circle the front-left rolled ${fl.toFixed(1)} rad and the front-right ${fr.toFixed(1)} rad`);
check(res.steer.maxFrontErrorDeg < 1.5 && res.steer.maxRearDeg < 0.1 && res.steer.frontDeg > 5 && res.steer.minContact >= 3, 'steering',
  `front wheels turned ${res.steer.frontDeg.toFixed(1)} deg, model within ${res.steer.maxFrontErrorDeg.toFixed(2)} deg of physics; rear ${res.steer.maxRearDeg.toFixed(2)} deg; at least ${res.steer.minContact} wheels on the ground`);
check(res.suspensionMaxError < 0.012, 'suspension binding', `wheel model height within ${(res.suspensionMaxError * 1000).toFixed(1)} mm of the physics suspension`);
if (errors.length) console.log('ERRORS:', errors.slice(0, 8).join('\n'));
console.log(failed || errors.length ? `wheels test FAILED (${failed} check(s))` : 'wheels test PASS: four tyres shown, each wheel spins, steers and rides with its physics wheel');
process.exit(failed || errors.length ? 1 : 0);
