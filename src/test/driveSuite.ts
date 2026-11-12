import * as THREE from 'three';
import type { Game } from '../game/game';
import { CarBody } from '../entities/vehicle';
import { Motor } from '../physics/motor';
import { FILTER, GROUP, RAPIER, groups, type Solid } from '../physics/physics';

interface Ctx {
  targets: Solid[];
  visual: { raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): number };
  fail: (type: string, solid: string, detail: string) => void;
  counts: Record<string, number>;
  limit?: number;
}

/**
 * Drive part of the collision suite: test cars (same hull, same vehicle controller as the real Toyota) are
 * driven flat out at every building and prop from several directions. A car "passes through" when its body
 * ends a step inside a collider, or its path crosses a collider or a rendered surface.
 * Also checks the parked Toyota itself: people walk into it and shots are fired at it.
 */
export async function runDriveSuite(game: Game, ctx: Ctx) {
  const assets = game.carAssets;
  if (!assets) return;
  const ph = game.physics;
  const world = ph.world;
  const solidMask = GROUP.WORLD | GROUP.WATER | GROUP.BOUNDARY;
  const wheelFilter = groups(0xffff, solidMask);
  const POOL = 20;
  const cars: { car: CarBody; active: boolean; solid: Solid | null; label: string; steps: number; max: number; prev: THREE.Vector3; moved: number }[] = [];
  for (let i = 0; i < POOL; i++) {
    const car = new CarBody(ph, assets, GROUP.TESTER, solidMask, wheelFilter);
    car.place(i * 9 - 90, 400, 300, 0);
    car.body.setEnabled(false);
    cars.push({ car, active: false, solid: null, label: '', steps: 0, max: 0, prev: new THREE.Vector3(), moved: 0 });
  }
  const half = assets.size.clone().multiplyScalar(0.5);
  const startBox = new RAPIER.Cuboid(half.x + 0.05, half.y * 0.6, half.z + 0.05);
  // A box well inside the hull (the hull tapers at the nose and tail), so only real penetration trips it.
  const core = new RAPIER.Cuboid(half.x - 0.42, 0.13, half.z - 0.62);
  const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), seg = new THREE.Vector3();

  interface Job { solid: Solid; x: number; z: number; yaw: number; label: string; ux: number; uz: number }
  const jobs: Job[] = [];
  const list = ctx.limit ? ctx.targets.slice(0, ctx.limit) : ctx.targets;
  list.forEach((s, si) => {
    if (s.kind === 'boundary' || s.aabb.isEmpty()) return;
    const c = s.aabb.getCenter(new THREE.Vector3());
    const size = s.aabb.getSize(new THREE.Vector3());
    const rad = Math.hypot(size.x, size.z) / 2;
    const n = s.kind === 'building' ? 12 : 4;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + si * 0.37;
      const ux = Math.cos(a), uz = Math.sin(a);
      const dist = rad + half.z + 6.5;
      jobs.push({ solid: s, x: c.x + ux * dist, z: c.z + uz * dist, yaw: Math.atan2(ux, uz), label: `drive@${Math.round((a * 180) / Math.PI) % 360}°`, ux, uz });
    }
  });

  let ji = 0;
  const assign = (slot: (typeof cars)[number]): boolean => {
    while (ji < jobs.length) {
      const j = jobs[ji++];
      let x = j.x, z = j.z, ok = false, gy = 0;
      for (let k = 0; k < 3 && !ok; k++) {
        gy = ph.groundY(x, z, 8, FILTER.worldOnly);
        q.setFromAxisAngle(up, j.yaw);
        let blocked = gy < -0.5 || gy > 1.2;
        if (!blocked) world.intersectionsWithShape({ x, y: gy + 0.35 + half.y * 0.6 + 0.2, z }, q, startBox, () => { blocked = true; return false; }, undefined, FILTER.worldOnly);
        if (!blocked) ok = true;
        else { x += j.ux * 3; z += j.uz * 3; }
      }
      if (!ok) { ctx.counts.driveSkipped = (ctx.counts.driveSkipped ?? 0) + 1; continue; }
      slot.car.body.setEnabled(true);
      slot.car.place(x, gy + 0.45, z, j.yaw);
      slot.active = true; slot.solid = j.solid; slot.label = j.label; slot.steps = 0; slot.max = 170; slot.moved = 0;
      slot.prev.set(x, gy + 0.45, z);
      ctx.counts.driveRuns++;
      return true;
    }
    return false;
  };
  for (const s of cars) assign(s);
  const dt = ph.fixedDt;
  let guard = 0;
  while (cars.some((s) => s.active) && guard++ < 200000) {
    for (const s of cars) if (s.active) s.car.drive(1, 0, false, dt);
    ph.step();
    for (const s of cars) {
      if (!s.active) continue;
      s.steps++;
      ctx.counts.driveSteps++;
      const t = s.car.body.translation(), r = s.car.body.rotation();
      q.set(r.x, r.y, r.z, r.w);
      v.set(0, 0.68, 0).applyQuaternion(q);
      const cx = t.x + v.x, cy = t.y + v.y, cz = t.z + v.z;
      let done = false;
      // body inside something?
      let inside = false;
      world.intersectionsWithShape({ x: cx, y: cy, z: cz }, { x: q.x, y: q.y, z: q.z, w: q.w }, core, () => { inside = true; return false; }, undefined, FILTER.worldOnly);
      if (inside) { ctx.fail('drive-penetration', s.solid!.name, `${s.label}: car body overlaps a collider at (${t.x.toFixed(2)},${t.y.toFixed(2)},${t.z.toFixed(2)}) step ${s.steps}`); done = true; }
      // path crossed a collider or a rendered surface?
      seg.set(cx - s.prev.x, cy - s.prev.y, cz - s.prev.z);
      const len = seg.length();
      if (s.steps > 1 && len > 1e-4) {
        seg.multiplyScalar(1 / len);
        if (ph.rayDist(s.prev.x, s.prev.y, s.prev.z, seg.x, seg.y, seg.z, len, FILTER.worldOnly) < len - 1e-4) { ctx.fail('drive-crossed-collider', s.solid!.name, `${s.label}: car path crossed a collider near (${t.x.toFixed(2)},${t.y.toFixed(2)},${t.z.toFixed(2)})`); done = true; }
        if (ctx.visual.raycast(s.prev.x, s.prev.y, s.prev.z, seg.x, seg.y, seg.z, len) < len) { ctx.fail('drive-through-visible', s.solid!.name, `${s.label}: car drove through a visible surface near (${t.x.toFixed(2)},${t.y.toFixed(2)},${t.z.toFixed(2)})`); done = true; }
        s.moved += len;
      }
      s.prev.set(cx, cy, cz);
      if (t.y < -3.5 || s.steps >= s.max) done = true;
      if (done) {
        s.active = false;
        ctx.counts.driveDistance = (ctx.counts.driveDistance ?? 0) + s.moved;
        if (!assign(s)) { s.car.place(0, 400, 300, 0); s.car.body.setEnabled(false); }
      }
    }
    if (guard % 400 === 0) await new Promise((r) => setTimeout(r, 0));
  }
  for (const s of cars) s.car.dispose();

  // ---- the Toyota itself is solid: walk into it from 8 directions, shoot it from 8 directions
  const veh = game.vehicle;
  if (veh && !veh.destroyed) {
    // let it settle on its wheels first (the game loop is not running during the suite)
    for (let i = 0; i < 90; i++) { veh.car.drive(0, 0, true, dt); ph.step(); }
    const bt = veh.body.translation();
    const c = new THREE.Vector3(bt.x, bt.y, bt.z);
    const o = new THREE.Vector3(), d = new THREE.Vector3();
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2 + 0.2;
      d.set(-Math.cos(a), 0, -Math.sin(a));
      o.set(c.x + Math.cos(a) * 9, c.y + 0.7, c.z + Math.sin(a) * 9);
      let hit = ph.castRay(o, d, 20, FILTER.shot);
      // street clutter between the muzzle and the car is not the car's problem: step in close and fire again
      if (hit && hit.info?.entity !== veh && hit.dist < 9 - 2.7) {
        o.set(c.x + Math.cos(a) * 3.3, c.y + 0.7, c.z + Math.sin(a) * 3.3);
        hit = ph.castRay(o, d, 12, FILTER.shot);
        if (hit && hit.info?.entity !== veh && hit.dist < 0.6) { ctx.counts.driveSkipped = (ctx.counts.driveSkipped ?? 0) + 1; continue; }
      }
      ctx.counts.shots++;
      if (!hit || hit.info?.entity !== veh) ctx.fail('shot-through-vehicle', 'Toyota', `shot ${k} did not stop on the car (hit ${hit ? hit.dist.toFixed(2) + ' m' : 'nothing'})`);
    }
    const walkers: { m: Motor; dx: number; dz: number }[] = [];
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2 + 0.2;
      const m = new Motor(ph, GROUP.BOT);
      const x = c.x + Math.cos(a) * 6, z = c.z + Math.sin(a) * 6;
      m.teleport(x, ph.groundY(x, z, 6, FILTER.worldOnly) + 0.06, z);
      walkers.push({ m, dx: -Math.cos(a), dz: -Math.sin(a) });
    }
    ph.step();
    const start = c.clone();
    const startYaw = veh.yaw;
    const inv = new THREE.Matrix4(), mat = new THREE.Matrix4();
    for (let i = 0; i < 150; i++) {
      for (const w of walkers) w.m.step({ x: w.dx, z: w.dz, sprint: true, crouch: false, jump: i % 40 === 20, walk: false }, dt);
      veh.car.drive(0, 0, true, dt);
      ph.step();
      ctx.counts.walkSteps += walkers.length;
      const t = veh.body.translation(), r = veh.body.rotation();
      mat.compose(v.set(t.x, t.y, t.z), q.set(r.x, r.y, r.z, r.w), seg.set(1, 1, 1));
      inv.copy(mat).invert();
      for (const w of walkers) {
        v.set(w.m.pos.x, w.m.pos.y + 0.9, w.m.pos.z).applyMatrix4(inv);
        if (Math.abs(v.x) < half.x - 0.45 && Math.abs(v.z) < half.z - 0.55 && v.y > 0.25 && v.y < 1.0) {
          ctx.fail('walk-through-vehicle', 'Toyota', `a walker ended up inside the car body (car-space ${v.x.toFixed(2)},${v.y.toFixed(2)},${v.z.toFixed(2)})`);
        }
      }
    }
    ctx.counts.walkRuns += walkers.length;
    for (const w of walkers) w.m.dispose();
    veh.car.place(start.x, start.y + 0.1, start.z, startYaw);
  }
}
