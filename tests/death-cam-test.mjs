// Death camera and final-kill replay must show the player as they really were: on foot on the ground, or in the car.
//   node tests/death-cam-test.mjs
// Three deaths are played and every rendered frame from the kill to the end of the replay is checked:
//   on-foot        killed on foot after driving earlier and walking away from the (intact) car
//   car-destroyed  the car is destroyed under the player, who is then killed on foot a second later - the replay
//                  reaches back into the time they were driving, so it has to bring the car back
//   in-car         killed while driving
// Rules on every frame where the player's body is visible:
//   seated pose  -> the car must be visible and the body must be on its driver's seat (within 25 cm);
//   on foot      -> the body must be standing on the ground (within 30 cm), never in the seated pose.
// In every case a rival is eliminated just after the player, and the replay must still be the player's own death.
// Plus: in-car must stay seated through the death view (no body beside the car); car-destroyed must actually replay
// seated frames (otherwise the case proves nothing) and leave the destroyed car hidden afterwards.
// A contact sheet of each case goes to artifacts/strips/death-<case>.jpg.
import fs from 'node:fs';
import { launch, openGame } from './lib.mjs';
const { browser, page, errors } = await launch({ width: 1280, height: 800 });
await openGame(page, '?test=1');
const run = (mode) => page.evaluate(async (mode) => {
  const D = window.__DARB__, g = D.game, p = g.player, v = g.vehicle;
  const V = p.pos.constructor;
  D.menus.show(null);
  g.match.replayEnabled = true; g.invulnerable = true; g.match.start();
  for (let i = 0; i < 40 && g.phase === 'drop'; i++) g.fastForward(1);
  const lane = D.api.clearLane(70);
  const enter = () => { v.setSpawn(lane.x, lane.z - 3, 0); g.fastForward(0.8); p.teleport(lane.x - 2.4, 0.1, lane.z - 3, 0); g.fastForward(0.2); return v.tryEnter(p); };
  const entered = enter();
  g.input.script = { throttle: 1 }; g.fastForward(2.2);
  if (mode === 'in-car') { g.input.script = { throttle: 0.25, steer: 0.4 }; g.fastForward(2.6); } // the whole replay window is spent driving
  if (mode === 'on-foot') {
    g.input.script = { throttle: -1 }; g.fastForward(2.2); g.input.script = {};
    g.input.scriptOnce = { interactPressed: true }; g.fastForward(0.4);
    g.input.script = { moveY: 1 }; g.fastForward(4.2); g.input.script = {};
  } else if (mode === 'car-destroyed') {
    v.takeHit(99999, null, v.pos.clone()); g.fastForward(0.05);
    g.input.script = { moveY: 1 }; g.fastForward(1.0); g.input.script = {};
  }
  const state = { entered, inCarAtDeath: !!p.vehicle, carDestroyedAtDeath: v.destroyed };
  const foe = g.match.bots.find((b) => b.alive);
  g.invulnerable = false;
  g.combat.damage(p, 999, foe, { cause: 'weapon', weapon: 'Pulse Carbine' });
  const sheet = document.createElement('canvas'); const TW = 320, TH = 200, COLS = 6; sheet.width = TW * COLS; sheet.height = TH * 6; const ctx = sheet.getContext('2d');
  let shots = 0;
  const frames = []; const problems = [];
  let replayFrames = 0, replaySeated = 0, deathViewSeated = 0, deathViewFrames = 0, ended = false, wrongVictim = 0;
  // rivals keep fighting after the player dies: make sure one of them is eliminated before the replay starts
  let extraKill = false;
  for (let f = 0; f < 900; f++) {
    g.frame(1 / 60);
    if (f === 30 && !extraKill) { const bs = g.match.bots.filter((b) => b.alive); if (bs.length > 2) { g.combat.damage(bs[1], 999, bs[0], { cause: 'weapon', weapon: 'Pulse Carbine' }); extraKill = true; } }
    const replay = g.replay.active;
    if (!replay && g.phase === 'end') { ended = true; break; }
    if (f % 14 === 0 && shots < 36) { const x = (shots % COLS) * TW, y = Math.floor(shots / COLS) * TH; ctx.drawImage(g.canvas, x, y, TW, TH); ctx.fillStyle = '#fff'; ctx.font = '12px monospace'; ctx.fillText(`${f}${replay ? ' replay' : ' death view'}`, x + 4, y + 13); shots++; }
    if (!p.rig.root.visible) continue;
    // seated = the driving clip is most of what the legs are doing (a blend in or out of it lasts a few frames)
    const m = /drive (\d+)%/.exec(p.rig.describe().split('\n')[0]);
    const seated = !!m && Number(m[1]) > 50;
    const body = p.rig.root.position;
    if (replay) { replayFrames++; if (seated) replaySeated++; if (g.replay.victim !== p) wrongVictim++; } else { deathViewFrames++; if (seated) deathViewSeated++; }
    if (seated) {
      const seat = v.seatWorld(new V());
      const d = seat.distanceTo(body);
      if (!v.root.visible) problems.push(`frame ${f}${replay ? ' (replay)' : ''}: driving pose with no car visible`);
      else if (d > 0.25) problems.push(`frame ${f}${replay ? ' (replay)' : ''}: driving pose ${d.toFixed(2)} m from the car's seat`);
    } else {
      const ground = g.physics.groundY(body.x, body.z, body.y + 1.5);
      if (Math.abs(body.y - ground) > 0.3) problems.push(`frame ${f}${replay ? ' (replay)' : ''}: on foot ${(body.y - ground).toFixed(2)} m off the ground`);
    }
  }
  return { mode, ...state, ended, wrongVictim, extraKill, replayFrames, replaySeated, deathViewFrames, deathViewSeated, problems: problems.slice(0, 6), problemCount: problems.length,
    after: { phase: g.phase, playerVehicle: !!p.vehicle, driver: !!v.driver, carVisible: v.root.visible, carDestroyed: v.destroyed, result: g.match.stats && g.match.stats.result }, sheet: sheet.toDataURL('image/jpeg', 0.85) };
}, mode);
fs.mkdirSync('artifacts/strips', { recursive: true });
let failed = 0;
for (const mode of ['on-foot', 'car-destroyed', 'in-car']) {
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.__DARB__ && window.__DARB__.ready === true, null, { timeout: 90000 });
  const r = await run(mode);
  fs.writeFileSync(`artifacts/strips/death-${mode}.jpg`, Buffer.from(r.sheet.split(',')[1], 'base64'));
  const bad = [...r.problems];
  if (!r.entered) bad.push('setup: could not get into the car');
  if (!r.ended || r.after.phase !== 'end' || r.after.result !== 'defeat') bad.push('the match did not end in defeat after the replay');
  if (r.replayFrames < 60) bad.push(`the replay only ran ${r.replayFrames} frames`);
  if (!r.extraKill) bad.push('setup: no rival was eliminated after the player');
  if (r.wrongVictim) bad.push(`the replay was about someone else's elimination (${r.wrongVictim} frames)`);
  if (r.after.playerVehicle || r.after.driver) bad.push('the dead player is still registered as the driver');
  if (mode === 'on-foot' && (r.replaySeated || r.deathViewSeated)) bad.push('shown in the driving pose although on foot the whole time');
  if (mode === 'car-destroyed') {
    if (r.inCarAtDeath || !r.carDestroyedAtDeath) bad.push('setup: expected to be on foot with the car destroyed');
    if (r.replaySeated < 20) bad.push(`the replay showed only ${r.replaySeated} driving frames (it should reach back into the drive)`);
    if (r.deathViewSeated) bad.push('driving pose in the death view although on foot');
    if (r.after.carVisible) bad.push('the destroyed car stayed visible after the replay');
  }
  if (mode === 'in-car') {
    if (!r.inCarAtDeath) bad.push('setup: expected to die in the car');
    if (r.deathViewSeated < r.deathViewFrames) bad.push(`body left the seat while dissolving (${r.deathViewFrames - r.deathViewSeated} of ${r.deathViewFrames} death-view frames not seated)`);
    if (r.replaySeated < r.replayFrames) bad.push(`replay showed the driver out of the seat on ${r.replayFrames - r.replaySeated} of ${r.replayFrames} frames`);
  }
  if (bad.length) failed++;
  console.log(`${bad.length ? 'FAIL' : 'PASS'}  ${mode.padEnd(14)} death view ${r.deathViewFrames} frames (${r.deathViewSeated} seated), replay ${r.replayFrames} frames (${r.replaySeated} seated)${r.problemCount ? `, ${r.problemCount} bad frames` : ''}${bad.length ? '\n        ' + bad.join('\n        ') : ''}`);
}
if (errors.length) console.log('ERRORS:', errors.slice(0, 8).join('\n'));
await browser.close();
console.log(failed || errors.length ? `death camera test FAILED (${failed} of 3 cases)` : 'death camera test PASS: on foot stays on the ground, seated is always in a visible car');
process.exit(failed || errors.length ? 1 : 0);
