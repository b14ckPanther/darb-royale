// Measures how the character actually moves in the game (lab floor, real player, real motor), from recorded frames.
//   node tests/gait-measure.mjs <label> [--frames=360] [--strips] [--no-check]
// For walk / run / sprint, unarmed and with the carbine, steady-state frames are stepped at 60 fps and every frame's
// head, hip, ankle, toe, hand and elbow positions are recorded. Reported per case:
//   head bob      peak-to-peak rise and fall of the head (cm)
//   hip sway      peak-to-peak side-to-side movement of the hips (cm)
//   stride        ground covered between two plants of the same foot (m), and the cadence (steps per minute)
//   slide         how far a planted foot moves over the floor during one stance (cm), and as a share of body speed
//   airborne      share of frames with neither sole within 2 cm of the floor, and the highest the lower sole gets (cm)
//   arms          fore-aft hand swing (cm), elbow bend range (deg), and whether each arm moves opposite to its leg
// Also measures starting and stopping: how long the body takes to reach 90% of full speed / to stand still.
// Results go to artifacts/gait/<label>.json; --strips also records side-on frame sequences to artifacts/strips/.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { launch, URL } from './lib.mjs';
const label = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'now';
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : d; };
const FRAMES = Number(arg('frames', 360));
const { browser, page, errors } = await launch({ width: 1280, height: 800 });
await page.goto(`${URL}/lab?test=1`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__DARB__ && window.__DARB__.ready === true, null, { timeout: 90000 });
const out = await page.evaluate(async (FRAMES) => {
  const D = window.__DARB__, g = D.game, lab = D.lab, p = g.player, rig = p.rig, b = rig.bones;
  const V = p.pos.constructor;
  const wp = (o) => o.getWorldPosition(new V());
  const cases = [[null, 'walk'], [null, 'run'], [null, 'sprint'], ['carbine', 'walk'], ['carbine', 'run'], ['carbine', 'sprint']];
  const rows = [];
  for (const [weapon, state] of cases) {
    lab.setWeapon(weapon); lab.setDirection('fwd'); lab.setState('idle');
    for (let i = 0; i < 40; i++) g.frame(1 / 60);
    // ---- start: frames until 90% of the final speed
    lab.setState(state);
    const startSpeeds = [];
    for (let i = 0; i < 90; i++) { g.frame(1 / 60); startSpeeds.push(p.motor.horizontalSpeed()); }
    for (let i = 0; i < 60; i++) g.frame(1 / 60);
    const rec = [];
    for (let f = 0; f < FRAMES; f++) {
      g.frame(1 / 60);
      const hips = wp(b.Hips), head = wp(b.Head);
      const yaw = Math.atan2(p.motor.vel.x, p.motor.vel.z); // travel direction
      const fwd = { x: Math.sin(yaw), z: Math.cos(yaw) }, side = { x: Math.cos(yaw), z: -Math.sin(yaw) };
      const rel = (v) => ({ f: (v.x - hips.x) * fwd.x + (v.z - hips.z) * fwd.z, s: (v.x - hips.x) * side.x + (v.z - hips.z) * side.z, y: v.y });
      const elbow = (arm, fore, hand) => {
        const a = wp(arm), e = wp(fore), h = wp(hand);
        const u = a.sub(e).normalize(), w = h.sub(e).normalize();
        return 180 - (Math.acos(Math.max(-1, Math.min(1, u.dot(w)))) * 180) / Math.PI; // 0 = straight arm
      };
      rec.push({
        speed: p.motor.horizontalSpeed(), headY: head.y, hipY: hips.y, hipS: hips.x * side.x + hips.z * side.z, along: p.pos.x * fwd.x + p.pos.z * fwd.z, groundY: p.pos.y,
        feet: [[b.FootL, b.LeftToeBase], [b.FootR, b.RightToeBase]].map(([a, t]) => ({ a: wp(a), t: wp(t) })),
        sole: [b.FootL, b.FootR].map((a) => Math.min(a.localToWorld(new V(0, -0.095, -0.06)).y, a.localToWorld(new V(0, -0.095, 0.14)).y)),
        handL: rel(wp(b.HandL)), handR: rel(wp(b.HandR)), footL: rel(wp(b.FootL)), footR: rel(wp(b.FootR)),
        elbowL: elbow(b.ArmL, b.ForeArmL, b.HandL), elbowR: elbow(b.ArmR, b.ForeArmR, b.HandR),
      });
    }
    const clips = rig.describe().split('\n').slice(0, 3).map((l) => l.replace(/\s+/g, ' ')).join(' | ');
    // ---- stop: frames until the body stands still
    lab.setState('idle');
    const stopSpeeds = [];
    for (let i = 0; i < 90; i++) { g.frame(1 / 60); stopSpeeds.push(p.motor.horizontalSpeed()); }

    const n = rec.length;
    const range = (fn) => { let lo = Infinity, hi = -Infinity; for (const r of rec) { const v = fn(r); lo = Math.min(lo, v); hi = Math.max(hi, v); } return hi - lo; };
    const speed = rec.reduce((s, r) => s + r.speed, 0) / n;
    // planted = ankle and toe both within 3 cm of the lowest they get
    const planted = [[], []];
    const lows = [0, 1].map((k) => ({ a: Math.min(...rec.map((r) => r.feet[k].a.y)), t: Math.min(...rec.map((r) => r.feet[k].t.y)) }));
    for (let k = 0; k < 2; k++) for (const r of rec) planted[k].push(r.feet[k].a.y < lows[k].a + 0.03 && r.feet[k].t.y < lows[k].t + 0.03);
    // stance by stance: slide distance of the part of the foot on the floor, and where each stance began
    const stances = [];
    for (let k = 0; k < 2; k++) {
      let cur = null;
      for (let f = 1; f < n; f++) {
        if (planted[k][f] && planted[k][f - 1]) {
          const a = rec[f - 1].feet[k], c = rec[f].feet[k];
          const sa = Math.hypot(c.a.x - a.a.x, c.a.z - a.a.z), st = Math.hypot(c.t.x - a.t.x, c.t.z - a.t.z);
          if (!cur) cur = { foot: k, start: f - 1, slide: 0, frames: 0, along: rec[f - 1].along, open: f - 1 === 0 };
          cur.slide += Math.min(sa, st); cur.frames++;
        } else if (cur) { if (!cur.open && cur.frames >= 2) stances.push(cur); cur = null; }
      }
    }
    const med = (a) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
    // a stride = from one touch-down of a foot to its next (touch-down: the sole comes within 2 cm of the floor)
    const strides = [];
    for (let k = 0; k < 2; k++) {
      let last = null;
      for (let f = 1; f < n; f++) {
        const down = rec[f].sole[k] - rec[f].groundY < 0.02, was = rec[f - 1].sole[k] - rec[f - 1].groundY < 0.02;
        if (down && !was) { if (last !== null) strides.push({ d: Math.abs(rec[f].along - rec[last].along), t: (f - last) / 60 }); last = f; }
      }
    }
    const stride = med(strides.map((s) => s.d)), period = med(strides.map((s) => s.t));
    const slideCm = med(stances.map((s) => s.slide)) * 100;
    const slideWorst = Math.max(0, ...stances.map((s) => s.slide)) * 100;
    const slideSpeed = med(stances.map((s) => (s.slide / s.frames) * 60));
    // airborne: no part of either sole (under the heel, under the ball of the foot) within 2 cm of the floor
    let none = 0, lift = 0;
    for (let f = 0; f < n; f++) { const c = Math.min(rec[f].sole[0], rec[f].sole[1]) - rec[f].groundY; if (c > 0.02) none++; lift = Math.max(lift, c); }
    // arm vs leg on the same side: opposite = negative correlation of their fore-aft positions
    const corr = (fa, fb) => { const ma = rec.reduce((s, r) => s + fa(r), 0) / n, mb = rec.reduce((s, r) => s + fb(r), 0) / n; let ab = 0, aa = 0, bb = 0; for (const r of rec) { const x = fa(r) - ma, y = fb(r) - mb; ab += x * y; aa += x * x; bb += y * y; } return ab / Math.sqrt(aa * bb || 1); };
    const timeTo = (arr, test) => { const i = arr.findIndex(test); return i < 0 ? NaN : (i + 1) / 60; };
    rows.push({
      weapon: weapon ?? 'unarmed', state, speed,
      headBobCm: range((r) => r.headY - r.groundY) * 100, hipBobCm: range((r) => r.hipY - r.groundY) * 100, hipSwayCm: range((r) => r.hipS) * 100,
      strideM: stride, stepM: stride / 2, periodS: period, stepsPerMin: 120 / period,
      slideCmPerStance: slideCm, slideWorstCm: slideWorst, slideShare: slideSpeed / speed, stances: stances.length,
      floatShare: none / n, floatLiftCm: lift * 100, ankleLowCm: Math.min(lows[0].a, lows[1].a) * 100 - rec[0].groundY * 100,
      handSwingCm: [range((r) => r.handL.f) * 100, range((r) => r.handR.f) * 100],
      elbowDeg: [Math.min(...rec.map((r) => r.elbowL)), Math.max(...rec.map((r) => r.elbowL)), Math.min(...rec.map((r) => r.elbowR)), Math.max(...rec.map((r) => r.elbowR))],
      armLegCorr: [corr((r) => r.handL.f, (r) => r.footL.f), corr((r) => r.handR.f, (r) => r.footR.f)],
      startS: timeTo(startSpeeds, (v) => v >= 0.9 * speed), stopS: timeTo(stopSpeeds, (v) => v < 0.05),
      clips,
    });
  }
  return rows;
}, FRAMES);
await browser.close();
fs.mkdirSync('artifacts/gait', { recursive: true });
fs.writeFileSync(`artifacts/gait/${label}.json`, JSON.stringify(out, null, 1));
const f = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : ' n/a');
console.log(`gait measurements "${label}" (${FRAMES} frames per case at 60 fps)`);
console.log('case              speed  head bob  hip bob  hip sway  stride  step   cadence   slide/stance (worst)  share  airborne lift  hand swing L/R   elbow L min-max   arm-leg corr   start  stop');
for (const r of out) {
  console.log(`${(r.weapon + ' ' + r.state).padEnd(17)} ${f(r.speed, 2)}   ${f(r.headBobCm).padStart(5)} cm ${f(r.hipBobCm).padStart(5)} cm  ${f(r.hipSwayCm).padStart(4)} cm   ${f(r.strideM, 2)} m ${f(r.stepM, 2)} m ${f(r.stepsPerMin, 0).padStart(4)}/min   ${f(r.slideCmPerStance).padStart(5)} cm (${f(r.slideWorstCm).padStart(5)})      ${f(r.slideShare * 100, 0).padStart(3)}%  ${f(r.floatShare * 100, 0).padStart(3)}%  ${f(r.floatLiftCm).padStart(4)} cm  ${f(r.handSwingCm[0], 0).padStart(3)} / ${f(r.handSwingCm[1], 0).padStart(3)} cm    ${f(r.elbowDeg[0], 0).padStart(3)}-${f(r.elbowDeg[1], 0).padEnd(3)} deg     ${f(r.armLegCorr[0], 2)} ${f(r.armLegCorr[1], 2)}    ${f(r.startS, 2)}  ${f(r.stopS, 2)}`);
  console.log(`                  ${r.clips}`);
}
if (errors.length) console.log('ERRORS:', errors.slice(0, 8).join('\n'));
// ---- what a human gait has to satisfy (skipped with --no-check, e.g. when recording a "before")
const fails = [];
if (!process.argv.includes('--no-check')) {
  const row = (w, s) => out.find((r) => r.weapon === w && r.state === s);
  const need = (r, what, ok) => { if (!ok) fails.push(`${r.weapon} ${r.state}: ${what}`); };
  for (const r of out) {
    const walk = r.state === 'walk', sprint = r.state === 'sprint';
    need(r, `head rises and falls ${f(r.headBobCm)} cm per step (limit ${walk ? 5 : 8.5})`, r.headBobCm <= (walk ? 5 : 8.5));
    need(r, `planted foot slides ${f(r.slideCmPerStance)} cm per stance (limit ${walk ? 1 : sprint ? 2.5 : 1.5})`, r.slideCmPerStance <= (walk ? 1 : sprint ? 2.5 : 1.5));
    need(r, `stride ${f(r.strideM, 2)} m in ${f(r.periodS, 2)} s does not cover the ground travelled (${f(r.speed * r.periodS, 2)} m)`, Math.abs(r.strideM - r.speed * r.periodS) < 0.06 * r.strideM);
    if (walk) {
      need(r, `walking with both feet off the floor ${f(r.floatShare * 100, 0)}% of the time`, r.floatShare <= 0.01);
      need(r, `walking step ${f(r.stepM, 2)} m at ${f(r.stepsPerMin, 0)} steps/min is not a human walk`, r.stepM > 0.5 && r.stepM < 0.85 && r.stepsPerMin > 100 && r.stepsPerMin < 140);
    } else {
      need(r, `airborne ${f(r.floatShare * 100, 0)}% of the time, lower sole up to ${f(r.floatLiftCm)} cm`, r.floatShare <= 0.45 && r.floatLiftCm <= 10);
      need(r, `step ${f(r.stepM, 2)} m at ${f(r.stepsPerMin, 0)} steps/min is outside what a runner does`, r.stepM < 2.3 && r.stepsPerMin > 150 && r.stepsPerMin < 240);
    }
    if (r.weapon === 'unarmed') {
      need(r, `arms do not swing opposite to the legs (correlation ${f(r.armLegCorr[0], 2)}, ${f(r.armLegCorr[1], 2)})`, r.armLegCorr[0] < -0.6 && r.armLegCorr[1] < -0.6);
      need(r, `elbows locked or stiff (bend ${f(r.elbowDeg[0], 0)}-${f(r.elbowDeg[1], 0)} deg)`, r.elbowDeg[0] >= 8 && r.elbowDeg[1] - r.elbowDeg[0] >= 3);
    }
    need(r, `start takes ${f(r.startS, 2)} s, stop ${f(r.stopS, 2)} s (must ease, 0.06-0.5 s; 0.15+ from a run)`, r.startS >= (walk ? 0.06 : 0.15) && r.startS <= 0.5 && r.stopS >= (walk ? 0.05 : 0.15) && r.stopS <= 0.5);
  }
  const uw = row('unarmed', 'walk'), ur = row('unarmed', 'run');
  need(uw, `arm swing when walking (${f(uw.handSwingCm[0], 0)} cm) is not smaller than when running (${f(ur.handSwingCm[0], 0)} cm)`, uw.handSwingCm[0] < ur.handSwingCm[0] * 0.8);
  need(uw, 'unarmed and armed walking use the same leg clip', !/rifle/.test(uw.clips) && /rifleWalk/.test(row('carbine', 'walk').clips));
  for (const m of fails) console.log(`FAIL  ${m}`);
  console.log(fails.length ? `gait test FAILED (${fails.length} check(s))` : `gait test PASS: walk ${f(uw.headBobCm)} cm head bob, ${f(uw.stepM, 2)} m steps; run ${f(ur.headBobCm)} cm, ${f(ur.stepM, 2)} m steps; planted feet hold (${f(Math.max(...out.map((r) => r.slideCmPerStance)))} cm worst)`);
}
if (process.argv.includes('--strips')) {
  // side-on frame sequences: one full second of each gait, every second frame
  for (const [weapon, state] of [[null, 'walk'], [null, 'run'], [null, 'sprint'], ['carbine', 'walk'], ['carbine', 'run']]) {
    const name = `gait-${label}-${weapon ?? 'unarmed'}-${state}`;
    const setup = `D.lab.setWeapon(${JSON.stringify(weapon)}); D.lab.setDirection('fwd'); D.lab.orbitYaw = Math.PI / 2; D.lab.orbitPitch = 0.04; D.lab.orbitDist = 5.2; D.lab.setState('${state}'); for (let i = 0; i < 90; i++) g.frame(1/60);`;
    spawnSync('node', ['tests/filmstrip.mjs', name, setup, '', '--url=/lab?test=1', '--frames=64', '--every=2', '--cols=8', '--tile=240x300', '--crop=0.3,0.12,0.4,0.8'], { stdio: 'inherit' });
    console.log(`strip: artifacts/strips/${name}.jpg`);
  }
}
process.exit(errors.length || fails.length ? 1 : 0);
