// Every weapon: fire at a target 14 m away in the sandbox and report shots, hits, damage and time to eliminate.
import { launch, openGame } from './lib.mjs';
const { browser, page, errors } = await launch();
await openGame(page, '?test=1');
const res = await page.evaluate(async () => {
  const g = window.__DARB__.game; const { makeWeapon, WEAPONS } = window.__DARB__.api;
  g.startSandbox(); g.fastForward(0.5);
  const p = g.player; const out = {};
  for (const id of Object.keys(WEAPONS)) {
    const t = g.combatants.find((c) => c !== p && c.alive) ?? null;
    if (!t) { g.fastForward(5); }
    const tgt = g.combatants.find((c) => c !== p && c.alive);
    tgt.hp = 100; tgt.armor = 50;
    p.weapons = [null, null]; p.slot = 0; p.giveWeapon(makeWeapon(id)); p.addAmmo(WEAPONS[id].ammoType, 999);
    p.teleport(tgt.pos.x, 0.3, tgt.pos.z + 14, 0); g.fastForward(0.3);
    const e = p.motor.eye(); const c = tgt.motor.center();
    g.cam.yaw = Math.atan2(-(c.x - e.x), -(c.z - e.z)); g.cam.pitch = Math.atan2(c.y + 0.25 - e.y, Math.hypot(c.x - e.x, c.z - e.z)); g.cam.kickPitch = 0; g.cam.kickYaw = 0;
    const s0 = p.shotsFired, h0 = p.shotsHit, d0 = p.damageDealt; let ttk = null; const playerHp0 = p.hp;
    for (let t = 0; t < 8 && ttk === null; t += 0.05) {
      // re-aim each tick like a player correcting for recoil; semi-autos get a fresh trigger pull each time
      g.cam.kickPitch = 0; g.cam.kickYaw = 0;
      g.input.script = { fire: true, firePressed: true, aim: true }; g.fastForward(0.05);
      if (!tgt.alive) ttk = +(t + 0.05).toFixed(2);
    }
    g.input.script = {}; g.fastForward(1.6);
    out[id] = { shots: p.shotsFired - s0, hits: p.shotsHit - h0, damage: Math.round(p.damageDealt - d0), secondsToEliminate150: ttk, selfDamage: Math.round(playerHp0 - p.hp), mag: p.weapon.mag };
    p.hp = 100;
    g.fastForward(4.5); // target respawns
  }
  return out;
});
let bad = 0;
for (const [id, r] of Object.entries(res)) { const ok = r.secondsToEliminate150 !== null && r.shots > 0; if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${id}: ${JSON.stringify(r)}`); }
if (errors.length) { console.log(errors.slice(0, 4).join('\n')); bad++; }
console.log(bad ? 'weapons test: FAIL' : 'weapons test: PASS');
await browser.close();
process.exit(bad ? 1 : 0);
