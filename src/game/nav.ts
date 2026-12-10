import * as THREE from 'three';
import { Physics, RAPIER, FILTER } from '../physics/physics';
import { Rng } from '../core/math';

const CELL = 1.25;
const X0 = -127.5, Z0 = -127.5;
const NX = 204, NZ = 204;
// direction order: E, SE, S, SW, W, NW, N, NE
const DX = [1, 1, 0, -1, -1, -1, 0, 1];
const DZ = [0, 1, 1, 1, 0, -1, -1, -1];
const COST = [1, 1.4142, 1, 1.4142, 1, 1.4142, 1, 1.4142];
const UNIT_Q = { x: 0, y: 0, z: 0, w: 1 };

/**
 * Ground-level walk grid sampled from the physics world after the district is built, plus A* over it.
 * Bots navigate with this; it knows about doors, walls, props and water because it is derived from colliders.
 */
export class Nav {
  readonly walk = new Uint8Array(NX * NZ);
  readonly height = new Float32Array(NX * NZ);
  readonly edges = new Uint8Array(NX * NZ);
  private penalty = new Float32Array(NX * NZ);
  walkable = 0;
  buildMs = 0;
  // A* scratch
  private g = new Float32Array(NX * NZ);
  private f = new Float32Array(NX * NZ);
  private from = new Int32Array(NX * NZ);
  private stamp = new Uint32Array(NX * NZ);
  private closed = new Uint32Array(NX * NZ);
  private run = 0;
  private heap: number[] = [];

  idx(x: number, z: number) {
    const ix = Math.floor((x - X0) / CELL), iz = Math.floor((z - Z0) / CELL);
    if (ix < 0 || iz < 0 || ix >= NX || iz >= NZ) return -1;
    return iz * NX + ix;
  }
  cx(i: number) { return X0 + ((i % NX) + 0.5) * CELL; }
  cz(i: number) { return Z0 + (Math.floor(i / NX) + 0.5) * CELL; }

