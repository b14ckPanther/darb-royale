// Phase 1 scripted play: drives real intents through the game loop and records what happened.
import { launch, openGame } from './lib.mjs';
const { browser, page, errors } = await launch();
await openGame(page, '?sandbox');
await page.waitForTimeout(2500);
await page.addScriptTag({ path: 'tests/look.js' });
const ev = (code) => page.evaluate(code);
const shot = (n) => page.screenshot({ path: `artifacts/shots/${n}.png` });
const state = () => ev(`(()=>{const g=__DARB__.game,m=g.player.motor;return {x:+m.pos.x.toFixed(2),y:+m.pos.y.toFixed(2),z:+m.pos.z.toFixed(2),sp:+m.horizontalSpeed().toFixed(2),gr:m.grounded,cr:m.crouched,sw:m.swimming,fp:g.cam.firstPerson}})()`);
const out = {};

// run north along West St
await ev(`unlook(); const g=__DARB__.game; g.spawnPlayerAt(-48,0.1,-12,0); g.input.script={moveY:1,sprint:false}; 1`);
await page.waitForTimeout(900); out.run = await state(); await shot('p1-run');
await ev(`__DARB__.game.input.script={moveY:1,sprint:true}`);
await page.waitForTimeout(900); out.sprint = await state(); await shot('p1-sprint');
// jump apex
await ev(`(()=>{const g=__DARB__.game; g.spawnPlayerAt(-48,0.1,0,0); g.input.script={moveY:0}; window.__apex=0; g.onFrame.push(()=>{window.__apex=Math.max(window.__apex,g.player.pos.y)});})()`);
await page.waitForTimeout(300);
await ev(`__DARB__.game.input.scriptOnce={jumpPressed:true}`);
await page.waitForTimeout(250); await shot('p1-jump'); await page.waitForTimeout(700);
out.jumpApex = await ev(`+window.__apex.toFixed(2)`);
// crouch walk
await ev(`__DARB__.game.input.scriptOnce={crouchPressed:true}`); await page.waitForTimeout(60);
await ev(`__DARB__.game.input.script={moveY:1}`); await page.waitForTimeout(700); out.crouch = await state(); await shot('p1-crouch');
await ev(`__DARB__.game.input.scriptOnce={crouchPressed:true}`); await page.waitForTimeout(60); await ev(`__DARB__.game.input.script={}`);
// vault a jersey barrier
out.vault = await ev(`(async()=>{const g=__DARB__.game; const s=g.district.props.barrier.solids[0]; const c=s.aabb.getCenter(new (g.player.pos.constructor)()); const sx=s.aabb.max.x-s.aabb.min.x, sz=s.aabb.max.z-s.aabb.min.z;
  // approach across the thin axis
  const alongX = sx < sz; const start = alongX ? [c.x-3, c.z] : [c.x, c.z+3]; const yaw = alongX ? -Math.PI/2 : 0;
  g.spawnPlayerAt(start[0], 0.2, start[1], yaw); g.input.script={moveY:1,sprint:true};
  let vaulted=false; const before=[g.player.pos.x,g.player.pos.z];
  for(let i=0;i<120;i++){ await new Promise(r=>requestAnimationFrame(r)); const m=g.player.motor; const d=alongX? c.x-m.pos.x : m.pos.z-c.z; if(!vaulted && d<0.95){ g.input.scriptOnce={jumpPressed:true}; vaulted=true; } if (m.vaultT>0) window.__sawVault=true; }
  const m=g.player.motor; const crossed = alongX ? m.pos.x > c.x+0.6 : m.pos.z < c.z-0.6; g.input.script={};
  return {crossed, sawVault: !!window.__sawVault, barrier:[+c.x.toFixed(1),+c.z.toFixed(1)], end:[+m.pos.x.toFixed(2),+m.pos.y.toFixed(2),+m.pos.z.toFixed(2)]}; })()`);
await shot('p1-after-vault');
// first person toggle
await ev(`(()=>{const g=__DARB__.game; g.spawnPlayerAt(-20,0.2,-30,2.2); g.input.scriptOnce={viewPressed:true};})()`); await page.waitForTimeout(60);
await ev(`__DARB__.game.input.script={moveY:1}`); await page.waitForTimeout(900); out.fp = await state(); await shot('p1-first-person');
await ev(`__DARB__.game.input.scriptOnce={viewPressed:true}`); await page.waitForTimeout(60); await ev(`__DARB__.game.input.script={}`);
// wall stop: sprint into a building wall
out.wall = await ev(`(async()=>{const g=__DARB__.game; const b=g.district.buildings[3]; g.spawnPlayerAt(b.x0-6,0.2,b.center.z+4,-Math.PI/2); g.input.script={moveY:1,sprint:true}; await new Promise(r=>setTimeout(r,2200)); const m=g.player.motor; g.input.script={}; return {wallX:b.x0, playerX:+m.pos.x.toFixed(2), stopped: m.pos.x < b.x0};})()`);
await shot('p1-wall');
// swim: jump off the quay
out.swim = await ev(`(async()=>{const g=__DARB__.game; g.spawnPlayerAt(26,0.2,90,Math.PI); g.input.script={moveY:1,sprint:true}; await new Promise(r=>setTimeout(r,2600)); const m=g.player.motor; const r={swimming:m.swimming,y:+m.pos.y.toFixed(2),z:+m.pos.z.toFixed(2)}; return r;})()`);
await shot('p1-swim');
const d = await ev(`window.__THREE_GAME_DIAGNOSTICS__`);
out.fps = d.fps; out.renderer = d.renderer;
console.log(JSON.stringify(out, null, 1));
if (errors.length) console.log('ERRORS:', errors.slice(0, 10).join('\n'));
await browser.close();
