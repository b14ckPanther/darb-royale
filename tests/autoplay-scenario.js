// In-page autoplayer: drives the PLAYER through the same intents a human produces (move, look, fire, reload,
// heal, interact), so whole matches can be played end to end without a person.
(async (opts) => {
  const g = window.__DARB__.game; const p = g.player; const V = p.pos.constructor;
  const results = [];
  for (let n = 0; n < opts.matches; n++) {
    g.rng.seed(opts.seed + n * 13);
    g.invulnerable = false; g.match.replayEnabled = false;
    window.__DARB__.menus.show(null);
    g.match.start();
    let roofT = 0, path = [], pi = 0, repath = 0, goalKey = '', stuckT = 0, stuckEvents = 0, lastPos = p.pos.clone(), strafe = 1, strafeT = 0, shotsAt = 0;
    const log = { pickups: 0, cachesOpened: 0, vaults: 0, heals: 0, maxStuck: 0, timeUnarmed: 0, timeOutside: 0, enteredBuildings: new Set() };
    const offPickup = g.events.on('pickup', (e) => { if (e.who === p) log.pickups++; });
    const offCache = g.events.on('cache', () => { if (g.loot.caches.some((c) => c.opened && Math.hypot(c.pos.x - p.pos.x, c.pos.z - p.pos.z) < 3)) log.cachesOpened++; });
    const offHeal = g.events.on('heal', (e) => { if (e.who === p && e.phase === 'end') log.heals++; });
    const dt = 1 / 60; let t = 0;
    while (g.phase !== 'end' && t < 600) {
      const s = { moveX: 0, moveY: 0, sprint: false, fire: false, firePressed: false, aim: false };
      if (g.phase === 'drop') { s.moveY = 1; }
      else if (p.alive) {
        const z = g.zone; const w = p.weapon;
        // --- threat: nearest visible bot
        let foe = null, fd = 60;
        if (w) for (const b of g.match.bots) { if (!b.alive) continue; const d = b.pos.distanceTo(p.pos); if (d < fd && g.physics.lineClear(p.motor.eye(new V()), b.motor.center(new V()))) { fd = d; foe = b; } }
        // --- goal point
        let goal = null, key = '';
        const edge = z.edgeDist(p.pos.x, p.pos.z);
        const mustZone = edge < 6 || !z.safeNext(p.pos.x, p.pos.z, 4) && (z.state === 'shrink' || z.timer < 25);
        if (mustZone) { goal = z.nextCenter; key = 'zone' + z.stage; }
        else if (!w || p.ammo[w.def.ammoType] + w.mag < 10) { // nearest useful drop on the ground, whatever height we are standing at (we may have landed on a roof)
          let d = null, dd = 1e9; for (const x of g.loot.drops) { if (x.taken || x.vel) continue; if (!(x.item.kind === 'weapon' || (w && x.item.kind === 'ammo' && x.item.type === w.def.ammoType))) continue; if (z.edgeDist(x.pos.x, x.pos.z) < 4) continue; const lc = g.nav.nearest(x.pos.x, x.pos.z, 1); if (lc < 0 || Math.abs(x.pos.y - g.nav.height[lc]) > 1.2) continue; const q = Math.hypot(x.pos.x - p.pos.x, x.pos.z - p.pos.z); if (q < dd) { dd = q; d = x; } }
          if (d) { goal = d.pos; key = 'loot' + d.id; } }
        else if (!foe) { const c = g.loot.caches.filter((c) => !c.opened && z.safeNext(c.pos.x, c.pos.z, 3)).sort((a, b) => a.pos.distanceTo(p.pos) - b.pos.distanceTo(p.pos))[0];
          if (c && c.pos.distanceTo(p.pos) < 70) { goal = c.pos; key = 'cache' + c.building; } else { goal = z.nextCenter; key = 'centre' + z.stage; } }
        // --- interact / heal / reload through the real buttons
        if (g.loot.nearestCache(p.pos, 2.3)) g.input.scriptOnce = { interactPressed: true };
        else if (!foe && p.hp < 55 && !p.useItem && (p.items.bandage || p.items.aid || p.items.med)) g.input.scriptOnce = { use: 4 }; // Q: whichever item suits
        else if (!foe && w && w.mag < w.def.mag * 0.5 && p.canReload()) g.input.scriptOnce = { reloadPressed: true };
        // --- landed on a roof? get down like a person would: pick a direction, run and jump, try another if it fails
        const cell = g.nav.nearest(p.pos.x, p.pos.z, 3);
        const elevated = cell >= 0 ? p.pos.y > g.nav.height[cell] + 1.6 : p.pos.y > 2;
        if (elevated) {
          roofT += dt; log.roofSeconds = (log.roofSeconds || 0) + dt;
          g.cam.yaw = (Math.floor(roofT / 3) % 8) * Math.PI / 4; g.cam.pitch = -0.1;
          g.input.script = { moveY: 1, sprint: true }; if (Math.round(roofT * 60) % 45 === 0) g.input.scriptOnce = { jumpPressed: true };
          g.fastForward(dt, dt); t += dt; continue;
        }
        // --- act
        if (foe && !mustZone) {
          const e = p.motor.eye(new V()), c = foe.motor.center(new V());
          const lead = Math.random() * 0.5 - 0.25; // human-ish wobble
          g.cam.yaw = Math.atan2(-(c.x - e.x), -(c.z - e.z)) + lead * 0.03; g.cam.pitch = Math.atan2(c.y + 0.15 - e.y, Math.hypot(c.x - e.x, c.z - e.z));
          s.fire = true; s.firePressed = (shotsAt++ % 8) === 0 || w.def.auto; s.aim = fd > 12;
          strafeT -= dt; if (strafeT <= 0) { strafeT = 0.8 + Math.random(); strafe = -strafe; }
          s.moveX = strafe; s.moveY = fd > w.def.idealRange * 1.3 ? 1 : fd < 5 ? -1 : 0;
        } else if (goal) {
          repath -= dt;
          if (key !== goalKey || repath <= 0) { goalKey = key; repath = 1.5; if (!g.nav.findPath(p.pos.x, p.pos.z, goal.x, goal.z, path)) path = [goal.clone ? goal.clone() : new V(goal.x, 0, goal.z)]; pi = 0; }
          while (pi < path.length - 1 && Math.hypot(path[pi].x - p.pos.x, path[pi].z - p.pos.z) < 0.8) pi++;
          const wp = path[Math.min(pi, path.length - 1)];
          const dx = wp.x - p.pos.x, dz = wp.z - p.pos.z;
          if (Math.hypot(dx, dz) > 0.4) { g.cam.yaw = Math.atan2(-dx, -dz); g.cam.pitch = -0.08; s.moveY = 1; s.sprint = true; }
        }
        // stuck detection (and a jump/vault to get free, like a player would)
        const moved = Math.hypot(p.pos.x - lastPos.x, p.pos.z - lastPos.z); lastPos.copy(p.pos);
        if ((s.moveY || s.moveX) && moved < 0.01) { stuckT += dt; log.maxStuck = Math.max(log.maxStuck, stuckT); if (stuckT > 0.5 && Math.round(stuckT * 60) % 30 === 0) { g.input.scriptOnce = { ...(g.input.scriptOnce || {}), jumpPressed: true }; } if (Math.abs(stuckT - 3) < dt / 2) stuckEvents++; if (stuckT > 1.2) { repath = 0; s.moveX = strafe; } }
        else stuckT = 0;
        if (!w) log.timeUnarmed += dt; if (edge < 0) log.timeOutside += dt;
        const here = g.locationName(p.pos); if (/^Project \d+$/.test(here)) log.enteredBuildings.add(here);
      }
      g.input.script = s;
      g.fastForward(dt, dt);
      t += dt;
    }
    g.input.script = null; offPickup(); offCache(); offHeal();
    const st = g.match.stats;
    results.push({ result: st ? st.result : 'timeout', place: st ? st.place : null, kills: p.kills, damage: Math.round(p.damageDealt), accuracy: st ? st.accuracy : null, seconds: Math.round(t), killedBy: st ? st.killedBy : null,
      pickups: log.pickups, cachesOpened: log.cachesOpened, heals: log.heals, stuckEvents, maxStuck: +log.maxStuck.toFixed(1), unarmedSeconds: Math.round(log.timeUnarmed), roofSeconds: Math.round(log.roofSeconds || 0), outsideSeconds: Math.round(log.timeOutside), buildingsEntered: [...log.enteredBuildings].length, weapons: p.weapons.map((w) => (w ? w.def.id : null)) });
  }
  return results;
})
