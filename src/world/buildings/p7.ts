import * as THREE from 'three';
import type { Builder } from '../buildings';
import type { Kit, Opening, PartOpts } from '../kit';
import { PAL } from '../materials';
import { ceilingLight, counter, crateStack, desk, lockers, plant, screenWall, shelf, sofa, table, wallLamp } from '../furnish';

/**
 * Project 7 — "Terraced ziggurat". Three stepped tiers of stone, green plaster and marble. A grand axial
 * stair climbs the front between stepped gold-capped cheeks to the first and second terraces; every terrace
 * edge is a planted trough over a gold fascia line. Ground tier: hypostyle hall around a marble sanctum that
 * holds the cache. Second tier: council hall (also reached by an inner stair). Top: open pavilion carrying
 * the name frieze, a fire bowl and a gold pyramidion beacon. Local +Z is the front.
 */
const F0 = 0.16; // ground floor top
const C0 = 3.6; // ground ceiling underside
const T1 = 3.9; // first terrace / council hall floor
const C1 = 7.0; // council hall ceiling underside
const T2 = 7.3; // second terrace
const PC = 10.35; // pavilion ceiling underside
const PT = 12.75; // frieze top
const DOOR = 3.2;
const H0 = C0 - F0;
const H1 = C1 - T1;

// tier wall faces
const A = { x: 27.2, zf: 9.4, zb: -14.5, t: 0.5 };
const B = { x: 19.5, zf: 3.4, zb: -10.4, t: 0.4 };
const OV = 0.4; // terrace slab overhang beyond the wall face
const TR = 0.8; // planter trough height
// inner stair well (ground hall -> council hall)
const WELL = { x0: 11, x1: 16, z0: -10, z1: -7.8 };

