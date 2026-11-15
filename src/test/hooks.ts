import type { Game } from '../game/game';
import * as THREE from 'three';
import { FILTER, GROUP, RAPIER } from '../physics/physics';
import { Motor } from '../physics/motor';
import { makeWeapon, WEAPONS } from '../game/weapons';
import { audio } from '../audio/audio';
import { HEALS, HEAL_IDS, PACKS } from '../game/items';
import { LOOT_TABLE } from '../game/loot';
import { ITEMS } from '../config/tuning';
import { BUILDING_ROT } from '../world/buildings';

/** Deterministic hooks for the canvas inspector and automated tests. */
const STATES = ['menu', 'drop', 'active-play', 'combat', 'late-zone', 'victory', 'defeat', 'sandbox'];

export function installTestHooks(game: Game, menus?: any) {
  const hooks = {
    seed: (v: number) => game.rng.seed(v),
    setState: async (name: string) => {
      if (!STATES.includes(name)) throw new Error(`Unknown test state: ${name}`);
      game.frozen = false;
      game.paused = false;
      const m = game.match;
      if (name === 'menu') { m.showMenu(); menus?.show('start'); game.fastForward(0.5); return { state: name }; }
      if (name === 'sandbox') { menus?.show(null); game.startSandbox(); game.fastForward(0.5); return { state: name }; }
      menus?.show(null);
      game.invulnerable = name !== 'defeat';
      m.replayEnabled = false;
      m.start();
      if (name === 'drop') { game.fastForward(2.5); return { state: name }; }
      // ride the drop down, then let the match develop
      for (let i = 0; i < 40 && game.phase === 'drop'; i++) game.fastForward(1);
      if (name === 'active-play') { game.fastForward(6); return { state: name }; }
      if (name === 'combat') {
        const p = game.player;
        const { makeWeapon } = await import('../game/weapons');
        p.giveWeapon(makeWeapon('carbine'));
        p.addAmmo('cell', 120);
        const foe = m.bots.find((b: any) => b.alive)!;
        foe.teleport(p.pos.x + 9, p.pos.y + 0.2, p.pos.z - 3, 0);
        game.cam.yaw = Math.atan2(-9, 3);
        game.cam.pitch = -0.02;
        game.input.script = { fire: true, aim: true };
        game.fastForward(0.5);
        game.input.script = null;
        return { state: name };
      }
      if (name === 'late-zone') {
        // Let the opening play out for real, then run only the zone clock forward to its third stage (simulating
        // three more minutes of bot AI would blow the capture deadline) and walk the survivors inside it.
        game.fastForward(22);
        const z = game.zone!;
        for (let i = 0; i < 400 && !(z.stage === 2 && z.state === 'shrink' && z.timer < 16); i++) z.update(0.5, game.engine.camera.position);
        const alive = m.bots.filter((b: any) => b.alive);
        alive.forEach((b: any, i: number) => {
          if (i >= 5) { game.combat.damage(b, 999, alive[i % 5], { cause: 'weapon', weapon: 'Pulse Carbine' }); return; }
          const pt = game.nav.randomPoint(game.rng, z.center.x, z.center.z, z.radius * 0.8);
          if (pt) b.teleport(pt.x, pt.y + 0.1, pt.z, 0);
        });
        const a = 1.1;
        const spot = game.nav.randomPoint(game.rng, z.center.x + Math.sin(a) * (z.radius - 12), z.center.z + Math.cos(a) * (z.radius - 12), 6);
        if (spot) game.spawnPlayerAt(spot.x, spot.y + 0.1, spot.z, 0);
        game.cam.yaw = Math.atan2(-(z.center.x - game.player.pos.x), -(z.center.z - game.player.pos.z)) + 2.5;
        game.cam.pitch = 0.04;
        game.fastForward(2.5);
        return { state: name };
      }
      if (name === 'victory') { for (const b of m.bots) if (b.alive) game.combat.damage(b, 999, game.player, { cause: 'weapon', weapon: 'Pulse Carbine' }); game.fastForward(2.5); return { state: name }; }
      game.combat.damage(game.player, 999, m.bots[0], { cause: 'weapon', weapon: 'Pulse Carbine' });
      game.fastForward(2.5);
      return { state: name };
    },
    setPausedForScreenshot: (paused: boolean) => {
      game.frozen = paused;
      // UI fades run on wall-clock time; snap them so a frozen capture shows the HUD and menus fully drawn
      document.getElementById('ui')!.classList.toggle('instant', paused);
    },
    setReducedMotion: () => {},
    hideDebugUi: () => {},
  };
  window.__DARB__.hooks = hooks;
  /** Debug: what does a ray see (render meshes) vs. hit (physics)? */
  window.__DARB__.debugRay = (ox: number, oy: number, oz: number, tx: number, ty: number, tz: number) => {
    const o = new THREE.Vector3(ox, oy, oz), d = new THREE.Vector3(tx - ox, ty - oy, tz - oz).normalize();
    const rc = new THREE.Raycaster(o, d, 0, 400);
    const hits = rc.intersectObject(game.worldRoot, true).filter((h) => !h.object.name.startsWith('fx:')).slice(0, 4)
      .map((h) => ({ name: h.object.name, dist: +h.distance.toFixed(3), inst: h.instanceId, p: h.point.toArray().map((v) => +v.toFixed(2)) }));
    const ph = game.physics.castRay(o, d, 400, FILTER.shot);
    return { visual: hits, physics: ph ? { dist: +ph.dist.toFixed(3), solid: ph.info?.solid?.name, p: ph.point.toArray().map((v) => +v.toFixed(2)) } : null };
  };
  window.__DARB__.debugWalk = (x: number, y: number, z: number, dx: number, dz: number, steps: number, opts: any = {}) => {
    const m = new Motor(game.physics, GROUP.TESTER);
    m.teleport(x, y, z);
    game.physics.step();
    const out: any[] = [];
    const input = { x: dx, z: dz, sprint: !opts.crouch, crouch: !!opts.crouch, jump: false, walk: false };
    for (let i = 0; i < steps; i++) {
      input.jump = !!opts.jumpAt && i === opts.jumpAt;
      const ev = m.step(input, 1 / 60);
      game.physics.step();
      if (i < 6 || i % (opts.every ?? 10) === 0 || ev.jumped || ev.vaulted || ev.landed) out.push([i, +m.pos.x.toFixed(3), +m.pos.y.toFixed(3), +m.pos.z.toFixed(3), m.grounded ? 'G' : 'A', ev.jumped ? 'J' : ev.vaulted ? 'V' : ev.landed ? 'L' : '', +m.vel.y.toFixed(2)]);
    }
    m.dispose();
    return out;
  };
  /** Can bots reach every building's doors, interior, loot and cache? */
  window.__DARB__.navAudit = () => {
    const nav = game.nav;
    const out: any[] = [];
    const path: THREE.Vector3[] = [];
    for (const b of game.district.buildings) {
      let cells = 0, walk = 0;
      for (let x = b.x0 + 0.6; x < b.x1; x += 1.25) for (let z = b.z0 + 0.6; z < b.z1; z += 1.25) { cells++; if (nav.isWalkable(x, z)) walk++; }
      const doors = b.doors.map((d) => nav.nearest(d.x, d.z, 2) >= 0);
      const from = { x: b.lot.x0 - 3, z: b.lot.z0 - 3 };
      const reach = (x: number, z: number, cellsR: number) => { const c = nav.nearest(x, z, cellsR); return c >= 0 && Math.hypot(nav.cx(c) - x, nav.cz(c) - z) < cellsR * 1.25 + 1 && nav.findPath(from.x, from.z, nav.cx(c), nav.cz(c), path); };
      const loot = b.loot.filter((l) => l.tier !== 2);
      const ground = loot.filter((l) => l.pos.y < 1.2);
      out.push({
        name: b.name, interiorWalkable: `${walk}/${cells}`, walkFraction: +(walk / cells).toFixed(2),
        doorsReachable: doors, lootSpots: loot.length, groundLootReachable: `${ground.filter((l) => reach(l.pos.x, l.pos.z, 2)).length}/${ground.length}`,
        upperLoot: loot.length - ground.length,
        caches: b.loot.filter((l) => l.tier === 2).map((l) => reach(l.pos.x, l.pos.z, 3)),
        lights: b.lights.length, parts: b.solid.meta.partCount, colliders: b.solid.colliders.length, height: b.height,
        footprint: [+(b.x1 - b.x0).toFixed(1), +(b.z1 - b.z0).toFixed(1)],
      });
    }
    return out;
  };
  window.__DARB__.solidByName = (name: string) => {
    const s = game.physics.solids.find((x) => x.name === name);
    return s ? { aabb: [s.aabb.min.toArray(), s.aabb.max.toArray()], colliders: s.colliders.length, meta: { parts: s.meta.parts, details: s.meta.details } } : null;
  };
  /** Modules the automated tests need, so they can run against the production build too. */
  const clearLane = (len = 70) => game.clearLane(len);
  /** Is anything solid (above kerb height) within 0.75 m of a standing point? Used to tell stalls from obstacles. */
  const obstacleBox = new RAPIER.Cuboid(0.75, 0.55, 0.75);
  const nearObstacle = (x: number, y: number, z: number) => {
    let hit = false;
    game.physics.world.intersectionsWithShape({ x, y: y + 0.85, z }, { x: 0, y: 0, z: 0, w: 1 }, obstacleBox, () => { hit = true; return false; }, undefined, FILTER.worldOnly);
    return hit;
  };
  window.__DARB__.api = { makeWeapon, WEAPONS, audio, BUILDING_ROT, FILTER, GROUP, Motor, clearLane, nearObstacle, HEALS, HEAL_IDS, PACKS, ITEMS, LOOT_TABLE };
  window.__DARB__.runCollisionSuite = async (opts?: any) => {
    const { runCollisionSuite } = await import('./collisionSuite');
    return runCollisionSuite(game, opts);
  };
}