  build(physics: Physics) {
    const t0 = performance.now();
    const shape = new RAPIER.Capsule(0.56, 0.36);
    const world = physics.world;
    for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++) {
      const i = iz * NX + ix;
      const x = X0 + (ix + 0.5) * CELL, z = Z0 + (iz + 0.5) * CELL;
      // Probe from below door-lintel height, otherwise doorway cells read as blocked.
      const d = physics.rayDist(x, 2.3, z, 0, -1, 0, 4, FILTER.worldOnly);
      const h = 2.3 - d;
      this.height[i] = h;
      if (d >= 4 || h < -0.25 || h > 0.9) continue;
      let blocked = false;
      world.intersectionsWithShape({ x, y: h + 1.06, z }, UNIT_Q, shape, () => { blocked = true; return false; }, undefined, FILTER.worldOnly);
      if (!blocked) { this.walk[i] = 1; this.walkable++; }
    }
    // edges: E, SE, S, SW checked with rays at shin and chest height, then mirrored
    const clear = (a: number, b: number) => {
      if (Math.abs(this.height[a] - this.height[b]) > 0.32) return false;
      const ax = this.cx(a), az = this.cz(a), bx = this.cx(b), bz = this.cz(b);
      const len = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / len, uz = (bz - az) / len;
      const h = Math.max(this.height[a], this.height[b]);
      return physics.rayDist(ax, h + 0.38, az, ux, 0, uz, len, FILTER.worldOnly) >= len
        && physics.rayDist(ax, h + 1.25, az, ux, 0, uz, len, FILTER.worldOnly) >= len;
    };
    for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++) {
      const i = iz * NX + ix;
      if (!this.walk[i]) continue;
      for (const dir of [0, 2]) {
        const jx = ix + DX[dir], jz = iz + DZ[dir];
        if (jx < 0 || jz < 0 || jx >= NX || jz >= NZ) continue;
        const j = jz * NX + jx;
        if (this.walk[j] && clear(i, j)) { this.edges[i] |= 1 << dir; this.edges[j] |= 1 << ((dir + 4) % 8); }
      }
    }
    // diagonals only where both orthogonal steps are open on both sides (no corner cutting)
    for (let iz = 0; iz < NZ - 1; iz++) for (let ix = 0; ix < NX; ix++) {
      const i = iz * NX + ix;
      if (!this.walk[i]) continue;
      for (const dir of [1, 3]) {
        const jx = ix + DX[dir], jz = iz + DZ[dir];
        if (jx < 0 || jx >= NX) continue;
        const j = jz * NX + jx;
        if (!this.walk[j]) continue;
        const side = iz * NX + jx, down = jz * NX + ix;
        const sideDir = dir === 1 ? 0 : 4;
        if (!(this.edges[i] & (1 << sideDir)) || !(this.edges[i] & (1 << 2))) continue;
        if (!(this.edges[side] & (1 << 2)) || !(this.edges[down] & (1 << sideDir))) continue;
        this.edges[i] |= 1 << dir;
        this.edges[j] |= 1 << ((dir + 4) % 8);
      }
    }
    // Keep only the region connected to the streets, so nobody is ever sent somewhere unreachable.
    this.keepMainRegion();
    // keep paths off walls and prop edges
    for (let i = 0; i < NX * NZ; i++) {
      if (!this.walk[i]) continue;
      let open = 0;
      for (let d = 0; d < 8; d++) if (this.edges[i] & (1 << d)) open++;
      this.penalty[i] = open === 8 ? 0 : open >= 6 ? 0.6 : 1.6;
    }
    this.buildMs = Math.round(performance.now() - t0);
  }

  /** Cells cut off from the street network (sealed rooms, prop tops) are dropped from the graph. */
  regions = 0;
  private keepMainRegion() {
    const comp = new Int32Array(NX * NZ).fill(-1);
    const sizes: number[] = [];
    const stack: number[] = [];
    for (let i = 0; i < NX * NZ; i++) {
      if (!this.walk[i] || comp[i] >= 0) continue;
      const id = sizes.length;
      let n = 0;
      comp[i] = id;
      stack.push(i);
      while (stack.length) {
        const c = stack.pop()!;
        n++;
        for (let d = 0; d < 8; d++) {
          if (!(this.edges[c] & (1 << d))) continue;
          const m = c + DX[d] + DZ[d] * NX;
          if (comp[m] < 0) { comp[m] = id; stack.push(m); }
        }
      }
      sizes.push(n);
    }
    this.regions = sizes.length;
    const main = sizes.indexOf(Math.max(...sizes));
    this.walkable = 0;
    for (let i = 0; i < NX * NZ; i++) {
      if (!this.walk[i]) continue;
      if (comp[i] !== main) { this.walk[i] = 0; this.edges[i] = 0; }
      else this.walkable++;
    }
  }

  /** Nearest walkable cell to a point (spiral search). */
  nearest(x: number, z: number, maxCells = 10): number {
    const ix = Math.floor((x - X0) / CELL), iz = Math.floor((z - Z0) / CELL);
    let best = -1, bd = Infinity;
    for (let r = 0; r <= maxCells; r++) {
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const jx = ix + dx, jz = iz + dz;
        if (jx < 0 || jz < 0 || jx >= NX || jz >= NZ) continue;
        const j = jz * NX + jx;
        if (!this.walk[j] || !this.edges[j]) continue;
        const d = (this.cx(j) - x) ** 2 + (this.cz(j) - z) ** 2;
        if (d < bd) { bd = d; best = j; }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  isWalkable(x: number, z: number) {
    const i = this.idx(x, z);
    return i >= 0 && this.walk[i] === 1;
  }

  /** Straight-line walkability using the edge graph (used to smooth paths and for direct moves). */
  lineWalkable(ax: number, az: number, bx: number, bz: number): boolean {
    let cur = this.idx(ax, az);
    const end = this.idx(bx, bz);
    if (cur < 0 || end < 0 || !this.walk[cur] || !this.walk[end]) return false;
    const len = Math.hypot(bx - ax, bz - az);
    const steps = Math.ceil(len / (CELL * 0.4));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const n = this.idx(ax + (bx - ax) * t, az + (bz - az) * t);
      if (n === cur) continue;
      if (n < 0 || !this.walk[n]) return false;
      const dx = (n % NX) - (cur % NX), dz = Math.floor(n / NX) - Math.floor(cur / NX);
      if (Math.abs(dx) > 1 || Math.abs(dz) > 1) return false;
      let dir = -1;
      for (let d = 0; d < 8; d++) if (DX[d] === dx && DZ[d] === dz) dir = d;
      if (dir < 0 || !(this.edges[cur] & (1 << dir))) return false;
      cur = n;
    }
    return true;
  }

  private push(i: number) {
    const h = this.heap, f = this.f;
    h.push(i);
    let c = h.length - 1;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (f[h[p]] <= f[h[c]]) break;
      [h[p], h[c]] = [h[c], h[p]];
      c = p;
    }
  }
  private pop(): number {
    const h = this.heap, f = this.f;
    const top = h[0];
    const last = h.pop()!;
    if (h.length) {
      h[0] = last;
      let p = 0;
      for (;;) {
        const l = p * 2 + 1, r = l + 1;
        let m = p;
        if (l < h.length && f[h[l]] < f[h[m]]) m = l;
        if (r < h.length && f[h[r]] < f[h[m]]) m = r;
        if (m === p) break;
        [h[p], h[m]] = [h[m], h[p]];
        p = m;
      }
    }
    return top;
  }

  /** A* from a to b. Fills `out` with smoothed waypoints (feet positions). */
  findPath(ax: number, az: number, bx: number, bz: number, out: THREE.Vector3[]): boolean {
    out.length = 0;
    const start = this.nearest(ax, az), goal = this.nearest(bx, bz);
    if (start < 0 || goal < 0) return false;
    const run = ++this.run;
    const { g, f, from, stamp, closed, edges, penalty } = this;
    this.heap.length = 0;
    const gx = goal % NX, gz = Math.floor(goal / NX);
    const hfn = (i: number) => {
      const dx = Math.abs((i % NX) - gx), dz = Math.abs(Math.floor(i / NX) - gz);
      return Math.max(dx, dz) + 0.4142 * Math.min(dx, dz);
    };
    g[start] = 0; f[start] = hfn(start); from[start] = -1; stamp[start] = run;
    this.push(start);
    let found = false, guard = 0;
    while (this.heap.length && guard++ < 300000) {
      const cur = this.pop();
      if (closed[cur] === run) continue;
      closed[cur] = run;
      if (cur === goal) { found = true; break; }
      const e = edges[cur];
      for (let d = 0; d < 8; d++) {
        if (!(e & (1 << d))) continue;
        const n = cur + DX[d] + DZ[d] * NX;
        if (closed[n] === run) continue;
        const ng = g[cur] + COST[d] + penalty[n];
        if (stamp[n] !== run || ng < g[n]) {
          stamp[n] = run; g[n] = ng; f[n] = ng + hfn(n); from[n] = cur;
          this.push(n);
        }
      }
    }
    if (!found) return false;
    const cells: number[] = [];
    for (let c = goal; c !== -1; c = from[c]) cells.push(c);
    cells.reverse();
    // string pulling
    let anchor = 0;
    const add = (i: number) => out.push(new THREE.Vector3(this.cx(i), this.height[i], this.cz(i)));
    while (anchor < cells.length - 1) {
      let far = anchor + 1;
      for (let j = Math.min(cells.length - 1, anchor + 40); j > anchor + 1; j--) {
        if (this.lineWalkable(this.cx(cells[anchor]), this.cz(cells[anchor]), this.cx(cells[j]), this.cz(cells[j]))) { far = j; break; }
      }
      add(cells[far]);
      anchor = far;
    }
    if (!out.length) add(goal);
    return true;
  }

  /** Random walkable point within a disc. */
  randomPoint(rng: Rng, cx: number, cz: number, radius: number, out = new THREE.Vector3()): THREE.Vector3 | null {
    for (let k = 0; k < 24; k++) {
      const a = rng.next() * Math.PI * 2, r = Math.sqrt(rng.next()) * radius;
      const i = this.idx(cx + Math.cos(a) * r, cz + Math.sin(a) * r);
      if (i >= 0 && this.walk[i] && this.edges[i] === 255) return out.set(this.cx(i), this.height[i], this.cz(i));
    }
    const i = this.nearest(cx, cz, 30);
    return i >= 0 ? out.set(this.cx(i), this.height[i], this.cz(i)) : null;
  }
}
