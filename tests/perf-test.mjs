// Performance: real-time frame pacing during a live match (bots fighting), at 1x and at a MacBook-retina-sized canvas.
//   node tests/perf-test.mjs [quality=high] [url]
import { launch, openGame, URL } from './lib.mjs';
import { chromium } from 'playwright';
const quality = process.argv[2] || 'high';
// --uncapped: turn vsync off to see real headroom (frames per second the machine could render)
const uncapped = process.argv.includes('--uncapped');
const results = [];
for (const [label, width, height, dsf] of [['1440x900 @1x', 1440, 900, 1], ['MacBook retina 1512x982 @2x', 1512, 982, 2]]) {
  const browser = await chromium.launch({ headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', ...(uncapped ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : [])] });
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dsf });
  await context.routeWebSocket(/.*/, () => {});
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${URL}/?q=${quality}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__DARB__ && window.__DARB__.ready === true, null, { timeout: 90000 });
  const r = await page.evaluate(async () => {
    const g = window.__DARB__.game; window.__DARB__.menus.show(null);
    g.engine.autoRes = false; // measure the true cost at full resolution
    let cpu = 0, cpuN = 0; const of = g.frame.bind(g); g.frame = (dt) => { const t = performance.now(); of(dt); cpu += performance.now() - t; cpuN++; };
    const cpuMs = () => { const v = cpuN ? +(cpu / cpuN).toFixed(2) : 0; cpu = 0; cpuN = 0; return v; };
    const sample = (seconds) => new Promise((res) => { const ts = []; let t0 = performance.now(); let last = t0; const step = (now) => { ts.push(now - last); last = now; if (now - t0 < seconds * 1000) requestAnimationFrame(step); else res(ts.slice(2)); }; requestAnimationFrame(step); });
    const stat = (ts) => { const s = [...ts].sort((a, b) => a - b); const avg = ts.reduce((a, b) => a + b, 0) / ts.length; const q = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))];
      return { fps: +(1000 / avg).toFixed(1), p95ms: +q(0.95).toFixed(1), p99ms: +q(0.99).toFixed(1), worstMs: +s[s.length - 1].toFixed(1), over20ms: ts.filter((t) => t > 20).length, frames: ts.length }; };
    const info = () => ({ cpuMs: cpuMs(), calls: g.engine.info.calls, tris: g.engine.info.triangles, res: +g.engine.resScale.toFixed(2), canvas: `${g.canvas.width}x${g.canvas.height}`, particles: g.fx.particles.alive });
    const out = {};
    g.invulnerable = true; g.match.replayEnabled = false; g.match.start();
    await new Promise((r) => setTimeout(r, 1200));
    out.drop = { ...stat(await sample(5)), ...info() };
    for (let i = 0; i < 60 && g.phase === 'drop'; i++) await new Promise((r) => setTimeout(r, 300));
    // street fight: arm the player, run and shoot down a street while bots do their thing
    const { makeWeapon } = window.__DARB__.api;
    const p = g.player; p.teleport(-48, 0.1, 60, 0); g.cam.yaw = 0; g.cam.pitch = -0.02; p.giveWeapon(makeWeapon('carbine')); p.addAmmo('cell', 240);
    g.input.script = { moveY: 1, sprint: true, fire: true };
    out.street = { ...stat(await sample(8)), ...info() };
    // a crossing next to the central tower, with every bot pulled close and fighting
    p.teleport(-48, 0.1, 18, 0); g.cam.yaw = -0.9; g.input.script = { fire: true, lookX: 0.01 };
    g.match.bots.filter((b) => b.alive).forEach((b, i) => { const pt = g.nav.randomPoint(g.rng, -48, 18, 14); if (pt) b.teleport(pt.x, pt.y + 0.1, pt.z, 0); b.giveWeapon(makeWeapon(i % 2 ? 'smg' : 'carbine')); b.addAmmo('cell', 240); });
    out.brawl = { ...stat(await sample(8)), ...info(), alive: g.aliveCount };
    // inside a building
    const b = g.district.buildings[0]; const d = b.doors[0]; p.teleport(d.x + (b.center.x - d.x) * 0.5, 0.4, d.z + (b.center.z - d.z) * 0.5, 0); g.input.script = { lookX: 0.012 };
    out.interior = { ...stat(await sample(6)), ...info() };
    // driving
    const v = g.vehicle; const lane = window.__DARB__.api.clearLane(100); p.teleport(lane.x - 2.4, 0.1, lane.z - 3, 0); v.setSpawn(lane.x, lane.z - 3, 0); await new Promise((r) => setTimeout(r, 900)); v.tryEnter(p); g.input.script = { throttle: 1 };
    out.driving = { ...stat(await sample(5)), ...info() };
    g.input.script = null;
    const mem = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null;
    return { out, heapMB: mem, geometries: g.engine.info.geometries, textures: g.engine.info.textures, programs: g.engine.info.programs, colliders: g.physics.world.colliders.len() };
  });
  results.push({ label, ...r, errors });
  await browser.close();
}
let bad = 0;
for (const r of results) {
  console.log(`== ${r.label} (quality ${quality}) — heap ${r.heapMB} MB, ${r.geometries} geometries, ${r.textures} textures, ${r.programs} shader programs, ${r.colliders} colliders`);
  for (const [k, v] of Object.entries(r.out)) { const ok = uncapped ? v.fps >= 75 : v.fps >= 58 && v.p95ms <= 20; if (!ok) bad++; console.log(`  ${ok ? 'ok  ' : 'SLOW'} ${k.padEnd(9)} ${String(v.fps).padStart(5)} fps  p95 ${v.p95ms} ms  p99 ${v.p99ms} ms  worst ${v.worstMs} ms  >20ms: ${v.over20ms}/${v.frames}  | JS ${v.cpuMs} ms/frame, ${v.calls} calls, ${(v.tris / 1000).toFixed(0)}k tris, canvas ${v.canvas}, res scale ${v.res}`); }
  if (r.errors.length) { console.log('  errors: ' + r.errors.slice(0, 3).join(' | ')); bad++; }
}
console.log(bad ? `perf test: ${bad} scenario(s) below target` : uncapped ? 'perf test: PASS (every scenario has at least 25% headroom over 60 fps with vsync off)' : 'perf test: PASS (60 fps held in every scenario)');
process.exit(bad ? 1 : 0);
