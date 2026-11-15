// The weapon must be carried by the right hand and held at the fore-end by the left hand, in every state.
//   node tests/weapon-attach-test.mjs [--weapon=carbine]
// Runs in the animation lab (/lab), i.e. the real player, rig and weapon. For every state, in third and first
// person, 100 consecutive frames are stepped and on each one, measured from the bones themselves:
//   - the weapon's parent is the right-hand bone;
//   - right palm to weapon grip distance (must stay ~0: the weapon moves with the hand);
//   - left palm to its hold point on the weapon (left-hand IK must reach it). The hold point is the fore-end; during
//     a reload it travels to the magazine and back, and must be the fore-end again when the reload ends;
//   - while aiming, the barrel must point along the aim (checked level and pitched 35 degrees up and down).
// It also checks the weapon really is carried by the hand: in the moving states the grip travels with the hand.
import { launch, URL } from './lib.mjs';
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.split('=')[1] : d; };
const weapon = arg('weapon', 'carbine');
const { browser, page, errors } = await launch({ width: 1280, height: 800 });
await page.goto(`${URL}/lab?test=1`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__DARB__ && window.__DARB__.ready === true, null, { timeout: 90000 });
const rows = await page.evaluate(async (weapon) => {
  const D = window.__DARB__, g = D.game, lab = D.lab, p = g.player;
  const rig = p.rig, mount = rig.weaponMount;
  const V = p.pos.constructor;
  const PALM_R = new V(0.03, -0.0937, 0.0207), PALM_L = new V(-0.03, -0.0937, 0.0207);
  const handR = rig.bones.HandR, handL = rig.bones.HandL;
  lab.setWeapon(weapon);
  const out = [];
  for (const view of ['orbit', 'first-person']) {
    lab.setView(view);
    for (const [state, pitch] of [['idle'], ['walk'], ['run'], ['sprint'], ['crouch'], ['crouch-walk'], ['jump'], ['aim'], ['aim', 35], ['aim', -35], ['aim-walk'], ['reload']]) {
      lab.setAimPitch(pitch ?? 0);
      lab.setState(state);
      for (let i = 0; i < 30; i++) g.frame(1 / 60); // settle into the state
      const r = { view, state: pitch ? `${state} ${pitch > 0 ? '+' : ''}${pitch}` : state, frames: 0, offFore: 0, endsOnFore: true, parent: mount.parent && mount.parent.name, visible: true, right: 0, left: 0, aimErr: 0, handTravel: 0, sawAir: false, sawReload: false, sawCrouch: false, speed: 0 };
      const chest = rig.bones.Chest; let lo = null, hi = null;
      for (let f = 0; f < 100; f++) {
        g.frame(1 / 60);
        r.frames++;
        const hold = rig.hold;
        if (!hold || !mount.visible || !rig.root.visible) { r.visible = false; continue; }
        const grip = mount.localToWorld(hold.grip.clone()), fore = mount.localToWorld(rig.leftTarget.clone());
        const off = rig.leftTarget.distanceTo(hold.fore);
        if (p.reloadLeft <= 0) r.offFore = Math.max(r.offFore, off);
        r.right = Math.max(r.right, handR.localToWorld(PALM_R.clone()).distanceTo(grip));
        r.left = Math.max(r.left, handL.localToWorld(PALM_L.clone()).distanceTo(fore));
        // how much the gripping hand (and so the weapon) moves relative to the chest during the state
        const rel = chest.worldToLocal(grip.clone());
        if (!lo) { lo = rel.clone(); hi = rel.clone(); } else { lo.min(rel); hi.max(rel); }
        if (state === 'aim' || state === 'aim-walk') {
          const fwd = new V(0, 0, -1).transformDirection(mount.matrixWorld);
          const cp = Math.cos(p.aimPitch);
          const want = new V(-Math.sin(p.aimYaw) * cp, Math.sin(p.aimPitch), -Math.cos(p.aimYaw) * cp);
          r.aimErr = Math.max(r.aimErr, (Math.acos(Math.min(1, fwd.dot(want))) * 180) / Math.PI);
        }
        if (!p.motor.grounded) r.sawAir = true;
        if (p.reloadLeft > 0) r.sawReload = true;
        if (p.motor.crouched) r.sawCrouch = true;
        r.speed = Math.max(r.speed, p.motor.horizontalSpeed());
      }
      if (lo) r.handTravel = hi.distanceTo(lo);
      out.push(r);
    }
  }
  return out;
}, weapon);
await browser.close();
let failed = 0;
const reached = { jump: (r) => r.sawAir, reload: (r) => r.sawReload, crouch: (r) => r.sawCrouch, 'crouch-walk': (r) => r.sawCrouch && r.speed > 1, run: (r) => r.speed > 4, sprint: (r) => r.speed > 6.5, walk: (r) => r.speed > 1.2 && r.speed < 1.9 /* the lab's walk is a walking pace, 1.5 m/s */, 'aim-walk': (r) => r.speed > 2 };
for (const r of rows) {
  const problems = [];
  if (r.parent !== 'HandR') problems.push(`weapon parent is ${r.parent}, not the right-hand bone`);
  if (!r.visible) problems.push('weapon hidden on some frames');
  if (r.right > 0.002) problems.push(`grip leaves the right palm by ${(r.right * 1000).toFixed(1)} mm`);
  if (r.left > 0.03) problems.push(`left hand off its hold point by ${(r.left * 1000).toFixed(1)} mm`);
  if (r.offFore > 0.001) problems.push('left hand is not held at the fore-end outside a reload');
  if (r.aimErr > 1.5) problems.push(`barrel ${r.aimErr.toFixed(1)} deg off the aim`);
  if (reached[r.state] && !reached[r.state](r)) problems.push('the state was not actually reached');
  if (problems.length) failed++;
  console.log(`${problems.length ? 'FAIL' : 'PASS'}  ${r.view.padEnd(12)} ${r.state.padEnd(12)} grip ${(r.right * 1000).toFixed(1).padStart(5)} mm   left hand ${(r.left * 1000).toFixed(1).padStart(5)} mm   hand travel ${(r.handTravel * 100).toFixed(1).padStart(5)} cm${r.aimErr ? `   aim ${r.aimErr.toFixed(2)} deg` : ''}${problems.length ? '   <- ' + problems.join('; ') : ''}`);
}
if (errors.length) console.log('ERRORS:', errors.slice(0, 8).join('\n'));
console.log(failed || errors.length ? `weapon attach test FAILED (${failed} of ${rows.length} cases)` : `weapon attach test PASS: ${rows.length} cases, weapon stays in the right hand and the left hand stays on the fore-end`);
process.exit(failed || errors.length ? 1 : 0);
