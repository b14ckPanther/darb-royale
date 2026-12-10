import * as THREE from 'three';
import type { Game } from '../game/game';
import { Motor, type MoveInput } from '../physics/motor';
import { GROUP, groups, RAPIER, FILTER, type Solid } from '../physics/physics';
import { MOVE } from '../config/tuning';
import { runDriveSuite } from './driveSuite';

/**
 * Collision suite.
 *
 * It checks the PHYSICS world against the RENDERED world, so it catches both tunnelling and
 * geometry that is visible but has no collider:
 *   audit  – every solid has colliders, every level mesh belongs to a solid
 *   walk   – character-controller probes sprint/jump/crouch into every building and prop from several directions
 *   shots  – the game's shot raycast is fired at every collider of every wall/prop from several directions
 *   drive  – (once the vehicle exists) cars are driven at every building and prop
 * A probe "passes through" when it ends a step overlapping a collider, when its path crosses a collider,
 * or when its path / a shot crosses a visible triangle that physics did not stop at.
 */

export interface SuiteOptions {
  /** Remove the colliders of a few solids first; the suite must then FAIL (proves the test has teeth). */
  sabotage?: boolean;
  walk?: boolean;
  shots?: boolean;
  drive?: boolean;
  /** Limit number of targets (debug). */
  limit?: number;
  trace?: string;
  /** Only test the solid with this name (building authoring). */
  only?: string;
}

interface Failure {
  type: string;
  solid: string;
  detail: string;
}

// ---------------------------------------------------------------- visual index (world-space triangle soup)

const CHUNK = 12;
const CELL = 8;

class VisualIndex {
  tris: Float32Array;
  chunkMin: Float32Array;
  chunkMax: Float32Array;
  chunkCount = 0;
  private grid = new Map<number, number[]>();
  triCount = 0;
  meshCount = 0;

