// Final-elimination replay: play a short match, eliminate the last bot with real shots, capture the replay.
import { launch, openGame } from './lib.mjs';
const { browser, page, errors } = await launch();
await openGame(page);
await page.waitForTimeout(600);
const res = await page.evaluate(async () => {
  const g = window.__DARB__.game; const { makeWeapon } = window.__DARB__.api;
  window.__DARB__.menus.show(null);
  g.invulnerable = true; g.match.replayEnabled = true; g.match.start();
  for (let i = 0; i < 40 && g.phase === 'drop'; i++) g.fastForward(1);
  const p = g.player; p.teleport(-48, 0.1, 30, 0); p.giveWeapon(makeWeapon('carbine')); p.addAmmo('cell', 200);
  // leave one rival, 12 m up the street
  const bots = g.match.bots.filter((b) => b.alive); const last = bots[0];
  for (const b of bots.slice(1)) g.combat.damage(b, 999, null, { cause: 'zone' });
  last.teleport(-46, 0.1, 18, Math.PI); last.hp = 60; last.armor = 0;
  g.fastForward(0.4);
  return { alive: g.aliveCount, last: last.name };
});
// real-time from here so the recorder sees a normal fight
await page.evaluate(() => { const g = window.__DARB__.game; const p = g.player; const t = g.match.bots.find((b) => b.alive); window.__aim = setInterval(() => { if (!t.alive) return; const e = p.motor.eye(); const c = t.motor.center(); g.cam.yaw = Math.atan2(-(c.x - e.x), -(c.z - e.z)); g.cam.pitch = Math.atan2(c.y + 0.2 - e.y, Math.hypot(c.x - e.x, c.z - e.z)); }, 16); g.input.script = { moveY: 0.4 }; });
await page.waitForTimeout(1500);
await page.evaluate(() => { window.__DARB__.game.input.script = { fire: true, firePressed: true, aim: true }; });
await page.waitForFunction(() => window.__DARB__.game.replay.active, null, { timeout: 20000 });
await page.evaluate(() => { clearInterval(window.__aim); window.__DARB__.game.input.script = null; });
const shots = [];
for (let i = 0; i < 7; i++) {
  await page.waitForTimeout(i === 0 ? 500 : 800);
  const s = await page.evaluate(() => { const r = window.__DARB__.game.replay; return { active: r.active, t: +(r.t - r.tKill).toFixed(2), mode: r.camMode }; });
  shots.push(s);
  if (s.active) await page.screenshot({ path: `artifacts/shots/replay-${i}.png` });
}
await page.waitForFunction(() => window.__DARB__.menus.visible === 'end', null, { timeout: 15000 });
const end = await page.evaluate(() => ({ menu: window.__DARB__.menus.visible, stats: window.__DARB__.game.match.stats, playerVisible: window.__DARB__.game.player.rig.root.visible }));
console.log(JSON.stringify({ res, shots, end }));
const ok = shots.some((s) => s.active && s.t < 0) && shots.some((s) => s.active && s.t > 0) && end.menu === 'end' && end.stats.result === 'victory' && !errors.length;
if (errors.length) console.log(errors.slice(0, 4).join('\n'));
console.log(ok ? 'replay test: PASS' : 'replay test: FAIL');
await browser.close();
process.exit(ok ? 0 : 1);
