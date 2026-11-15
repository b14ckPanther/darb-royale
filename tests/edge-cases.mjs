// Edge cases a reviewer would trace by hand: restart hygiene, dying in the car, simultaneous last deaths,
// pause during drop / replay, eliminated mid-action. Each prints ok/FAIL.
import { launch, openGame } from './lib.mjs';
const { browser, page, errors } = await launch();
await openGame(page);
await page.waitForTimeout(500);
const res = await page.evaluate(async () => {
  const D = window.__DARB__, g = D.game, p = g.player, m = g.match; const { makeWeapon } = D.api;
  const out = {};
  const land = () => { for (let i = 0; i < 60 && g.phase === 'drop'; i++) g.fastForward(1); };
  D.menus.show(null); m.replayEnabled = false;

  // 1. restart hygiene: dirty everything, end the match, start again
  g.invulnerable = true; m.start(); land();
  p.giveWeapon(makeWeapon('launcher')); p.addAmmo('rocket', 4); p.giveItem('aid', 2); p.setPack(2); p.hp = 30; p.crouchToggle = true; g.cam.firstPerson = true;
  g.input.script = { fire: true, firePressed: true }; g.fastForward(0.3); g.input.script = null; // a projectile in flight
  g.input.scriptOnce = { use: 2 }; g.fastForward(0.3);
  const crate = g.physics.solids.find((s) => s.destructible && !s.destroyed); g.damageProp(crate, 999, p.pos);
  const v = g.vehicle; const lane = D.api.clearLane(40); p.teleport(lane.x - 2.4, 0.1, lane.z - 3, 0); v.setSpawn(lane.x, lane.z - 3, 0); g.fastForward(0.6); v.tryEnter(p);
  g.invulnerable = false; g.combat.damage(p, 999, m.bots.find((b) => b.alive), { cause: 'weapon', weapon: 'x' });
  g.fastForward(3);
  out.diedInCar = { phase: g.phase, driver: !!v.driver, playerVehicle: !!p.vehicle, result: m.stats && m.stats.result };
  g.invulnerable = true; m.start();
  out.restart = { phase: g.phase, hp: p.hp, armor: p.armor, heals: p.items.bandage + p.items.aid + p.items.med + p.pack + p.load, weapons: p.weapons.filter(Boolean).length, healLeft: p.useItem ? 1 : 0, reloadLeft: p.reloadLeft, seated: p.seated, vehicle: !!p.vehicle, driver: !!v.driver,
    motorFrozen: p.motor.frozen, colliderEnabled: p.motor.collider.isEnabled(), dying: g.dying.length, projectiles: g.combat.projectiles.length, crateRestored: !crate.destroyed && crate.colliders.length > 0,
    carHp: v.hp, carDestroyed: v.destroyed, camOverride: !!g.cam.override, camExclude: !!g.cam.excludeBody, distScale: g.cam.distScale, paused: g.paused, zoneStage: g.zone.stage, zoneRadius: Math.round(g.zone.radius),
    botsAlive: m.bots.filter((b) => b.alive).length, botsArmed: m.bots.filter((b) => b.weapon).length, cachesClosed: g.loot.caches.filter((c) => !c.opened).length, visible: p.rig.root.visible, kills: p.kills, crouchToggle: p.crouchToggle, firstPerson: g.cam.firstPerson };
  land(); g.fastForward(1);
  out.afterLand = { phase: g.phase, grounded: p.motor.grounded, crouched: p.motor.crouched, canMove: (() => { const l = D.api.clearLane(30); p.teleport(l.x, 0.1, l.z - 2, 0); g.cam.yaw = 0; g.fastForward(0.3); const z0 = p.pos.clone(); g.input.script = { moveY: 1 }; g.fastForward(1); g.input.script = null; return p.pos.distanceTo(z0) > 4; })() };

  // 2. car destroyed with the player inside
  { const lane2 = D.api.clearLane(40); p.teleport(lane2.x - 2.4, 0.1, lane2.z - 3, 0); v.setSpawn(lane2.x, lane2.z - 3, 0); g.fastForward(0.6); v.tryEnter(p); g.invulnerable = false; p.hp = 100; p.armor = 0;
    v.takeHit(9999, null, v.pos); g.fastForward(0.5);
    out.carBlown = { destroyed: v.destroyed, playerAlive: p.alive, hp: Math.round(p.hp), inCar: !!p.vehicle, seated: p.seated, colliderEnabled: p.motor.collider.isEnabled(), canMove: (() => { const z0 = p.pos.clone(); g.input.script = { moveY: 1 }; g.fastForward(1); g.input.script = null; return p.pos.distanceTo(z0) > 1.5; })() }; g.invulnerable = true; }

  // 3. bot eliminated mid-reload / mid-heal / mid-drop; bot run over
  m.start(); const b0 = m.bots[0]; g.combat.damage(b0, 999, p, { cause: 'weapon', weapon: 'x' }); g.fastForward(2);
  out.killedWhileDropping = { alive: b0.alive, dropping: b0.dropping, visible: b0.rig.root.visible, kills: p.kills };
  land(); g.fastForward(8);
  const b1 = m.bots.find((b) => b.alive && b.weapon); if (b1) { b1.weapon.mag = 1; b1.ammo[b1.weapon.def.ammoType] = 30; g.combat.startReload(b1); g.combat.damage(b1, 999, p, { cause: 'weapon', weapon: 'x' }); }
  g.fastForward(1.5);
  out.killedWhileReloading = b1 ? { alive: b1.alive, reloadLeft: b1.reloadLeft, weapons: b1.weapons.filter(Boolean).length } : 'no armed bot';

  // 4. last two die on the same tick -> match must still end
  const alive = m.bots.filter((b) => b.alive); for (const b of alive.slice(1)) g.combat.damage(b, 999, null, { cause: 'zone' });
  g.invulnerable = false; const last = alive[0];
  g.combat.damage(last, 999, null, { cause: 'zone' }); g.combat.damage(p, 999, null, { cause: 'zone' });
  g.fastForward(4);
  out.doubleKO = { phase: g.phase, result: m.stats && m.stats.result, place: m.stats && m.stats.place };

  // 5. win by zone: last bot dies outside the zone while the player lives
  g.invulnerable = true; m.start(); land(); for (const b of m.bots) if (b.alive) g.combat.damage(b, 999, null, { cause: 'zone' }); g.fastForward(4);
  out.winByZone = { phase: g.phase, result: m.stats && m.stats.result, place: m.stats && m.stats.place, kills: m.stats && m.stats.kills };

  // 6. final zone: everything closed, nobody stuck alive forever (bots only)
  m.start(); g.invulnerable = false; g.combat.damage(p, 9999, null, { cause: 'water' }); g.fastForward(3);
  const z = g.zone; let guard = 0; while (z.state !== 'done' && guard++ < 2000) z.update(0.5, g.engine.camera.position);
  let t = 0; while (m.bots.filter((b) => b.alive).length > 1 && t < 60) { g.fastForward(1); t++; }
  out.finalZone = { zoneState: z.state, radius: +z.radius.toFixed(1), botsAlive: m.bots.filter((b) => b.alive).length, secondsToResolve: t };
  return out;
});
// 7. pause during drop and during the replay (real key events)
await page.evaluate(() => { const D = window.__DARB__; D.game.invulnerable = true; D.game.match.replayEnabled = true; D.menus.onPlay(); });
await page.waitForTimeout(400);
await page.keyboard.press('KeyP'); await page.waitForTimeout(200);
const p1 = await page.evaluate(() => ({ paused: window.__DARB__.game.paused, menu: window.__DARB__.menus.visible, y0: window.__DARB__.game.player.pos.y }));
await page.waitForTimeout(500);
const p2 = await page.evaluate(() => ({ y1: window.__DARB__.game.player.pos.y }));
await page.keyboard.press('KeyP'); await page.waitForTimeout(300);
const p3 = await page.evaluate(() => ({ paused: window.__DARB__.game.paused, menu: window.__DARB__.menus.visible }));
res.pauseInDrop = { paused: p1.paused, menu: p1.menu, frozen: Math.abs(p2.y1 - p1.y0) < 0.01, resumed: !p3.paused && p3.menu === null };
// replay: last kill then P
await page.evaluate(() => { const g = window.__DARB__.game; for (let i = 0; i < 60 && g.phase === 'drop'; i++) g.fastForward(1); });
await page.waitForTimeout(2500);
await page.evaluate(() => { const g = window.__DARB__.game, m = g.match; const a = m.bots.filter((b) => b.alive); for (const b of a) g.combat.damage(b, 999, g.player, { cause: 'weapon', weapon: 'Pulse Carbine', pos: b.pos.clone() }); });
await page.waitForFunction(() => window.__DARB__.game.replay.active || window.__DARB__.menus.visible === 'end', null, { timeout: 8000 });
await page.keyboard.press('KeyP'); await page.waitForTimeout(400);
const r1 = await page.evaluate(() => ({ replay: window.__DARB__.game.replay.active, paused: window.__DARB__.game.paused, menu: window.__DARB__.menus.visible, phase: window.__DARB__.game.phase }));
await page.waitForFunction(() => window.__DARB__.menus.visible === 'end', null, { timeout: 12000 }).catch(() => {});
const r2 = await page.evaluate(() => ({ menu: window.__DARB__.menus.visible, paused: window.__DARB__.game.paused, result: window.__DARB__.game.match.stats && window.__DARB__.game.match.stats.result }));
res.pauseInReplay = { during: r1, after: r2 };
for (const [k, v] of Object.entries(res)) console.log(k, JSON.stringify(v));
const r = res, bad = [];
if (r.diedInCar.phase !== 'end' || r.diedInCar.driver || r.diedInCar.playerVehicle) bad.push('died in car');
const rs = r.restart;
if (rs.hp !== 100 || rs.weapons || rs.heals || rs.healLeft || rs.seated || rs.vehicle || rs.driver || rs.motorFrozen || !rs.colliderEnabled || rs.dying || rs.projectiles || !rs.crateRestored || rs.carDestroyed || rs.camOverride || rs.camExclude || rs.paused || rs.zoneStage || rs.botsAlive !== 12 || rs.botsArmed || rs.cachesClosed !== 8 || !rs.visible || rs.kills || rs.crouchToggle) bad.push('restart leaves state behind');
if (!r.afterLand.canMove || r.afterLand.crouched) bad.push('cannot move normally after a restart');
if (!r.carBlown.destroyed || !r.carBlown.playerAlive || r.carBlown.inCar || !r.carBlown.canMove) bad.push('car destroyed with player inside');
if (r.killedWhileDropping.alive || r.killedWhileDropping.visible) bad.push('killed while dropping');
if (r.doubleKO.phase !== 'end') bad.push('simultaneous last deaths hang the match');
if (r.winByZone.result !== 'victory') bad.push('win by zone');
if (r.finalZone.botsAlive > 1) bad.push('final zone does not resolve');
if (!r.pauseInDrop.paused || !r.pauseInDrop.frozen || !r.pauseInDrop.resumed) bad.push('pause during drop');
if (r.pauseInReplay.after.menu !== 'end') bad.push('replay does not reach the results screen');
if (errors.length) bad.push('browser errors');
console.log(bad.length ? `edge cases: FAIL — ${bad.join('; ')}` : 'edge cases: PASS');
process.exitCode = bad.length ? 1 : 0;
if (errors.length) console.log('ERRORS:', errors.slice(0, 6).join('\n'));
await browser.close();