const DECAL: PartOpts = { solid: false };
const rnd = (s: number) => { const v = Math.sin(s * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };

let _leaf: THREE.MeshStandardMaterial | null = null;
function leafMat() {
  if (!_leaf) { _leaf = new THREE.MeshStandardMaterial({ color: 0x24643f, roughness: 0.92, flatShading: true }); _leaf.name = 'p7-foliage'; }
  return _leaf;
}
const lumps: THREE.BufferGeometry[] = [];
/** Foliage lump: a gently deformed icosphere (its collider is the convex hull). */
function lumpGeo(i: number): THREE.BufferGeometry {
  const key = ((i % 3) + 3) % 3;
  if (!lumps[key]) {
    const g = new THREE.IcosahedronGeometry(1, 1);
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    const seed = key * 2.3 + 0.7;
    for (let n = 0; n < p.count; n++) {
      v.fromBufferAttribute(p, n);
      v.multiplyScalar(1 + 0.16 * Math.sin(v.x * 3.1 + seed) * Math.cos(v.y * 2.7 + seed * 1.7) * Math.sin(v.z * 3.7 + seed * 0.3));
      p.setXYZ(n, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    lumps[key] = g;
  }
  return lumps[key];
}

/** Planter trough along a terrace edge: stone box, soil bed and a rhythm of hedge lumps. */
function trough(k: Kit, x0: number, z0: number, x1: number, z1: number, y: number, seed: number) {
  const w = x1 - x0, d = z1 - z0, alongX = w >= d, len = alongX ? w : d;
  k.slab('concrete_dark', x0, y, z0, w, TR, d);
  const n = Math.max(1, Math.round(len / 6.5));
  for (let i = 0; i < n; i++) {
    const r = rnd(seed + i * 7.3), r2 = rnd(seed * 3.1 + i * 1.9);
    const t = (i + 0.5 + (r - 0.5) * 0.3) / n;
    const half = Math.min(len / n / 2 - 0.3, 1.5 + r * 1.0), hgt = 0.5 + r2 * 0.34;
    const cx = alongX ? x0 + t * w : (x0 + x1) / 2, cz = alongX ? (z0 + z1) / 2 : z0 + t * d;
    k.mesh('grass', lumpGeo(i + Math.round(seed)), cx, y + TR + hgt * 0.4, cz, {
      scale: new THREE.Vector3(alongX ? half : 0.6, hgt, alongX ? 0.6 : half), hint: 'hull', surface: 'grass', material: leafMat(),
    });
  }
}

/** Buttress pier standing proud of a tier wall, with an optional gold light slot down its face. */
function pier(k: Kit, x: number, z: number, nx: number, nz: number, y0: number, h: number, glow: boolean) {
  const sx = nz ? 1.0 : 0.3, sz = nz ? 0.3 : 1.0;
  k.box('marble', sx, h, sz, x + nx * 0.15, y0 + h / 2, z + nz * 0.15);
  if (glow) k.box('glow_gold', nz ? 0.14 : 0.02, h - 1.3, nz ? 0.02 : 0.14, x + nx * 0.311, y0 + h / 2 + 0.05, z + nz * 0.311, DECAL);
}

interface Gap { c: number; w: number; door?: boolean; sill?: number }
type Sides = Record<'n' | 's' | 'w' | 'e', Gap[]>;
/** Tier shell: four walls with doors (gold jambs) and windows glazed through the full wall depth. */
function shell(k: Kit, mat: string, hx: number, z0: number, z1: number, y0: number, h: number, t: number, doorH: number, g: Sides) {
  const op = (gaps: Gap[], origin: number): Opening[] => gaps.map((q) => (q.door
    ? { at: q.c - origin, w: q.w, h: doorH, frame: false }
    : { at: q.c - origin, w: q.w, sill: q.sill ?? 0.9, h: h - (q.sill ?? 0.9), frame: false }));
  k.room(mat, -hx, z0, hx, z1, y0, h, { n: op(g.n, -hx), s: op(g.s, -hx), w: op(g.w, z0 + t), e: op(g.e, z0 + t) }, { t });
  const lintel = h - doorH > 0.15;
  for (const side of ['n', 's', 'w', 'e'] as const) {
    const alongX = side === 'n' || side === 's';
    const sign = side === 'n' || side === 'w' ? -1 : 1;
    const face = alongX ? (side === 'n' ? z0 : z1) : sign * hx; // outer face coordinate
    const mid = face - sign * (t / 2);
    for (const q of g[side]) {
      if (!q.door) {
        const s = q.sill ?? 0.9;
        if (alongX) k.box('glass', q.w, h - s, t - 0.08, q.c, y0 + s + (h - s) / 2, mid, { shadow: false });
        else k.box('glass', t - 0.08, h - s, q.w, mid, y0 + s + (h - s) / 2, q.c, { shadow: false });
        continue;
      }
      const f = face + sign * 0.011;
      if (lintel) {
        if (alongX) k.box('glow_gold', q.w, 0.1, 0.02, q.c, y0 + doorH + 0.12, f, DECAL);
        else k.box('glow_gold', 0.02, 0.1, q.w, f, y0 + doorH + 0.12, q.c, DECAL);
      } else if (side === 's') {
        for (const e of [-1, 1]) {
          const c = q.c + e * (q.w / 2 + 0.14);
          if (alongX) k.box('glow_gold', 0.1, doorH - 0.3, 0.02, c, y0 + doorH / 2, f, DECAL);
          else k.box('glow_gold', 0.02, doorH - 0.3, 0.1, f, y0 + doorH / 2, c, DECAL);
        }
      }
    }
  }
}

/** Glowing nosing on every fourth tread of a stair that rises towards -Z from (z0, y0). */
function nosings(k: Kit, z0: number, y0: number, width: number, rise: number, run: number) {
  const steps = Math.max(2, Math.round(rise / 0.19)), sh = rise / steps, sd = run / steps;
  for (let i = 1; i < steps; i += 4) k.box('glow_gold', width - 0.6, 0.012, 0.05, 0, y0 + (i + 1) * sh + 0.007, z0 - i * sd - 0.035, DECAL);
}

/** Brass fire bowl with a glowing disc. */
function fireBowl(k: Kit, x: number, y: number, z: number, r = 0.5) {
  k.cyl('brass', r * 0.6, 0.34, x, y + 0.17, z, { rTop: r, seg: 12 });
  k.cyl('glow_gold', r * 0.82, 0.02, x, y + 0.351, z, { seg: 12, solid: false });
}

/** Hall column: marble shaft on a brass base under a softly glowing abacus. */
function pillar(k: Kit, x: number, y: number, z: number, h: number, r = 0.4) {
  k.cyl('marble', r, h - 0.1, x, y + (h - 0.1) / 2, z, { seg: 12 });
  k.box('brass', r * 2.5, 0.1, r * 2.5, x, y + 0.05, z);
  k.box('glow_gold_soft', r * 2.6, 0.1, r * 2.6, x, y + h - 0.05, z);
}

/** Square pavilion pylon with a brass necking band. */
function pylon(k: Kit, x: number, y: number, z: number, h: number) {
  k.box('marble', 0.9, h, 0.9, x, y + h / 2, z);
  k.box('brass', 1.0, 0.12, 1.0, x, y + h - 0.5, z);
}

export const build: Builder = (k) => {
  // ------------------------------------------------------------------ slabs
  k.slab('tiles_dark', -A.x, 0, A.zb, A.x * 2, F0, A.zf - A.zb);
  // first terrace slab, pierced by the inner stair well
  const ax = A.x + OV, azb = A.zb - OV, azf = A.zf + OV;
  k.slab('marble', -ax, C0, azb, WELL.x0 + ax, T1 - C0, azf - azb);
  k.slab('marble', WELL.x1, C0, azb, ax - WELL.x1, T1 - C0, azf - azb);
  k.slab('marble', WELL.x0, C0, azb, WELL.x1 - WELL.x0, T1 - C0, WELL.z0 - azb);
  k.slab('marble', WELL.x0, C0, WELL.z1, WELL.x1 - WELL.x0, T1 - C0, azf - WELL.z1);
  const bx = B.x + OV, bzb = B.zb - OV, bzf = B.zf + OV;
  k.slab('marble', -bx, C1, bzb, bx * 2, T2 - C1, bzf - bzb);

  // ------------------------------------------------------------------ tier 1: stone base
  shell(k, 'concrete', A.x, A.zb, A.zf, F0, H0, A.t, DOOR, {
    s: [{ c: -11, w: 3.2, door: true }, { c: 11, w: 3.2, door: true }, { c: -17.4, w: 2.2 }, { c: 17.4, w: 2.2 }, { c: -23.6, w: 2.2 }, { c: 23.6, w: 2.2 }],
    n: [{ c: 0, w: 3.4, door: true }],
    w: [{ c: -2.5, w: 3, door: true }, { c: 6.7, w: 2.2 }],
    e: [{ c: -2.5, w: 3, door: true }, { c: 6.7, w: 2.2 }],
  });
  for (const s of [-1, 1]) {
    for (const x of [26.6, 20.6, 14.2, 7.8]) pier(k, s * x, A.zf, 0, 1, 0, C0, true);
    for (const x of [26.6, 14.6, 2.6]) pier(k, s * x, A.zb, 0, -1, 0, C0, true);
    for (const z of [-5.1, 0.1]) pier(k, s * A.x, z, s, 0, 0, C0, true);
  }
  // gold fascia on the terrace edge
  for (const s of [-1, 1]) {
    k.box('glow_gold', ax - 5.4, 0.12, 0.02, s * (5.4 + ax) / 2, T1 - 0.15, azf + 0.011, DECAL);
    k.box('glow_gold', 0.02, 0.12, azf - azb, s * (ax + 0.011), T1 - 0.15, (azf + azb) / 2, DECAL);
  }
  k.box('glow_gold', ax * 2, 0.12, 0.02, 0, T1 - 0.15, azb - 0.011, DECAL);
  wallLamp(k, -7.8, 3.0, A.zf + 0.3, 0, 1);
  wallLamp(k, 7.8, 3.0, A.zf + 0.3, 0, 1);
  wallLamp(k, 2.6, 3.0, A.zb - 0.3, 0, -1);

  // ------------------------------------------------------------------ grand stair, flight 1 (ground -> terrace 1)
  const R1 = 5.2, zS1 = azf + R1; // run, foot of the stair
  k.stairs('marble', 0, 0, zS1, 8, T1, R1, Math.PI / 2);
  k.box('concrete', 10.8, C0, OV, 0, C0 / 2, A.zf + OV / 2); // abutment under the terrace lip
  nosings(k, zS1, 0, 8, T1, R1);
  const a1 = Math.atan(T1 / R1), l1 = Math.hypot(T1, R1);
  for (const s of [-1, 1]) {
    const third = R1 / 3;
    [2.4, 3.7, 5.0].forEach((top, i) => {
      const zc = zS1 - third * (i + 0.5);
      k.box('concrete', 1.4, top, third, s * 4.7, top / 2, zc);
      k.box('glow_gold', 0.3, 0.02, third - 0.5, s * 4.7, top + 0.011, zc, DECAL);
    });
    k.box('glow_gold', 0.02, 0.07, l1 - 0.5, s * 3.989, T1 / 2 + 0.85, zS1 - R1 / 2, { rx: a1, ...DECAL });
    fireBowl(k, s * 4.7, 5.0, azf + 0.55, 0.42);
  }
  k.light(0, 6.2, azf + 1, 'accent', 0xffc46a, 1.1, 14);

  // ------------------------------------------------------------------ tier 2: green plaster council hall
  shell(k, 'plaster_green', B.x, B.zb, B.zf, T1, H1, B.t, H1, {
    s: [{ c: -9, w: 3.2, door: true }, { c: 9, w: 3.2, door: true }, { c: -15.8, w: 3.6, sill: 0 }, { c: 15.8, w: 3.6, sill: 0 }],
    n: [{ c: 0, w: 3.4, door: true }, { c: -10.9, w: 3.4, sill: 0 }, { c: 10.9, w: 3.4, sill: 0 }],
    w: [{ c: -3.5, w: 3, door: true }, { c: 0.95, w: 2.4, sill: 0 }],
    e: [{ c: -3.5, w: 3, door: true }, { c: 0.95, w: 2.4, sill: 0 }],
  });
  for (const s of [-1, 1]) {
    for (const x of [19.0, 12.6, 5.9]) pier(k, s * x, B.zf, 0, 1, T1, H1, true);
    for (const x of [19.0, 2.6]) pier(k, s * x, B.zb, 0, -1, T1, H1, true);
    for (const z of [-6.0, -1.0]) pier(k, s * B.x, z, s, 0, T1, H1, true);
  }
  for (const s of [-1, 1]) {
    k.box('glow_gold', bx - 3.7, 0.12, 0.02, s * (3.7 + bx) / 2, T2 - 0.15, bzf + 0.011, DECAL);
    k.box('glow_gold', 0.02, 0.12, bzf - bzb, s * (bx + 0.011), T2 - 0.15, (bzf + bzb) / 2, DECAL);
  }
  k.box('glow_gold', bx * 2, 0.12, 0.02, 0, T2 - 0.15, bzb - 0.011, DECAL);

  // ------------------------------------------------------------------ grand stair, flight 2 (terrace 1 -> terrace 2)
  const R2 = 4.5, zS2 = bzf + R2;
  k.stairs('marble', 0, T1, zS2, 5, T2 - T1, R2, Math.PI / 2);
  k.box('plaster_green', 7.4, H1, OV, 0, T1 + H1 / 2, B.zf + OV / 2);
  nosings(k, zS2, T1, 5, T2 - T1, R2);
  const a2 = Math.atan((T2 - T1) / R2), l2 = Math.hypot(T2 - T1, R2);
  for (const s of [-1, 1]) {
    [6.7 - T1, T2 + 1.1 - T1].forEach((hh, i) => {
      const zc = zS2 - (R2 / 2) * (i + 0.5);
      k.box('concrete', 1.2, hh, R2 / 2, s * 3.1, T1 + hh / 2, zc);
      k.box('glow_gold', 0.3, 0.02, R2 / 2 - 0.5, s * 3.1, T1 + hh + 0.011, zc, DECAL);
    });
    k.box('glow_gold', 0.02, 0.07, l2 - 0.5, s * 2.489, (T1 + T2) / 2 + 0.85, zS2 - R2 / 2, { rx: a2, ...DECAL });
  }

  // ------------------------------------------------------------------ planted terraces
  for (const s of [-1, 1]) {
    // terrace 1
    trough(k, s > 0 ? 5.6 : -ax, azf - 1, s > 0 ? ax : -5.6, azf, T1, 3 + s);
    trough(k, s > 0 ? ax - 1 : -ax, azb, s > 0 ? ax : -ax + 1, azf - 1, T1, 11 + s * 2);
    k.box('glow_gold_soft', ax - 6.6, 0.02, 0.1, s * (5.6 + ax - 1) / 2, T1 + 0.011, azf - 1.08, DECAL);
    k.box('glow_gold_soft', 0.1, 0.02, azf - azb - 2, s * (ax - 1.08), T1 + 0.011, (azf + azb) / 2, DECAL);
    // terrace 2
    trough(k, s > 0 ? 2.5 : -bx, bzf - 1, s > 0 ? bx : -2.5, bzf, T2, 23 + s * 3);
    trough(k, s > 0 ? bx - 1 : -bx, bzb, s > 0 ? bx : -bx + 1, bzf - 1, T2, 31 + s * 4);
    k.box('glow_gold_soft', bx - 3.5, 0.02, 0.1, s * (2.5 + bx - 1) / 2, T2 + 0.011, bzf - 1.08, DECAL);
    k.box('glow_gold_soft', 0.1, 0.02, bzf - bzb - 2, s * (bx - 1.08), T2 + 0.011, (bzf + bzb) / 2, DECAL);
  }
  trough(k, -ax + 1, azb, ax - 1, azb + 1, T1, 41);
  trough(k, -bx + 1, bzb, bx - 1, bzb + 1, T2, 47);
  k.box('glow_gold_soft', ax * 2 - 2, 0.02, 0.1, 0, T1 + 0.011, azb + 1.08, DECAL);
  k.box('glow_gold_soft', bx * 2 - 2, 0.02, 0.1, 0, T2 + 0.011, bzb + 1.08, DECAL);

  // ------------------------------------------------------------------ top pavilion (third tier)
  const pz = -3.6, PX = 10.5; // pavilion centre, half width
  for (const x of [-PX + 0.45, -6, -2.3, 2.3, 6, PX - 0.45]) pylon(k, x, T2, pz + 2.55, PC - T2);
  k.box('marble_green', PX * 2, PC - T2, 0.6, 0, (PC + T2) / 2, pz - 2.7);
  k.box('glow_gold_soft', 15, 1.3, 0.02, 0, T2 + 1.75, pz - 2.389, DECAL);
  k.box('marble', PX * 2, PT - PC, 6, 0, (PC + PT) / 2, pz); // frieze / roof mass
  k.box('glow_warm', 15, 0.02, 1.8, 0, PC - 0.011, pz + 0.2, DECAL);
  k.box('marble', PX * 2 + 1, 0.25, 7, 0, PT + 0.125, pz); // cornice
  for (const s of [-1, 1]) {
    k.box('glow_gold', PX * 2 + 1, 0.08, 0.02, 0, PT + 0.125, pz + s * 3.511, DECAL);
    k.box('glow_gold', 0.02, 0.08, 7, s * (PX + 0.511), PT + 0.125, pz, DECAL);
    k.box('glow_gold', 0.02, 0.1, 5.6, s * (PX + 0.011), PC + 0.2, pz, DECAL);
    k.box('glow_gold', 5.4, 0.1, 0.02, s * 7.5, PC + 0.2, pz + 3.011, DECAL);
    k.box('marble', 2.6, 0.45, 0.6, s * 6.4, T2 + 0.225, pz - 2.1); // stone bench
  }
  k.box('brass', 5, 0.25, 5, 0, PT + 0.375, pz);
  k.cyl('glow_gold', 2.9, 0.75, 0, PT + 0.5 + 0.375, pz, { rTop: 0.03, seg: 4, ry: Math.PI / 4 }); // pyramidion beacon
  k.light(0, PT + 1.6, pz, 'accent', 0xffc46a, 1.6, 22);
  k.box('marble_green', 1.3, 0.9, 1.3, 0, T2 + 0.45, pz);
  fireBowl(k, 0, T2 + 0.9, pz, 0.6);
  k.light(0, T2 + 2.2, pz, 'interior', 0xffc46a, 1.1, 11);

  // ------------------------------------------------------------------ ground hall: sanctum (cache)
  const SZ0 = -9.5, SZ1 = -2, sc = (SZ0 + SZ1) / 2;
  k.room('marble_green', -5.5, SZ0, 5.5, SZ1, F0, H0, {
    w: [{ at: sc - SZ0 - 0.5, w: 2.8, h: DOOR, frame: false }],
    e: [{ at: sc - SZ0 - 0.5, w: 2.8, h: DOOR, frame: false }],
    s: [{ at: 5.5, w: 4.4, h: DOOR, frame: false }],
  }, { t: 0.5 });
  k.box('glow_mint', 4.4, 0.1, 0.02, 0, F0 + DOOR + 0.12, SZ1 + 0.011, DECAL);
  for (const s of [-1, 1]) {
    k.box('glow_mint', 0.02, 0.1, 2.8, s * 5.511, F0 + DOOR + 0.12, sc, DECAL);
    k.box('glow_mint', 0.1, DOOR - 0.2, 0.02, s * 2.4, F0 + DOOR / 2, SZ1 + 0.011, DECAL);
    k.box('glow_gold', 0.08, 0.012, 2.8, s * 1.4, F0 + 0.027, sc, DECAL);
    k.box('glow_gold', 2.88, 0.012, 0.08, 0, F0 + 0.027, sc + s * 1.4, DECAL);
    k.box('marble', 0.9, 1.0, 0.9, s * 4.55, F0 + 0.5, SZ0 + 0.95);
    fireBowl(k, s * 4.55, F0 + 1.0, SZ0 + 0.95, 0.38);
  }
  k.box('marble_green', 4.6, 0.02, 4.6, 0, F0 + 0.011, sc, DECAL);
  k.cache(0, F0, sc, 0);
  ceilingLight(k, 0, C0, sc, 2.4, 0, PAL.mint, 1);
  k.box('glow_gold_soft', 6, 1.6, 0.02, 0, F0 + 1.9, SZ0 + 0.511, DECAL); // gold relief behind the cache
  screenWall(k, 0, F0 + 0.8, SZ0 - 0.07, 5, 1.8, Math.PI, 'glow_mint_soft');

  // hypostyle columns
  for (const s of [-1, 1]) for (const x of [8, 14.5, 21]) for (const z of [-12, 6.2]) pillar(k, s * x, F0, z, H0);

  // inner stair to the council hall, with a parapet round the well upstairs
  k.stairs('marble', WELL.x0, F0, (WELL.z0 + WELL.z1) / 2, WELL.z1 - WELL.z0, T1 - F0, WELL.x1 - WELL.x0, 0);
  k.box('marble', WELL.x1 - WELL.x0 + 0.2, 1.1, 0.2, (WELL.x0 + WELL.x1) / 2 - 0.1, T1 + 0.55, WELL.z1 + 0.1);
  k.box('marble', 0.2, 1.1, WELL.z1 - WELL.z0, WELL.x0 - 0.1, T1 + 0.55, (WELL.z0 + WELL.z1) / 2);
  k.box('glow_gold_soft', WELL.x1 - WELL.x0, 0.02, 0.1, (WELL.x0 + WELL.x1) / 2, T1 + 1.111, WELL.z1 + 0.1, DECAL);
  k.box('glow_gold', Math.hypot(WELL.x1 - WELL.x0, T1 - F0) - 1.6, 0.07, 0.02, (WELL.x0 + WELL.x1) / 2 + 0.3, (F0 + T1) / 2 - 0.25, WELL.z1 + 0.011, { rz: Math.atan((T1 - F0) / (WELL.x1 - WELL.x0)), ...DECAL });

  // lobby behind the grand stair
  screenWall(k, 0, F0 + 0.8, A.zf - A.t - 0.07, 6, 2.0, Math.PI, 'glow_gold_soft');
  counter(k, 0, F0, 4.6, 4.6, Math.PI);
  plant(k, -4.4, F0, 8.25, 1.2);
  plant(k, 4.4, F0, 8.25, 1.2);
  // west wing: archive
  for (const x of [-12, -19.5]) {
    shelf(k, x, F0, -7.5, 3.6, 0);
    shelf(k, x, F0, 2.6, 3.6, Math.PI);
  }
  table(k, -15.7, F0, -2.5, 4.2, 1.3, 0, 'wood_dark');
  lockers(k, -26.42, F0, -9.6, 3, Math.PI / 2);
  sofa(k, -20, F0, 8.42, Math.PI);
  // east wing: treasury stores
  counter(k, 20.5, F0, 2.2, 4.4, 0);
  crateStack(k, 22, F0, -7, 'pair', 0.3);
  crateStack(k, 9.2, F0, 3.4, 'pair', 1.3);
  shelf(k, 26.42, F0, 2.6, 3, -Math.PI / 2);
  crateStack(k, -8.5, F0, -11.6, 'pair', 0.2);
  // hall lighting + gold floor inlay
  for (const s of [-1, 1]) {
    ceilingLight(k, s * 11, C0, 2.4, 2.6, 0);
    ceilingLight(k, s * 21, C0, -2.5, 2.6, Math.PI / 2);
    ceilingLight(k, s * 19.5, C0, -11, 2.6, 0);
    k.box('glow_gold_soft', 0.02, 0.08, A.zf - A.zb - 1.2, s * (A.x - A.t - 0.011), C0 - 0.2, (A.zf + A.zb) / 2, DECAL);
    k.box('paint_gold', 0.16, 0.012, 9.4, s * 11, F0 + 0.007, 4.1, DECAL);
  }
  ceilingLight(k, 0, C0, 3.4, 3, 0);
  ceilingLight(k, 0, C0, -11.8, 3, 0);
  k.box('glow_gold_soft', A.x * 2 - 1.2, 0.08, 0.02, 0, C0 - 0.2, A.zb + A.t + 0.011, DECAL);
  k.box('paint_gold', A.x * 2 - 1.4, 0.012, 0.16, 0, F0 + 0.007, -0.7, DECAL);

  // ------------------------------------------------------------------ council hall (tier 2)
  k.box('carpet', 9, 0.02, 4.6, 0, T1 + 0.011, -3.5, DECAL);
  table(k, 0, T1, -3.5, 6, 1.6, 0, 'wood_dark');
  sofa(k, -13.5, T1, -9.52, 0);
  sofa(k, -6.5, T1, -9.52, 0);
  shelf(k, 5.6, T1, -9.72, 3, 0, 'wood_dark');
  desk(k, -16.6, T1, -6.6, Math.PI / 2);
  counter(k, 11, T1, -2.5, 4, Math.PI / 2, 'marble', 'wood_dark');
  sofa(k, 15.5, T1, 2.52, Math.PI);
  plant(k, -18.6, T1, 2.5, 1.1);
  plant(k, 18.6, T1, 2.5, 1.1);
  screenWall(k, 0, T1 + 0.7, B.zf - B.t - 0.07, 4.6, 1.7, Math.PI, 'glow_gold_soft');
  for (const x of [-10, 0, 10]) ceilingLight(k, x, C1, -3.5, 2.6, 0);
  k.box('glow_gold_soft', B.x * 2 - 1.2, 0.08, 0.02, 0, C1 - 0.2, B.zf - B.t - 0.011, DECAL);

  // ------------------------------------------------------------------ loot
  k.lootAt(-15.7, F0 + 0.3, -5.2, 1);
  k.lootAt(-23, F0 + 0.3, 5, 1);
  k.lootAt(2.6, F0 + 0.3, 6.6, 1);
  k.lootAt(18.5, F0 + 0.3, -3.5, 1);
  k.lootAt(3, F0 + 0.3, -12, 1);
  k.lootAt(22.5, F0 + 0.3, 5.4, 1);
  k.lootAt(-3, T1 + 0.3, -6.4, 1);
  k.lootAt(3.4, T2 + 0.3, pz + 0.6, 1);

  return {
    kit: k,
    doors: [[-11, 0, A.zf + 1.5], [11, 0, A.zf + 1.5], [0, 0, A.zb - 1.5], [-A.x - 1.5, 0, -2.5], [A.x + 1.5, 0, -2.5]],
    signs: [{ x: 0, y: (PC + PT) / 2, z: pz + 3.17, yaw: 0, width: 8 }, { x: 0, y: (PC + PT) / 2, z: pz - 3.17, yaw: Math.PI, width: 8 }],
    props: [
      // forecourt
      { name: 'lamp', x: -8.5, z: 18.5, ry: Math.PI }, { name: 'lamp', x: 8.5, z: 18.5, ry: Math.PI },
      { name: 'bench', x: -17, z: 14.5, ry: Math.PI }, { name: 'bench', x: 17, z: 14.5, ry: Math.PI },
      { name: 'palm', x: -33, z: 13 }, { name: 'palm', x: 33, z: 13 },
      { name: 'shrub', x: -24, z: 14 }, { name: 'shrub', x: 24.5, z: 13.6 },
      // hanging gardens
      { name: 'palm', x: -14.8, y: T2, z: -3.4 }, { name: 'palm', x: 14.8, y: T2, z: -3.4 },
      { name: 'palm', x: -23.4, y: T1, z: 5.4 }, { name: 'palm', x: 23.4, y: T1, z: 5.4 },
      // rear service court
      { name: 'lowWall', x: -9, z: -19, ry: 0 }, { name: 'crateTall', x: 12, z: -18.6, ry: 0.3 },
    ],
    hx: 27.8, hz: 15, height: 14,
  };
};
