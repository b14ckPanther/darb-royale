(async () => {
  const g = window.__DARB__.game; const p = g.player;
  g.startSandbox();
  const runs = [];
  const routes = [
    ['plaza->road->lot (kerbs)', -60, 0.3, 46, 1, 0.12, false],
    ['road straight', -48, 0.1, -30, 0, 1, false],
    ['diagonal across streets', -70, 0.3, -40, 0.8, 0.6, true],
    ['promenade', -100, 0.3, 88, 1, 0, true],
    ['plaza sprint', -58, 0.3, 30, -1, 0.3, true],
    ['slipway down+up', -14, 0.3, 92, 0, 1, false],
  ];
  let rec = null;
  g.onFixed.push(() => { if (rec) rec(); });
  for (const [name, x, y, z, dx, dz, sprint] of routes) {
    p.teleport(x, y, z, 0); g.cam.yaw = Math.atan2(-dx, -dz); g.input.script = { moveY: 1, sprint };
    g.fastForward(0.6);
    const want = (sprint ? 7.4 : 5.0) / 60; let slow = 0, n = 0, air = 0, worstRun = 0, cur = 0; let prev = p.pos.clone(); const dips = []; let minY = 9, maxY = -9; const before = p.motor.rejected;
    // sampled after every physics step (the player has already moved in this step)
    // A slow step only counts as a STALL when nothing is in the way: props and walls legitimately slow you down
    // (you slide along them), and where they stand depends on the generated layout.
    const F = window.__DARB__.api.FILTER.worldOnly;
    const len0 = Math.hypot(dx, dz), ux = dx / len0, uz = dz / len0;
    const blockedAhead = () => window.__DARB__.api.nearObstacle(p.pos.x, p.pos.y, p.pos.z);
    let blocked = 0, lastY = p.pos.y; const V = p.pos.constructor;
    rec = () => { const d = Math.hypot(p.pos.x - prev.x, p.pos.z - prev.z); prev.copy(p.pos); n++; if (!p.motor.grounded && !p.motor.swimming) air++; minY = Math.min(minY, p.pos.y); maxY = Math.max(maxY, p.pos.y);
      let climbing = Math.abs(p.pos.y - lastY) > 0.004; lastY = p.pos.y;
      // standing on a prop (a rock, sandbags, pallets) is obstacle handling too, not a stall on open ground
      if (!climbing) { const under = g.physics.castRay(new V(p.pos.x, p.pos.y + 0.3, p.pos.z), new V(0, -1, 0), 1, F); if (under && under.info && under.info.solid && under.info.solid.kind === 'prop') climbing = true; }
      if (d < want * 0.8 && !p.motor.swimming) { if (climbing || blockedAhead()) { blocked++; cur = 0; return; } slow++; cur++; worstRun = Math.max(worstRun, cur); if (dips.length < 5) dips.push(`${n}:${(d / want).toFixed(2)}@(${p.pos.x.toFixed(1)},${p.pos.y.toFixed(2)},${p.pos.z.toFixed(1)})`); } else cur = 0; };
    g.fastForward(name.startsWith('slipway') ? 3 : 8);
    rec = null;
    runs.push({ name, blockedSteps: blocked, slowSteps: slow, airborneSteps: air, of: n, longestSlowRun: worstRun, safetyNet: p.motor.rejected - before, yRange: [+minY.toFixed(2), +maxY.toFixed(2)], end: p.pos.toArray().map((v) => +v.toFixed(1)), dips });
  }
  // slipway back up out of the water
  p.teleport(-14, -2.2, 108, 0); g.cam.yaw = 0; g.input.script = { moveY: 1 }; g.fastForward(6);
  runs.push({ name: 'swim back up the slipway', end: p.pos.toArray().map((v) => +v.toFixed(1)), swimming: p.motor.swimming, grounded: p.motor.grounded });
  g.input.script = null;
  return runs;
})()
