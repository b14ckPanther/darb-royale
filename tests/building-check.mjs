// Author-time check for ONE project building, isolated from the others.
//   node tests/building-check.mjs <1-8> [--no-shots] ['[["name", x,y,z, tx,ty,tz], ...]']
// Extra shots use the building's LOCAL coordinates (origin = lot centre on the ground, +Z = front, metres).
// Prints collision-suite and bot-navigation results and writes artifacts/shots/b<N>-*.png for you to look at.
import { launch, openGame } from './lib.mjs';
const n = Number(process.argv[2]);
if (!(n >= 1 && n <= 8)) { console.error('usage: node tests/building-check.mjs <1-8>'); process.exit(2); }
const noShots = process.argv.includes('--no-shots');
const extraArg = process.argv.slice(3).find((a) => a.startsWith('['));
const extra = extraArg ? JSON.parse(extraArg) : [];
const { browser, page, errors } = await launch({ width: 1280, height: 800 });
let code = 0;
try {
  await openGame(page, `?only=${n}`);
  await page.waitForTimeout(800);
  const info = await page.evaluate(() => {
    const D = window.__DARB__; const g = D.game; D.menus.show(null); g.hud.setVisible(false); g.player.rig.setVisible(false);
    const b = g.district.buildings[0];
    return { name: b.name, placeholder: !b.solid.meta.partCount, cx: b.center.x, cz: b.center.z, rot: Math.atan2(b.signs[0] ? Math.sin(b.signs[0].yaw) : 0, 1), radius: b.radius, height: b.height, doors: b.doors.map((d) => [d.x, d.y, d.z]), audit: D.navAudit()[0] };
  });
  const rotY = await page.evaluate((i) => window.__DARB__.api.BUILDING_ROT[i], n - 1);
  const suite = await page.evaluate((name) => window.__DARB__.runCollisionSuite({ only: name }), info.name);
  const a = info.audit;
  console.log(`== ${info.name} (building ${n}) ==`);
  console.log(`size: footprint ${a.footprint[0]} x ${a.footprint[1]} m, height ${a.height} m, ${a.parts} parts, ${a.colliders} colliders, ${a.lights} lights`);
  console.log(`collision suite: ${suite.ok ? 'PASS' : 'FAIL'} (${suite.counts.walkRuns} walk runs, ${suite.counts.shots} shots, safety net ${suite.counts.controllerRejects}x)`);
  if (!suite.ok) { code = 1; console.log('  failures:', suite.byType); for (const f of suite.failures.slice(0, 14)) console.log(`   - [${f.type}] ${f.detail}`); }
  const navOk = a.doorsReachable.every(Boolean) && a.caches.length >= 1 && a.caches.every(Boolean) && a.walkFraction >= 0.3 && a.groundLootReachable.split('/')[0] === a.groundLootReachable.split('/')[1];
  console.log(`bot navigation: ${navOk ? 'PASS' : 'FAIL'} — doors reachable ${JSON.stringify(a.doorsReachable)}, interior cells walkable ${a.interiorWalkable} (${a.walkFraction}), ground loot reachable ${a.groundLootReachable} (+${a.upperLoot} upper-level), caches reachable ${JSON.stringify(a.caches)}`);
  if (!navOk) code = 1;
  if (a.parts > 520) { console.log(`budget: FAIL — ${a.parts} parts (limit 520)`); code = 1; }
  if (!noShots) {
    const cos = Math.cos(rotY), sin = Math.sin(rotY);
    const toWorld = (x, y, z) => [info.cx + x * cos + z * sin, y, info.cz - x * sin + z * cos];
    const shot = async (name, from, to, fov = 60) => {
      const [fx, fy, fz] = toWorld(...from), [tx, ty, tz] = toWorld(...to);
      await page.evaluate(([fx, fy, fz, tx, ty, tz, fov]) => { const g = window.__DARB__.game; g.cam.override = (cam) => { cam.position.set(fx, fy, fz); cam.lookAt(tx, ty, tz); if (cam.fov !== fov) { cam.fov = fov; cam.updateProjectionMatrix(); } }; g.player.teleport(fx, fy + 60, fz, 0); }, [fx, fy, fz, tx, ty, tz, fov]);
      await page.waitForTimeout(900);
      await page.screenshot({ path: `artifacts/shots/b${n}-${name}.png` });
      console.log(`  shot: artifacts/shots/b${n}-${name}.png`);
    };
    const R = info.radius, H = info.height;
    await shot('ext-front', [R * 0.25, 2.2, R * 1.45], [0, H * 0.45, 0]);
    await shot('ext-front-left', [-R * 1.05, H * 0.9 + 3, R * 1.1], [0, H * 0.35, 0]);
    await shot('ext-back-right', [R * 1.05, H * 0.9 + 3, -R * 1.1], [0, H * 0.35, 0]);
    await shot('ext-aerial', [R * 0.5, H + R * 1.3, R * 0.9], [0, 0, 0], 55);
    await shot('int-a', [0, 1.75, 0], [R, 1.6, R * 0.6], 75);
    await shot('int-b', [0, 1.75, 0], [-R, 1.6, -R * 0.6], 75);
    for (const [name, x, y, z, tx, ty, tz] of extra) await shot(name, [x, y, z], [tx, ty, tz], 70);
  }
  if (errors.length) { console.log('browser errors:\n' + errors.slice(0, 8).join('\n')); code = 1; }
} catch (e) { console.error('building-check crashed:', e); code = 1; }
await browser.close();
process.exit(code);
