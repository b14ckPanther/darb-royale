// Animation quality: feet must not slide, and switching state must blend, not pop.
//   node tests/animation-test.mjs [--calibrate]
// Runs in the animation lab (/lab) with the real player. For each moving state (with and without a weapon, forwards,
// backwards and sideways while aiming) 240 frames are stepped at steady speed. A foot counts as planted on a frame
// when both its ankle and toe are within 3 cm of the lowest height they reach in that state; on those frames its
// horizontal world speed is the slide. Reported: median slide as a fraction of the body's speed.
import { launch, URL } from './lib.mjs';
const { browser, page, errors } = await launch({ width: 1280, height: 800 });
await page.goto(`${URL}/lab?test=1`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__DARB__ && window.__DARB__.ready === true, null, { timeout: 90000 });
const calibrate = process.argv.includes('--calibrate');
const { rows, pops } = await page.evaluate(async (calibrate) => {
  const D = window.__DARB__, g = D.game, lab = D.lab, p = g.player, rig = p.rig;
  const V = p.pos.constructor;
  const feet = [[rig.bones.FootL, rig.bones.LeftToeBase], [rig.bones.FootR, rig.bones.RightToeBase]];
  const cases = [
    [null, 'walk', 'fwd'], [null, 'run', 'fwd'], [null, 'sprint', 'fwd'], [null, 'crouch-walk', 'fwd'],
    ['carbine', 'walk', 'fwd'], ['carbine', 'run', 'fwd'], ['carbine', 'sprint', 'fwd'], ['carbine', 'crouch-walk', 'fwd'],
    ['carbine', 'aim-walk', 'fwd'], ['carbine', 'aim-walk', 'back'], ['carbine', 'aim-walk', 'left'], ['carbine', 'aim-walk', 'right'],
    ['carbine', 'run', 'back'], ['carbine', 'run', 'left'],
  ];
  // --calibrate: each gait clip on its own at its natural speed, to check the stride lengths baked into the clip file
  const pure = [[null, 'walk', 'fwd', 0.835 / 2.6], [null, 'run', 'fwd', 4.608 / 5.0], [null, 'sprint', 'fwd', 7.076 / 7.4], [null, 'crouch-walk', 'fwd', 1]];
  const out = [];
  for (const [weapon, state, dir, scale] of calibrate ? pure : cases) {
    lab.setWeapon(weapon); lab.setDirection(dir); lab.setState(state);
    p.motor.speedScale = scale ?? 1;
    for (let i = 0; i < 60; i++) g.frame(1 / 60);
    const rec = [];
    for (let f = 0; f < 240; f++) {
      g.frame(1 / 60);
      rec.push({ speed: p.motor.horizontalSpeed(), vx: p.motor.vel.x, vz: p.motor.vel.z, feet: feet.map(([a, t]) => ({ a: a.getWorldPosition(new V()), t: t.getWorldPosition(new V()) })) });
    }
    const speed = rec.reduce((s, r) => s + r.speed, 0) / rec.length;
    const slides = [], signed = []; let planted = 0;
    for (let k = 0; k < 2; k++) {
      let minA = Infinity, minT = Infinity;
      for (const r of rec) { minA = Math.min(minA, r.feet[k].a.y); minT = Math.min(minT, r.feet[k].t.y); }
      for (let f = 1; f < rec.length; f++) {
        const a = rec[f - 1].feet[k], b = rec[f].feet[k];
        const down = (x) => x.a.y < minA + 0.03 && x.t.y < minT + 0.03;
        if (!down(a) || !down(b)) continue;
        planted++;
        // slide of the part of the foot that is on the floor: the slower of ankle and toe
        const sa = Math.hypot(b.a.x - a.a.x, b.a.z - a.a.z) * 60, st = Math.hypot(b.t.x - a.t.x, b.t.z - a.t.z) * 60;
        slides.push(Math.min(sa, st));
        const part = sa <= st ? 'a' : 't';
        signed.push(((b[part].x - a[part].x) * rec[f].vx + (b[part].z - a[part].z) * rec[f].vz) * 60 / Math.max(rec[f].speed, 0.01));
      }
    }
    slides.sort((x, y) => x - y);
    signed.sort((x, y) => x - y);
    p.motor.speedScale = 1;
    const q = (t) => (slides.length ? slides[Math.min(slides.length - 1, Math.floor(t * slides.length))] : NaN);
    out.push({ weapon, state, dir, speed, plantedShare: planted / (rec.length * 2), median: q(0.5), p90: q(0.9), signed: signed.length ? signed[Math.floor(signed.length / 2)] : NaN, clips: rig.describe().split('\n')[0].replace(/^legs\s+/, ''), cycle: rig.gaitPeriod });
  }
  // ---- blends: switch through the states and look for pops (a joint jumping instead of easing)
  const joints = ['HandR', 'HandL', 'Head', 'FootL', 'FootR', 'Hips'].map((n) => rig.bones[n]);
  const pops = [];
  if (!calibrate) for (const weapon of [null, 'carbine']) {
    lab.setWeapon(weapon); lab.setDirection('fwd'); lab.setState('idle');
    for (let i = 0; i < 40; i++) g.frame(1 / 60);
    const seq = ['run', 'sprint', 'crouch', 'crouch-walk', 'idle', 'jump', 'walk', 'run', 'idle'].concat(weapon ? ['aim', 'aim-walk', 'reload', 'sprint', 'idle'] : []);
    const hist = [];
    let worst = { jerk: 0 }; const steady = {};
    seq.forEach((state, si) => {
      lab.setState(state);
      for (let f = 0; f < 45; f++) {
        g.frame(1 / 60);
        hist.push(joints.map((j) => rig.root.worldToLocal(j.getWorldPosition(new V()))));
        const n = hist.length;
        if (n < 3) continue;
        for (let k = 0; k < joints.length; k++) {
          // second difference of the joint's position in the character's own frame = how abruptly it changed course
          const a = hist[n - 3][k], b = hist[n - 2][k], c = hist[n - 1][k];
          const jerk = Math.hypot(a.x - 2 * b.x + c.x, a.y - 2 * b.y + c.y, a.z - 2 * b.z + c.z);
          if (f < 28 && jerk > worst.jerk) worst = { jerk, joint: joints[k].name, from: si ? seq[si - 1] : 'idle', to: state, frame: f };
          if (f >= 28) steady[state] = Math.max(steady[state] || 0, jerk);
        }
      }
    });
    pops.push({ weapon, ...worst, steady });
  }
  return { rows: out, pops };
}, calibrate);
await browser.close();
let failed = 0;
for (const r of rows) {
  const frac = r.median / r.speed;
  // a planted foot may creep at up to 12% of the body speed (median); there must be planted frames to judge by
  // (a sprint only touches down for about 2% of the frames by this strict definition)
  const bad = !(frac < 0.12) || r.plantedShare < 0.008;
  if (bad) failed++;
  console.log(`${bad ? 'FAIL' : 'PASS'}  ${(r.weapon ?? 'unarmed').padEnd(8)} ${r.state.padEnd(11)} ${r.dir.padEnd(5)} ${r.speed.toFixed(2)} m/s  cycle ${r.cycle.toFixed(2)} s  planted ${(r.plantedShare * 100).toFixed(0).padStart(2)}%  slide median ${r.median.toFixed(2)} m/s (${(frac * 100).toFixed(0)}% of speed)  p90 ${r.p90.toFixed(2)}   [${r.clips}]${calibrate ? `   signed slide ${r.signed.toFixed(3)} m/s -> stride x${(1 - r.signed / r.speed).toFixed(3)}` : ''}`);
}
for (const p of pops) {
  // 9 cm in one frame is far outside what the clips themselves do (a sprinting foot changes course by ~4 cm a frame)
  const bad = p.jerk > 0.09;
  if (bad) failed++;
  if (process.argv.includes('--report')) console.log('         steady-state change of course per state (cm):', Object.entries(p.steady).map(([k, v]) => `${k} ${(v * 100).toFixed(1)}`).join(', '));
  console.log(`${bad ? 'FAIL' : 'PASS'}  ${(p.weapon ?? 'unarmed').padEnd(8)} blends      largest single-frame change of course ${(p.jerk * 100).toFixed(1)} cm (${p.joint}, ${p.from} -> ${p.to}, frame ${p.frame})`);
}
if (errors.length) console.log('ERRORS:', errors.slice(0, 8).join('\n'));
console.log(failed || errors.length ? `animation test FAILED (${failed} check(s))` : `animation test PASS: planted feet hold still in ${rows.length} cases, state changes blend without pops`);
process.exit(failed || errors.length ? 1 : 0);
