// Phase 2 scripted play: pick up weapons, fire each at targets, reload, heal, open a cache.
import { launch, openGame } from './lib.mjs';
const { browser, page, errors } = await launch();
await openGame(page, '?sandbox');
await page.waitForTimeout(2500);
await page.addScriptTag({ path: 'tests/look.js' });
const ev = (code) => page.evaluate(code);
const shot = (n) => page.screenshot({ path: `artifacts/shots/${n}.png` });
const diag = () => ev(`(()=>{const d=window.__THREE_GAME_DIAGNOSTICS__;return {p:d.player, alive:d.alive, loot:d.loot, fps:d.fps}})()`);
const out = {};
// walk over the arsenal: carbine first
await ev(`(()=>{const g=__DARB__.game; g.spawnPlayerAt(-3,0.3,-8.6,0); g.input.script={moveY:1};})()`);
await page.waitForTimeout(700);
await ev(`__DARB__.game.input.script={}`);
out.afterCarbine = (await diag()).p.weapons;
await shot('p2-armed-tp');
// aim at target 2 (0,-26) and fire
const aimAt = (x, y, z) => `(()=>{const g=__DARB__.game,p=g.player; const e=p.motor.eye(); const dx=${x}-e.x, dy=${y}-e.y, dz=${z}-e.z; g.cam.yaw=Math.atan2(-dx,-dz); g.cam.pitch=Math.atan2(dy,Math.hypot(dx,dz)); g.cam.kickPitch=0; g.cam.kickYaw=0;})()`;
await ev(`__DARB__.game.spawnPlayerAt(0,0.3,-12,0)`);
await page.waitForTimeout(300);
await ev(aimAt(0, 1.2, -26));
await ev(`__DARB__.game.input.script={fire:true, firePressed:true, aim:true}`);
await page.waitForTimeout(350); await shot('p2-firing-tp');
await page.waitForTimeout(1800);
await ev(`__DARB__.game.input.script={}`);
out.afterBurst = await diag();
// first person view of carbine while firing at target 1
await ev(`__DARB__.game.input.scriptOnce={viewPressed:true}`); await page.waitForTimeout(400);
await ev(aimAt(-8, 1.2, -22));
await ev(`__DARB__.game.input.script={fire:true, firePressed:true}`); await page.waitForTimeout(260); await shot('p2-firing-fp');
await page.waitForTimeout(900); await ev(`__DARB__.game.input.script={}`);
await ev(`__DARB__.game.input.scriptOnce={reloadPressed:true}`); await page.waitForTimeout(700); await shot('p2-reload-fp');
await page.waitForTimeout(1600);
out.afterReload = (await diag()).p;
await ev(`__DARB__.game.input.scriptOnce={viewPressed:true}`); await page.waitForTimeout(300);
// scatter + lance pickups
await ev(`(()=>{const g=__DARB__.game; g.spawnPlayerAt(0,0.3,-8.6,0); g.input.script={moveY:1};})()`); await page.waitForTimeout(600); await ev(`__DARB__.game.input.script={}`);
out.afterScatter = (await diag()).p.weapons;
// lance requires E swap
await ev(`(()=>{const g=__DARB__.game; g.spawnPlayerAt(3,0.3,-9.2,0);})()`); await page.waitForTimeout(400);
await shot('p2-prompt');
await ev(`__DARB__.game.input.scriptOnce={interactPressed:true}`); await page.waitForTimeout(300);
await ev(`(()=>{const g=__DARB__.game; g.input.script={moveY:1};})()`); await page.waitForTimeout(500); await ev(`__DARB__.game.input.script={}`);
out.afterLance = (await diag()).p;
// scoped shot at the far target (0,-44)
await ev(`__DARB__.game.spawnPlayerAt(0,0.3,-14,0)`); await page.waitForTimeout(300);
await ev(aimAt(0, 1.55, -44));
await ev(`__DARB__.game.input.script={aim:true}`); await page.waitForTimeout(600); await shot('p2-scope');
await ev(`__DARB__.game.input.scriptOnce={firePressed:true, fire:true, aim:true}`); await page.waitForTimeout(120); await shot('p2-scope-shot');
await page.waitForTimeout(500); await ev(`__DARB__.game.input.script={}`);
out.afterLanceShot = await diag();
// shot blocked by a wall: stand outside building 4 and fire at it; shotsHit must not increase and ray must stop
out.wallBlock = await ev(`(()=>{const g=__DARB__.game; const b=g.district.buildings[1]; const o=new (g.player.pos.constructor)(b.center.x+4, 1.4, b.z1+6); const d=new (g.player.pos.constructor)(0,0,-1); const dist=g.fireRay(o,d,300); return {dist:+dist.toFixed(2), wallAt: 6};})()`);
// heal: take damage then heal
await ev(`(()=>{const g=__DARB__.game; g.player.heals=2; g.combat.damage(g.player, 60, null, {cause:'weapon'}); g.input.scriptOnce={healPressed:true};})()`);
await page.waitForTimeout(900); await shot('p2-healing');
await page.waitForTimeout(2000);
out.afterHeal = (await diag()).p;
// cache
out.cache = await ev(`(async()=>{const g=__DARB__.game; const c=g.loot.caches[0]; if(!c) return 'no cache'; g.spawnPlayerAt(c.pos.x+1.4, c.pos.y+0.1, c.pos.z+0.2, Math.PI/2); await new Promise(r=>setTimeout(r,400)); const before=g.loot.drops.length; g.input.scriptOnce={interactPressed:true}; await new Promise(r=>setTimeout(r,500)); return {opened:c.opened, dropsAdded:g.loot.drops.length-before};})()`);
await shot('p2-cache');
out.final = await diag();
console.log(JSON.stringify(out));
if (errors.length) console.log('ERRORS:', errors.slice(0, 10).join('\n'));
await browser.close();