  constructor(root: THREE.Object3D) {
    const list: THREE.Mesh[] = [];
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.visible) return;
      if (m.name.startsWith('fx:')) return;
      list.push(m);
    });
    let total = 0;
    let maxChunks = 16;
    for (const m of list) {
      const g = m.geometry;
      const n = Math.floor((g.index ? g.index.count : g.getAttribute('position').count) / 3);
      const copies = (m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1;
      total += n * copies;
      maxChunks += (Math.ceil(n / CHUNK) + 1) * copies;
    }
    this.tris = new Float32Array(total * 9);
    this.chunkMin = new Float32Array(maxChunks * 3);
    this.chunkMax = new Float32Array(maxChunks * 3);
    const v = new THREE.Vector3();
    const inst = new THREE.Matrix4(), world = new THREE.Matrix4();
    let t = 0;
    for (const m of list) {
      this.meshCount++;
      const g = m.geometry;
      const pos = g.getAttribute('position') as THREE.BufferAttribute;
      const idx = g.index;
      const n = idx ? idx.count : pos.count;
      const im = m as THREE.InstancedMesh;
      const copies = im.isInstancedMesh ? im.count : 1;
      for (let c = 0; c < copies; c++) {
        if (im.isInstancedMesh) {
          im.getMatrixAt(c, inst);
          world.multiplyMatrices(m.matrixWorld, inst);
          // destroyed / hidden instances have zero scale
          if (Math.abs(world.determinant()) < 1e-9) continue;
        } else world.copy(m.matrixWorld);
        let inChunk = 0;
        let ci = -1;
        for (let i = 0; i < n; i++) {
          const vi = idx ? idx.getX(i) : i;
          v.fromBufferAttribute(pos, vi).applyMatrix4(world);
          if (i % 3 === 0) {
            if (inChunk === 0) {
              ci = this.chunkCount++;
              this.chunkMin.set([Infinity, Infinity, Infinity], ci * 3);
              this.chunkMax.set([-Infinity, -Infinity, -Infinity], ci * 3);
              this.chunkStart[ci] = t / 9;
            }
          }
          this.tris[t++] = v.x; this.tris[t++] = v.y; this.tris[t++] = v.z;
          const o = ci * 3;
          if (v.x < this.chunkMin[o]) this.chunkMin[o] = v.x;
          if (v.y < this.chunkMin[o + 1]) this.chunkMin[o + 1] = v.y;
          if (v.z < this.chunkMin[o + 2]) this.chunkMin[o + 2] = v.z;
          if (v.x > this.chunkMax[o]) this.chunkMax[o] = v.x;
          if (v.y > this.chunkMax[o + 1]) this.chunkMax[o + 1] = v.y;
          if (v.z > this.chunkMax[o + 2]) this.chunkMax[o + 2] = v.z;
          if (i % 3 === 2) {
            inChunk++;
            this.chunkLen[ci] = inChunk;
            if (inChunk === CHUNK) inChunk = 0;
          }
        }
      }
    }
    this.triCount = t / 9;
    // bucket chunks into an XZ grid (huge chunks such as the ground go into a "global" list)
    for (let c = 0; c < this.chunkCount; c++) {
      const o = c * 3;
      const x0 = Math.floor(this.chunkMin[o] / CELL), x1 = Math.floor(this.chunkMax[o] / CELL);
      const z0 = Math.floor(this.chunkMin[o + 2] / CELL), z1 = Math.floor(this.chunkMax[o + 2] / CELL);
      if ((x1 - x0 + 1) * (z1 - z0 + 1) > 64) { this.global.push(c); continue; }
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
        const k = (x + 512) * 4096 + (z + 512);
        let b = this.grid.get(k);
        if (!b) this.grid.set(k, (b = []));
        b.push(c);
      }
    }
  }

  chunkStart: number[] = [];
  chunkLen: number[] = [];
  private global: number[] = [];
  private stamp = new Map<number, number>();
  private stampId = 0;

  /** Nearest hit distance along a ray, or Infinity. Double-sided. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): number {
    let best = Infinity;
    const ex = ox + dx * maxT, ez = oz + dz * maxT, ey = oy + dy * maxT;
    const minX = Math.min(ox, ex), maxX = Math.max(ox, ex), minZ = Math.min(oz, ez), maxZ = Math.max(oz, ez);
    const minY = Math.min(oy, ey), maxY = Math.max(oy, ey);
    const id = ++this.stampId;
    const test = (c: number) => {
      if (this.stamp.get(c) === id) return;
      this.stamp.set(c, id);
      const o = c * 3;
      if (this.chunkMax[o] < minX || this.chunkMin[o] > maxX || this.chunkMax[o + 2] < minZ || this.chunkMin[o + 2] > maxZ
        || this.chunkMax[o + 1] < minY || this.chunkMin[o + 1] > maxY) return;
      const s = this.chunkStart[c], n = this.chunkLen[c];
      const T = this.tris;
      for (let i = 0; i < n; i++) {
        const p = (s + i) * 9;
        const ax = T[p], ay = T[p + 1], az = T[p + 2];
        const e1x = T[p + 3] - ax, e1y = T[p + 4] - ay, e1z = T[p + 5] - az;
        const e2x = T[p + 6] - ax, e2y = T[p + 7] - ay, e2z = T[p + 8] - az;
        const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (det > -1e-9 && det < 1e-9) continue;
        const inv = 1 / det;
        const tx = ox - ax, ty = oy - ay, tz = oz - az;
        const u = (tx * px + ty * py + tz * pz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
        const vv = (dx * qx + dy * qy + dz * qz) * inv;
        if (vv < 0 || u + vv > 1) continue;
        const tt = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (tt >= 0 && tt <= maxT && tt < best) best = tt;
      }
    };
    for (const c of this.global) test(c);
    const x0 = Math.floor(minX / CELL), x1 = Math.floor(maxX / CELL), z0 = Math.floor(minZ / CELL), z1 = Math.floor(maxZ / CELL);
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const b = this.grid.get((x + 512) * 4096 + (z + 512));
      if (b) for (const c of b) test(c);
    }
    return best;
  }
}

// ---------------------------------------------------------------- suite

const DIRS8 = Array.from({ length: 8 }, (_, i) => (i / 8) * Math.PI * 2);
const DIRS16 = Array.from({ length: 16 }, (_, i) => (i / 16) * Math.PI * 2 + 0.11);
const UNIT_Q = { x: 0, y: 0, z: 0, w: 1 };

interface Walker {
  motor: Motor;
  input: MoveInput;
  active: boolean;
  solid: Solid | null;
  label: string;
  steps: number;
  maxSteps: number;
  mode: 'sprint' | 'crouch' | 'jump';
  prev: THREE.Vector3;
  failed: boolean;
  moved: number;
}

export async function runCollisionSuite(game: Game, opts: SuiteOptions = {}) {
  const t0 = performance.now();
  const ph = game.physics;
  const world = ph.world;
  const failures: Failure[] = [];
  const traceLog: any[] = [];
  const counts = { walkRuns: 0, walkSteps: 0, shots: 0, shotEdgeRetests: 0, driveRuns: 0, driveSteps: 0, skippedStarts: 0, controllerRejects: 0 };
  const fail = (type: string, solid: string, detail: string) => {
    if (failures.length < 400) failures.push({ type, solid, detail });
  };
  const wasFrozen = game.frozen;
  game.frozen = true;

  const targets = ph.solids.filter((s) => (s.kind === 'building' || s.kind === 'prop' || s.kind === 'boundary') && !s.destroyed && (!opts.only || s.name === opts.only));
  const sabotaged: string[] = [];
  if (opts.sabotage) {
    // knock the colliders out of one building wall set and two props
    const b = targets.find((s) => s.kind === 'building');
    const props = targets.filter((s) => s.kind === 'prop').slice(3, 5);
    for (const s of [b, ...props]) if (s) { ph.removeSolidColliders(s); sabotaged.push(s.name); }
    ph.step();
  }

  // ---- audit
  const visualOwners = new Set<THREE.Object3D>();
  let colliderTotal = 0, detailTotal = 0, partTotal = 0;
  for (const s of ph.solids) {
    for (const v of s.visuals) visualOwners.add(v);
    colliderTotal += s.colliders.length;
    detailTotal += s.meta.details ?? 0;
    partTotal += s.meta.parts ?? 0;
    const solidParts = (s.meta.parts ?? 0) - (s.meta.details ?? 0);
    if (!opts.sabotage && solidParts > 0 && s.colliders.length === 0 && !s.destroyed) fail('audit-no-collider', s.name, 'solid has geometry but no colliders');
    if (!opts.sabotage && solidParts > 0 && s.colliders.length < solidParts && !s.destroyed) {
      fail('audit-missing-collider', s.name, `${solidParts} solid parts but only ${s.colliders.length} colliders`);
    }
  }
  let orphanMeshes = 0;
  game.worldRoot.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.name.startsWith('fx:')) return;
    if (!visualOwners.has(m)) { orphanMeshes++; fail('audit-orphan-mesh', m.name || '(unnamed)', 'level mesh is not owned by any solid (no collider source)'); }
  });

  const visual = new VisualIndex(game.worldRoot);

  // ---- shots: the same raycast the weapons use
  const shotRay = (o: THREE.Vector3, d: THREE.Vector3, max: number) => {
    const fn = (game as any).fireRay as undefined | ((o: THREE.Vector3, d: THREE.Vector3, max: number) => number);
    if (fn) return fn.call(game, o, d, max);
    const hit = ph.castRay(o, d, max, FILTER.shot);
    return hit ? hit.dist : Infinity;
  };
  if (opts.shots !== false) {
    const o = new THREE.Vector3(), d = new THREE.Vector3(), c = new THREE.Vector3();
    const o2 = new THREE.Vector3(), side = new THREE.Vector3(), up2 = new THREE.Vector3(), UP3 = new THREE.Vector3(0, 1, 0);
    const offsets: [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0.7, 0.25, 0.7], [-0.7, 0.3, -0.7], [0.6, 0.5, -0.6], [-0.5, 0.15, 0.85]];
    for (const s of targets) {
      const cols = s.colliders.length ? s.colliders : [];
      // sabotaged solids have no colliders: aim at their bounds so the visual check can catch the hole
      const aimPoints: { c: THREE.Vector3; ext: number; convex: boolean }[] = [];
      for (const col of cols) {
        const tr = col.translation();
        const sh = col.shape;
        let ext = 1;
        let convex = true;
        if (sh.type === RAPIER.ShapeType.Cuboid) { const he = (sh as RAPIER.Cuboid).halfExtents; ext = Math.hypot(he.x, he.y, he.z); }
        else if (sh.type === RAPIER.ShapeType.Cylinder) ext = Math.hypot((sh as RAPIER.Cylinder).halfHeight, (sh as RAPIER.Cylinder).radius);
        else convex = false;
        if (convex) aimPoints.push({ c: new THREE.Vector3(tr.x, tr.y, tr.z), ext, convex });
      }
      if (!aimPoints.length || aimPoints.length < cols.length) {
        // hull / trimesh colliders (or none): aim at a lattice of points inside the solid's bounds
        const bb = s.aabb;
        if (!bb.isEmpty()) {
          const size = bb.getSize(new THREE.Vector3());
          const nx = Math.min(4, Math.max(1, Math.round(size.x / 3))), nz = Math.min(4, Math.max(1, Math.round(size.z / 3)));
          for (let ix = 0; ix < nx; ix++) for (let iz = 0; iz < nz; iz++) for (const fy of [0.25, 0.6]) {
            aimPoints.push({
              c: new THREE.Vector3(bb.min.x + ((ix + 0.5) / nx) * size.x, bb.min.y + fy * size.y, bb.min.z + ((iz + 0.5) / nz) * size.z),
              ext: Math.max(1, size.length() * 0.3), convex: false,
            });
          }
        }
      }
      for (const ap of aimPoints) {
        for (const off of offsets) {
          d.set(-off[0], -off[1], -off[2]).normalize();
          const reach = ap.ext + 7;
          o.copy(ap.c).addScaledVector(d, -reach);
          if (o.y < 0.3) { o.y = 0.3; d.copy(c.copy(ap.c).sub(o)).normalize(); }
          const max = reach + ap.ext + 12;
          const dp = shotRay(o, d, max);
          const dv = visual.raycast(o.x, o.y, o.z, d.x, d.y, d.z, max);
          counts.shots++;
          if (dp > dv + 0.3) {
            // A ray that grazes the exact edge of a box can hit the rendered edge but miss the collider by
            // floating-point luck. A real hole is still a hole a few centimetres to either side, so confirm
            // with four nudged rays before calling it a failure.
            let confirmed = 0;
            side.crossVectors(d, UP3);
            if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
            side.normalize();
            up2.crossVectors(side, d).normalize();
            for (const [a, b] of [[1, 0.6], [-1, -0.6], [0.6, -1], [-0.6, 1]] as const) {
              o2.copy(o).addScaledVector(side, a * 0.045).addScaledVector(up2, b * 0.045);
              const p2 = shotRay(o2, d, max);
              const v2 = visual.raycast(o2.x, o2.y, o2.z, d.x, d.y, d.z, max);
              if (p2 > v2 + 0.3) confirmed++;
            }
            counts.shotEdgeRetests++;
            if (confirmed >= 3) fail('shot-through-visible', s.name, `shot from (${o.x.toFixed(1)},${o.y.toFixed(1)},${o.z.toFixed(1)}) travelled ${dp === Infinity ? 'forever' : dp.toFixed(2)} m but a visible surface is at ${dv.toFixed(2)} m`);
          } else if (ap.convex) {
            const dc = o.distanceTo(ap.c);
            if (dp > dc + 0.02) fail('shot-through-collider', s.name, `shot passed the centre of a solid collider (hit at ${dp === Infinity ? 'nothing' : dp.toFixed(2)} m, centre at ${dc.toFixed(2)} m)`);
          }
        }
      }
    }
  }

  // ---- walk probes
  if (opts.walk !== false) {
    const POOL = 72;
    const walkers: Walker[] = [];
    for (let i = 0; i < POOL; i++) {
      walkers.push({
        motor: new Motor(ph, GROUP.TESTER), input: { x: 0, z: 0, sprint: true, crouch: false, jump: false, walk: false },
        active: false, solid: null, label: '', steps: 0, maxSteps: 0, mode: 'sprint', prev: new THREE.Vector3(), failed: false, moved: 0,
      });
      walkers[i].motor.teleport(0, 300 + i * 3, 0);
    }
    // Penetration probe: the capsule shrunk by the same 7 cm all round (sides and head), lifted clear of the floor.
    const shrunkStand = new RAPIER.Capsule(MOVE.standHeight / 2 - MOVE.radius - 0.025, MOVE.radius - 0.07);
    const shrunkCrouch = new RAPIER.Capsule(MOVE.crouchHeight / 2 - MOVE.radius - 0.025, MOVE.radius - 0.07);
    const testerFilter = groups(GROUP.TESTER, GROUP.WORLD | GROUP.WATER | GROUP.BOUNDARY);
    // A start point is only valid when the FULL capsule fits there (a probe dropped into palm fronds or between
    // parts that overlap it would start out penetrating, which says nothing about walking through walls).
    const fullStand = new RAPIER.Capsule(MOVE.standHeight / 2 - MOVE.radius, MOVE.radius);
    const freeAt = (x: number, y: number, z: number) => {
      let hit = false;
      world.intersectionsWithShape({ x, y: y + MOVE.standHeight / 2 + 0.035, z }, UNIT_Q, fullStand, () => { hit = true; return false; }, undefined, testerFilter);
      return !hit;
    };

    interface Job { solid: Solid; sx: number; sz: number; sy?: number; dx: number; dz: number; steps: number; mode: Walker['mode']; label: string }
    const jobs: Job[] = [];
    const list = opts.limit ? targets.slice(0, opts.limit) : targets;
    for (const s of list) {
      if (s.aabb.isEmpty()) continue;
      const c = s.aabb.getCenter(new THREE.Vector3());
      const size = s.aabb.getSize(new THREE.Vector3());
      const rad = Math.hypot(size.x, size.z) / 2;
      const isB = s.kind === 'building';
      if (s.kind === 'boundary') continue; // handled below with dedicated runs
      const dirs = isB ? DIRS16 : DIRS8;
      const modes: Walker['mode'][] = isB ? ['sprint', 'jump', 'crouch'] : ['sprint', 'jump'];
      for (const a of dirs) {
        const ux = Math.cos(a), uz = Math.sin(a);
        for (const mode of modes) {
          // outside -> in
          const dist = rad + 2.2;
          jobs.push({ solid: s, sx: c.x + ux * dist, sz: c.z + uz * dist, dx: -ux, dz: -uz, steps: Math.min(520, Math.ceil(((dist + rad * 0.6 + 2) / MOVE.run) * 60)), mode, label: `in@${Math.round((a * 180) / Math.PI)}°/${mode}` });
        }
        void isB;
      }
      if (isB) {
        // inside -> out, on EVERY floor level (ground floor, mezzanines, roof): find the walkable heights under a
        // 3x3 lattice of interior points by probing down from several heights, then run outwards in 16 directions.
        for (const fx of [-0.6, 0, 0.6]) for (const fz of [-0.6, 0, 0.6]) {
          const px = c.x + fx * size.x * 0.5, pz = c.z + fz * size.z * 0.5;
          const levels: number[] = [];
          for (const from of [s.aabb.max.y + 3, 14, 10.5, 8, 6, 4.4, 3.2, 2.2]) {
            if (from > s.aabb.max.y + 3.01) continue;
            const d = ph.rayDist(px, from, pz, 0, -1, 0, from + 8, FILTER.worldOnly);
            if (d < 0.06 || d >= from + 8) continue;
            const y = from - d;
            if (!levels.some((l) => Math.abs(l - y) < 0.25)) levels.push(y);
          }
          for (const y of levels) {
            for (const a of DIRS16) {
              jobs.push({ solid: s, sx: px, sz: pz, sy: y, dx: Math.cos(a), dz: Math.sin(a), steps: Math.min(520, Math.ceil(((rad + 4) / MOVE.sprint) * 60)), mode: levels.indexOf(y) % 2 ? 'jump' : 'sprint', label: `out(${fx},${fz})@y${y.toFixed(1)}/${Math.round((a * 180) / Math.PI)}°` });
            }
          }
        }
      }
    }
    // containment field: walk/swim into each wall
    for (const s of targets.filter((t) => t.kind === 'boundary')) {
      for (const [x, z, dx, dz] of [[0, -140, 0, -1], [0, 140, 0, 1], [-140, 0, -1, 0], [140, 0, 1, 0]] as const) {
        jobs.push({ solid: s, sx: x, sz: z, dx, dz, steps: 420, mode: 'sprint', label: `boundary(${dx},${dz})` });
      }
    }

    let jobIdx = 0;
    const assign = (w: Walker): boolean => {
      while (jobIdx < jobs.length) {
        const j = jobs[jobIdx++];
        // find a free start: drop onto whatever is below; nudge outward if blocked
        let sx = j.sx, sz = j.sz, ok = false, gy = 0;
        if (j.sy !== undefined) {
          // explicit floor level: nudge sideways a little if furniture is in the way
          for (const [ox, oz] of [[0, 0], [0.9, 0], [-0.9, 0], [0, 0.9], [0, -0.9], [1.5, 1.5], [-1.5, -1.5]] as const) {
            const y = j.sy + 1.2 - ph.rayDist(sx + ox, j.sy + 1.2, sz + oz, 0, -1, 0, 2.2, FILTER.worldOnly);
            if (Math.abs(y - j.sy) < 0.5 && freeAt(sx + ox, y + 0.05, sz + oz)) { sx += ox; sz += oz; gy = y; ok = true; break; }
          }
        } else {
          for (let k = 0; k < 4 && !ok; k++) {
            gy = ph.groundY(sx, sz, 40, FILTER.worldOnly);
            if (gy > -50 && freeAt(sx, gy + 0.05, sz)) ok = true;
            else { sx -= j.dx * 1.3; sz -= j.dz * 1.3; }
          }
        }
        if (!ok) { counts.skippedStarts++; continue; }
        (w as any).prevInfo = `${w.solid?.name}|${w.label}|steps=${w.steps}|pos=${w.motor.pos.toArray().map((v) => v.toFixed(2))}|crouched=${w.motor.crouched}|swim=${w.motor.swimming}|vault=${w.motor.vaultT.toFixed(2)}|gr=${w.motor.grounded}`;
        w.motor.teleport(sx, gy + 0.06, sz);
        w.motor.grounded = false;
        w.input.x = j.dx; w.input.z = j.dz;
        w.input.sprint = j.mode !== 'crouch';
        w.input.crouch = j.mode === 'crouch';
        w.input.jump = false;
        w.active = true; w.solid = j.solid; w.label = j.label; w.steps = 0; w.maxSteps = j.steps; w.mode = j.mode;
        w.prev.set(sx, gy + 0.06, sz); w.failed = false; w.moved = 0;
        counts.walkRuns++;
        return true;
      }
      return false;
    };
    for (const w of walkers) assign(w);
    ph.step();
    const dt = ph.fixedDt;
    const from = new THREE.Vector3(), to = new THREE.Vector3(), seg = new THREE.Vector3();
    let guard = 0;
    while (walkers.some((w) => w.active) && guard++ < 400000) {
      for (const w of walkers) {
        if (!w.active) continue;
        const m = w.motor;
        w.prev.copy(m.pos);
        if (w.mode === 'jump') w.input.jump = w.steps % 34 === 8;
        m.step(w.input, dt);
        w.steps++;
        if (opts.trace && `${w.solid!.name}|${w.label}` === opts.trace && w.steps < 8) {
          traceLog.push({ step: w.steps, prev: w.prev.toArray(), pos: m.pos.toArray(), vel: m.vel.toArray(), grounded: m.grounded, body: m.body.translation(), col: m.collider.translation(), mode: w.mode, wi: walkers.indexOf(w), prevInfo: (w as any).prevInfo,
            cols: (() => { const k = (m as any).kcc; const out: any[] = []; for (let i = 0; i < k.numComputedCollisions(); i++) { const c = k.computedCollision(i); out.push({ who: ph.info.get(c.collider?.handle ?? -1)?.solid?.name ?? (ph.info.has(c.collider?.handle ?? -1) ? 'entity' : 'unknown'), toi: c.toi, n: c.normal1, applied: c.translationDeltaApplied, groups: c.collider?.collisionGroups().toString(16), tr: c.collider?.translation() }); } return out; })() });
        }
        counts.walkSteps++;
        // --- did this step pass through anything?
        const h = m.height;
        for (const fh of [0.5, 0.2]) {
          const lift = Math.max(0.3, h * fh);
          from.set(w.prev.x, w.prev.y + lift, w.prev.z);
          to.set(m.pos.x, m.pos.y + lift, m.pos.z);
          seg.subVectors(to, from);
          const len = seg.length();
          if (len < 1e-5) continue;
          seg.multiplyScalar(1 / len);
          const dp = ph.rayDist(from.x, from.y, from.z, seg.x, seg.y, seg.z, len, testerFilter);
          if (dp < len - 1e-4) { fail('walk-crossed-collider', w.solid!.name, `${w.label}: path crossed a collider near (${m.pos.x.toFixed(2)},${m.pos.y.toFixed(2)},${m.pos.z.toFixed(2)})`); w.failed = true; }
          const dv = visual.raycast(from.x, from.y, from.z, seg.x, seg.y, seg.z, len);
          if (dv < len) { fail('walk-through-visible', w.solid!.name, `${w.label}: walked through a visible surface near (${m.pos.x.toFixed(2)},${m.pos.y.toFixed(2)},${m.pos.z.toFixed(2)})`); w.failed = true; }
        }
        let inside = false;
        world.intersectionsWithShape({ x: m.pos.x, y: m.pos.y + h / 2 + 0.025, z: m.pos.z }, UNIT_Q, m.crouched ? shrunkCrouch : shrunkStand, () => { inside = true; return false; }, undefined, testerFilter);
        if (inside) { fail('walk-penetration', w.solid!.name, `${w.label}: capsule overlaps a collider at (${m.pos.x.toFixed(2)},${m.pos.y.toFixed(2)},${m.pos.z.toFixed(2)}) step ${w.steps} prev (${w.prev.x.toFixed(2)},${w.prev.y.toFixed(2)},${w.prev.z.toFixed(2)}) crouched=${m.crouched} grounded=${m.grounded} h=${m.height}`); w.failed = true; }
        w.moved += Math.hypot(m.pos.x - w.prev.x, m.pos.z - w.prev.z);
        if (w.failed || w.steps >= w.maxSteps) {
          w.active = false;
          if (!assign(w)) m.teleport(0, 300 + walkers.indexOf(w) * 3, 0);
        }
      }
      ph.step();
      if (guard % 600 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    for (const w of walkers) { counts.controllerRejects += w.motor.rejected; w.motor.dispose(); }
  }

  // ---- drive probes (registered by the vehicle module)
  const drive = !!game.carAssets;
  if (opts.drive !== false && drive) {
    await runDriveSuite(game, { targets, visual, fail, counts: counts as any, limit: opts.limit });
  }

  ph.step();
  game.frozen = wasFrozen;
  const byType: Record<string, number> = {};
  for (const f of failures) byType[f.type] = (byType[f.type] ?? 0) + 1;
  return {
    ok: failures.length === 0,
    ms: Math.round(performance.now() - t0),
    solids: ph.solids.length,
    targets: targets.length,
    buildings: targets.filter((t) => t.kind === 'building').length,
    props: targets.filter((t) => t.kind === 'prop').length,
    colliders: colliderTotal,
    parts: partTotal,
    surfaceDetails: detailTotal,
    orphanMeshes,
    visualTriangles: visual.triCount,
    visualMeshes: visual.meshCount,
    driveTested: drive && opts.drive !== false,
    counts,
    sabotaged,
    failureCount: failures.length,
    byType,
    failures: failures.slice(0, 60),
    trace: traceLog,
  };
}
