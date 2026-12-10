import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Builder } from '../buildings';
import type { Kit, Opening, PartOpts } from '../kit';
import { glowMat } from '../materials';
import { counter, desk, lockers, plant, shelf, sofa, table, wallLamp } from '../furnish';
import { accentLight, accentStrip, display, logoPlate, mural, plaque, poster, screen } from '../brand';

/**
 * Project 7 — the training academy. Three stepped tiers of stone, green plaster and marble. A grand axial
 * stair climbs the front between stepped gold-capped cheeks to the first and second terraces; every terrace
 * edge is a planted trough over a lit fascia line. Ground tier: a study hall (rows of desks facing the verdict
 * screen), the ranks board, the weekly-boss corner and a library around the marble examiner's room that
 * holds the cache. Second tier: the lecture hall (also reached by an inner stair). Top: an open pavilion
 * carrying the name frieze, crowned by the brand mark: a gold ring around a pair of braces. Local +Z is the front.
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
type Geo = THREE.BufferGeometry;
/** Small parts merged into one part per material: pier shafts, light lines (bright / soft accent, gold), foliage, stools. */
interface Lists { marble: Geo[]; iv: Geo[]; ivs: Geo[]; gold: Geo[]; leaf: Geo[]; seat: Geo[] }
const fuse = (list: Geo[]) => mergeGeometries(list, false)!;
/** Box geometry with a baked transform. */
function bx(sx: number, sy: number, sz: number, x: number, y: number, z: number, rx = 0, rz = 0): Geo {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  if (rx) g.rotateX(rx);
  if (rz) g.rotateZ(rz);
  g.translate(x, y, z);
  return g;
}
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
function trough(k: Kit, L: Lists, x0: number, z0: number, x1: number, z1: number, y: number, seed: number) {
  const w = x1 - x0, d = z1 - z0, alongX = w >= d, len = alongX ? w : d;
  k.slab('concrete_dark', x0, y, z0, w, TR, d);
  const n = Math.max(1, Math.round(len / 6.5));
  for (let i = 0; i < n; i++) {
    const r = rnd(seed + i * 7.3), r2 = rnd(seed * 3.1 + i * 1.9);
    const t = (i + 0.5 + (r - 0.5) * 0.3) / n;
    const half = Math.min(len / n / 2 - 0.3, 1.5 + r * 1.0), hgt = 0.5 + r2 * 0.34;
    const cx = alongX ? x0 + t * w : (x0 + x1) / 2, cz = alongX ? (z0 + z1) / 2 : z0 + t * d;
    L.leaf.push(lumpGeo(i + Math.round(seed)).clone().scale(alongX ? half : 0.6, hgt, alongX ? 0.6 : half).translate(cx, y + TR + hgt * 0.4, cz));
  }
}

/** Buttress pier standing proud of a tier wall, with a gold light slot down its face. */
function pier(L: Lists, x: number, z: number, nx: number, nz: number, y0: number, h: number) {
  const sx = nz ? 1.0 : 0.3, sz = nz ? 0.3 : 1.0;
  L.marble.push(bx(sx, h, sz, x + nx * 0.15, y0 + h / 2, z + nz * 0.15));
  L.gold.push(bx(nz ? 0.14 : 0.02, h - 1.3, nz ? 0.02 : 0.14, x + nx * 0.311, y0 + h / 2 + 0.05, z + nz * 0.311));
}

interface Gap { c: number; w: number; door?: boolean; sill?: number }
type Sides = Record<'n' | 's' | 'w' | 'e', Gap[]>;
/** Tier shell: four walls with doors (lit heads / jambs) and windows glazed through the full wall depth. */
function shell(k: Kit, L: Lists, mat: string, hx: number, z0: number, z1: number, y0: number, h: number, t: number, doorH: number, g: Sides) {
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
        if (alongX) L.iv.push(bx(q.w, 0.1, 0.02, q.c, y0 + doorH + 0.12, f));
        else L.iv.push(bx(0.02, 0.1, q.w, f, y0 + doorH + 0.12, q.c));
      } else if (side === 's') {
        for (const e of [-1, 1]) {
          const c = q.c + e * (q.w / 2 + 0.14);
          if (alongX) L.iv.push(bx(0.1, doorH - 0.3, 0.02, c, y0 + doorH / 2, f));
          else L.iv.push(bx(0.02, doorH - 0.3, 0.1, f, y0 + doorH / 2, c));
        }
      }
    }
  }
}

/** Glowing nosing on every fourth tread of a stair that rises towards -Z from (z0, y0). */
function nosings(L: Lists, z0: number, y0: number, width: number, rise: number, run: number) {
  const steps = Math.max(2, Math.round(rise / 0.19)), sh = rise / steps, sd = run / steps;
  for (let i = 1; i < steps; i += 4) L.gold.push(bx(width - 0.6, 0.012, 0.05, 0, y0 + (i + 1) * sh + 0.007, z0 - i * sd - 0.035));
}

/** Brass fire bowl with a glowing disc. */
function fireBowl(k: Kit, x: number, y: number, z: number, r = 0.5) {
  k.cyl('brass', r * 0.6, 0.34, x, y + 0.17, z, { rTop: r, seg: 12 });
  k.cyl('glow_gold', r * 0.82, 0.02, x, y + 0.351, z, { seg: 12, solid: false });
}

/** Hall column: marble shaft on a brass base under a softly glowing abacus. */
function pillar(k: Kit, x: number, y: number, z: number, h: number, cap: THREE.Material, r = 0.4) {
  k.cyl('marble', r, h - 0.1, x, y + (h - 0.1) / 2, z, { seg: 12 });
  k.box('brass', r * 2.5, 0.1, r * 2.5, x, y + 0.05, z);
  k.box('glow_gold_soft', r * 2.6, 0.1, r * 2.6, x, y + h - 0.05, z, { material: cap });
}

/** Square pavilion pylon with a brass necking band. */
function pylon(k: Kit, x: number, y: number, z: number, h: number) {
  k.box('marble', 0.9, h, 0.9, x, y + h / 2, z);
  k.box('brass', 1.0, 0.12, 1.0, x, y + h - 0.5, z);
}

/** One brace of the brand mark as [across, up] points (the closing brace is its mirror image). */
const BRACE: [number, number][] = [[-0.3, 0.86], [-0.5, 0.74], [-0.5, 0.16], [-0.72, 0], [-0.5, -0.16], [-0.5, -0.74], [-0.3, -0.86]];
/** Paper-thin strokes along a polyline on the vertical plane z = const (they lie flush on a pane). */
function strokes(pts: [number, number][], x: number, y: number, z: number, w = 0.1): Geo[] {
  const out: Geo[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [u1, v1] = pts[i], [u2, v2] = pts[i + 1];
    out.push(bx(Math.hypot(u2 - u1, v2 - v1) + w * 0.6, w, 0.012, 0, 0, 0, 0, Math.atan2(v2 - v1, u2 - u1)).translate(x + (u1 + u2) / 2, y + (v1 + v2) / 2, z));
  }
  return out;
}

export const build: Builder = (k, _lot, _index, project) => {
  const IV = project.accent, GD = project.accent2;
  const L: Lists = { marble: [], iv: [], ivs: [], gold: [], leaf: [], seat: [] };
  const capMat = glowMat(IV, 0.7);
  /**
   * Linear ceiling fixture in the accent colour. Fixtures are kept off the axis of the big screens, so their
   * reflection does not land on the image for someone standing in front of it.
   */
  const bar = (x: number, ceilY: number, z: number, len: number, ry = 0, color = IV, intensity = 0.9) => {
    k.box('metal_trim', len, 0.07, 0.24, x, ceilY - 0.035, z, { ry });
    accentStrip(k, color, len - 0.1, 0.012, 0.18, x, ceilY - 0.076, z, ry, 0.8);
    k.light(x, ceilY - 0.9, z, 'interior', color, intensity, 11);
  };
  /** Study desk with its stool; the student looks along -Z (ry = 0) or +X (ry = -PI / 2). */
  const study = (x: number, y: number, z: number, ry = 0) => {
    desk(k, x, y, z, ry);
    L.seat.push(bx(0.42, 0.46, 0.42, x + Math.sin(ry) * 0.74, y + 0.23, z + Math.cos(ry) * 0.74));
  };

  // ------------------------------------------------------------------ slabs
  k.slab('tiles_dark', -A.x, 0, A.zb, A.x * 2, F0, A.zf - A.zb);
  // first terrace slab, pierced by the inner stair well
  const ax = A.x + OV, azb = A.zb - OV, azf = A.zf + OV;
  k.slab('marble', -ax, C0, azb, WELL.x0 + ax, T1 - C0, azf - azb);
  k.slab('marble', WELL.x1, C0, azb, ax - WELL.x1, T1 - C0, azf - azb);
  k.slab('marble', WELL.x0, C0, azb, WELL.x1 - WELL.x0, T1 - C0, WELL.z0 - azb);
  k.slab('marble', WELL.x0, C0, WELL.z1, WELL.x1 - WELL.x0, T1 - C0, azf - WELL.z1);
  const bx2 = B.x + OV, bzb = B.zb - OV, bzf = B.zf + OV;
  k.slab('marble', -bx2, C1, bzb, bx2 * 2, T2 - C1, bzf - bzb);

  // ------------------------------------------------------------------ tier 1: stone base
  shell(k, L, 'concrete', A.x, A.zb, A.zf, F0, H0, A.t, DOOR, {
    s: [{ c: -11, w: 3.2, door: true }, { c: 11, w: 3.2, door: true }, { c: -17.4, w: 2.2 }, { c: 17.4, w: 2.2 }, { c: -23.6, w: 2.2 }, { c: 23.6, w: 2.2 }],
    n: [{ c: 0, w: 3.4, door: true }],
    w: [{ c: -2.5, w: 3, door: true }, { c: 6.7, w: 2.2 }],
    e: [{ c: -2.5, w: 3, door: true }, { c: 6.7, w: 2.2 }],
  });
  for (const s of [-1, 1]) {
    for (const x of [26.6, 20.6, 14.2, 7.8]) pier(L, s * x, A.zf, 0, 1, 0, C0);
    for (const x of [26.6, 14.6, 2.6]) pier(L, s * x, A.zb, 0, -1, 0, C0);
    for (const z of [-5.1, 0.1]) pier(L, s * A.x, z, s, 0, 0, C0);
  }
  // lit fascia on the terrace edge
  for (const s of [-1, 1]) {
    L.iv.push(bx(ax - 5.4, 0.12, 0.02, s * (5.4 + ax) / 2, T1 - 0.15, azf + 0.011));
    L.iv.push(bx(0.02, 0.12, azf - azb, s * (ax + 0.011), T1 - 0.15, (azf + azb) / 2));
  }
  L.iv.push(bx(ax * 2, 0.12, 0.02, 0, T1 - 0.15, azb - 0.011));
  wallLamp(k, -7.8, 3.0, A.zf + 0.3, 0, 1);
  wallLamp(k, 7.8, 3.0, A.zf + 0.3, 0, 1);
  wallLamp(k, 2.6, 3.0, A.zb - 0.3, 0, -1);

  // ------------------------------------------------------------------ grand stair, flight 1 (ground -> terrace 1)
  const R1 = 5.2, zS1 = azf + R1; // run, foot of the stair
  k.stairs('marble', 0, 0, zS1, 8, T1, R1, Math.PI / 2);
  k.box('concrete', 10.8, C0, OV, 0, C0 / 2, A.zf + OV / 2); // abutment under the terrace lip
  nosings(L, zS1, 0, 8, T1, R1);
  const a1 = Math.atan(T1 / R1), l1 = Math.hypot(T1, R1);
  for (const s of [-1, 1]) {
    const third = R1 / 3;
    [2.4, 3.7, 5.0].forEach((top, i) => {
      const zc = zS1 - third * (i + 0.5);
      k.box('concrete', 1.4, top, third, s * 4.7, top / 2, zc);
      L.gold.push(bx(0.3, 0.02, third - 0.5, s * 4.7, top + 0.011, zc));
    });
    L.gold.push(bx(0.02, 0.07, l1 - 0.5, s * 3.989, T1 / 2 + 0.85, zS1 - R1 / 2, a1));
    fireBowl(k, s * 4.7, 5.0, azf + 0.55, 0.42);
  }
  k.light(0, 6.2, azf + 1, 'accent', IV, 1.1, 14);

  // ------------------------------------------------------------------ tier 2: green plaster lecture hall
  shell(k, L, 'plaster_green', B.x, B.zb, B.zf, T1, H1, B.t, H1, {
    s: [{ c: -9, w: 3.2, door: true }, { c: 9, w: 3.2, door: true }, { c: -15.8, w: 3.6, sill: 0 }, { c: 15.8, w: 3.6, sill: 0 }],
    n: [{ c: 0, w: 3.4, door: true }, { c: -10.9, w: 3.4, sill: 0 }, { c: 10.9, w: 3.4, sill: 0 }],
    w: [{ c: -3.5, w: 3, door: true }, { c: 0.95, w: 2.4, sill: 0 }],
    e: [{ c: -3.5, w: 3, door: true }, { c: 0.95, w: 2.4, sill: 0 }],
  });
  for (const s of [-1, 1]) {
    for (const x of [19.0, 12.6, 5.9]) pier(L, s * x, B.zf, 0, 1, T1, H1);
    for (const x of [19.0, 2.6]) pier(L, s * x, B.zb, 0, -1, T1, H1);
    for (const z of [-6.0, -1.0]) pier(L, s * B.x, z, s, 0, T1, H1);
  }
  for (const s of [-1, 1]) {
    L.iv.push(bx(bx2 - 3.7, 0.12, 0.02, s * (3.7 + bx2) / 2, T2 - 0.15, bzf + 0.011));
    L.iv.push(bx(0.02, 0.12, bzf - bzb, s * (bx2 + 0.011), T2 - 0.15, (bzf + bzb) / 2));
  }
  L.iv.push(bx(bx2 * 2, 0.12, 0.02, 0, T2 - 0.15, bzb - 0.011));

  // ------------------------------------------------------------------ grand stair, flight 2 (terrace 1 -> terrace 2)
  const R2 = 4.5, zS2 = bzf + R2;
  k.stairs('marble', 0, T1, zS2, 5, T2 - T1, R2, Math.PI / 2);
  k.box('plaster_green', 7.4, H1, OV, 0, T1 + H1 / 2, B.zf + OV / 2);
  nosings(L, zS2, T1, 5, T2 - T1, R2);
  const a2 = Math.atan((T2 - T1) / R2), l2 = Math.hypot(T2 - T1, R2);
  for (const s of [-1, 1]) {
    [6.7 - T1, T2 + 1.1 - T1].forEach((hh, i) => {
      const zc = zS2 - (R2 / 2) * (i + 0.5);
      k.box('concrete', 1.2, hh, R2 / 2, s * 3.1, T1 + hh / 2, zc);
      L.gold.push(bx(0.3, 0.02, R2 / 2 - 0.5, s * 3.1, T1 + hh + 0.011, zc));
    });
    L.gold.push(bx(0.02, 0.07, l2 - 0.5, s * 2.489, (T1 + T2) / 2 + 0.85, zS2 - R2 / 2, a2));
  }

  // ------------------------------------------------------------------ planted terraces
  for (const s of [-1, 1]) {
    // terrace 1
    trough(k, L, s > 0 ? 5.6 : -ax, azf - 1, s > 0 ? ax : -5.6, azf, T1, 3 + s);
    trough(k, L, s > 0 ? ax - 1 : -ax, azb, s > 0 ? ax : -ax + 1, azf - 1, T1, 11 + s * 2);
    accentStrip(k, IV, ax - 6.6, 0.02, 0.1, s * (5.6 + ax - 1) / 2, T1 + 0.011, azf - 1.08, 0, 0.9);
    accentStrip(k, IV, 0.1, 0.02, azf - azb - 2, s * (ax - 1.08), T1 + 0.011, (azf + azb) / 2, 0, 0.9);
    // terrace 2
    trough(k, L, s > 0 ? 2.5 : -bx2, bzf - 1, s > 0 ? bx2 : -2.5, bzf, T2, 23 + s * 3);
    trough(k, L, s > 0 ? bx2 - 1 : -bx2, bzb, s > 0 ? bx2 : -bx2 + 1, bzf - 1, T2, 31 + s * 4);
    accentStrip(k, IV, bx2 - 3.5, 0.02, 0.1, s * (2.5 + bx2 - 1) / 2, T2 + 0.011, bzf - 1.08, 0, 0.9);
    accentStrip(k, IV, 0.1, 0.02, bzf - bzb - 2, s * (bx2 - 1.08), T2 + 0.011, (bzf + bzb) / 2, 0, 0.9);
  }
  trough(k, L, -ax + 1, azb, ax - 1, azb + 1, T1, 41);
  trough(k, L, -bx2 + 1, bzb, bx2 - 1, bzb + 1, T2, 47);
  accentStrip(k, IV, ax * 2 - 2, 0.02, 0.1, 0, T1 + 0.011, azb + 1.08, 0, 0.9);
  accentStrip(k, IV, bx2 * 2 - 2, 0.02, 0.1, 0, T2 + 0.011, bzb + 1.08, 0, 0.9);

  // ------------------------------------------------------------------ top pavilion (third tier)
  const pz = -3.6, PX = 10.5; // pavilion centre, half width
  for (const x of [-PX + 0.45, -6, -2.3, 2.3, 6, PX - 0.45]) pylon(k, x, T2, pz + 2.55, PC - T2);
  k.box('marble_green', PX * 2, PC - T2, 0.6, 0, (PC + T2) / 2, pz - 2.7);
  k.box('glow_gold_soft', 15, 1.3, 0.02, 0, T2 + 1.75, pz - 2.389, DECAL);
  k.box('marble', PX * 2, PT - PC, 6, 0, (PC + PT) / 2, pz); // frieze / roof mass
  k.box('glow_warm', 15, 0.02, 1.8, 0, PC - 0.011, pz + 0.2, DECAL);
  k.box('marble', PX * 2 + 1, 0.25, 7, 0, PT + 0.125, pz); // cornice
  for (const s of [-1, 1]) {
    L.iv.push(bx(PX * 2 + 1, 0.08, 0.02, 0, PT + 0.125, pz + s * 3.511));
    L.iv.push(bx(0.02, 0.08, 7, s * (PX + 0.511), PT + 0.125, pz));
    L.iv.push(bx(0.02, 0.1, 5.6, s * (PX + 0.011), PC + 0.2, pz));
    L.iv.push(bx(5.4, 0.1, 0.02, s * 7.5, PC + 0.2, pz + 3.011));
    k.box('marble', 2.6, 0.45, 0.6, s * 6.4, T2 + 0.225, pz - 2.1); // stone bench
  }
  // the mark in the pavilion: a plinth carrying the logo, front and back
  k.box('marble_green', 1.7, 1.7, 0.5, 0, T2 + 0.85, pz);
  logoPlate(k, project, 0, T2 + 0.9, pz + 0.35, 1.3, 0);
  logoPlate(k, project, 0, T2 + 0.9, pz - 0.35, 1.3, Math.PI);
  accentStrip(k, GD, 1.5, 0.012, 0.3, 0, T2 + 1.707, pz, 0, 2.4);
  k.light(0, T2 + 2.2, pz + 1.2, 'interior', GD, 1.1, 11);
  // crown: gold pyramidion beacon and, standing upright on its plinth, the gold ring around a pair of braces
  k.box('brass', 5, 0.25, 5, 0, PT + 0.375, pz);
  k.cyl('glow_gold', 2.9, 0.75, 0, PT + 0.5 + 0.375, pz, { rTop: 0.03, seg: 4, ry: Math.PI / 4 });
  k.light(0, PT + 1.6, pz, 'accent', GD, 1.6, 22);
  const EY = PT + 2.1, ER = 1.6, EC = EY + ER + 0.06; // plinth top, ring radius, ring centre
  k.box('marble_green', 1.6, EY - PT - 0.5, 0.8, 0, (EY + PT + 0.5) / 2, pz);
  logoPlate(k, project, 0, EY - 0.5, pz + 0.5, 0.74, 0);
  logoPlate(k, project, 0, EY - 0.5, pz - 0.5, 0.74, Math.PI);
  k.mesh('glow_gold', new THREE.TorusGeometry(ER, 0.14, 8, 44), 0, EC, pz, { hint: 'trimesh', shadow: false, material: glowMat(GD, 2.4) });
  k.cyl('glass', ER - 0.1, 0.06, 0, EC, pz, { rx: Math.PI / 2, seg: 16, shadow: false });
  const braces = (z: number) => {
    const mirror = BRACE.map(([u, v]) => [-u, v] as [number, number]);
    k.mesh('glow_gold', fuse([...strokes(BRACE, 0, EC, z), ...strokes(mirror, 0, EC, z)]), 0, 0, 0, { solid: false, hint: 'box', shadow: false, material: glowMat(IV, 1.8) });
  };
  braces(pz + 0.037);
  braces(pz - 0.037);
  k.light(0, EC, pz + 2.4, 'accent', GD, 1.4, 16);

  // ------------------------------------------------------------------ ground hall: the examiner's room (cache)
  const SZ0 = -9.5, SZ1 = -2, sc = (SZ0 + SZ1) / 2;
  k.room('marble_green', -5.5, SZ0, 5.5, SZ1, F0, H0, {
    w: [{ at: sc - SZ0 - 0.5, w: 2.8, h: DOOR, frame: false }],
    e: [{ at: sc - SZ0 - 0.5, w: 2.8, h: DOOR, frame: false }],
    s: [{ at: 5.5, w: 4.4, h: DOOR, frame: false }],
  }, { t: 0.5 });
  L.iv.push(bx(4.4, 0.1, 0.02, 0, F0 + DOOR + 0.12, SZ1 + 0.011));
  for (const s of [-1, 1]) {
    L.iv.push(bx(0.02, 0.1, 2.8, s * 5.511, F0 + DOOR + 0.12, sc));
    L.iv.push(bx(0.1, DOOR - 0.2, 0.02, s * 2.4, F0 + DOOR / 2, SZ1 + 0.011));
    k.box('glow_gold', 0.08, 0.012, 2.8, s * 1.4, F0 + 0.027, sc, DECAL);
    k.box('glow_gold', 2.88, 0.012, 0.08, 0, F0 + 0.027, sc + s * 1.4, DECAL);
    k.box('marble', 0.9, 1.0, 0.9, s * 4.55, F0 + 0.5, SZ0 + 0.95);
    accentStrip(k, IV, 0.6, 0.012, 0.6, s * 4.55, F0 + 1.007, SZ0 + 0.95, 0, 1.6);
  }
  k.box('marble_green', 4.6, 0.02, 4.6, 0, F0 + 0.011, sc, DECAL);
  k.cache(0, F0, sc, 0);
  for (const s of [-1, 1]) bar(s * 3.7, C0, sc, 2, Math.PI / 2);
  screen(k, project, 0, 0, F0 + 1.85, SZ0 + 0.62, 3.6, 0, { light: 0 }); // the evidence, behind the examiner's case
  study(3.6, F0, -3.35, Math.PI / 2); // the examiner sits with his back to the wall
  // towards the back door: the mark and a second plaque
  logoPlate(k, project, 0, F0 + 2.0, SZ0 - 0.1, 1.5, Math.PI);
  plaque(k, project, 3.2, F0 + 1.5, SZ0 - 0.06, Math.PI);
  for (const s of [-1, 1]) L.ivs.push(bx(0.06, 2.4, 0.02, s * 1.25, F0 + 1.9, SZ0 - 0.011));

  // hypostyle columns
  for (const s of [-1, 1]) for (const x of [8, 14.5, 21]) for (const z of [-12, 6.2]) pillar(k, s * x, F0, z, H0, capMat);

  // inner stair to the lecture hall, with a parapet round the well upstairs
  k.stairs('marble', WELL.x0, F0, (WELL.z0 + WELL.z1) / 2, WELL.z1 - WELL.z0, T1 - F0, WELL.x1 - WELL.x0, 0);
  k.box('marble', WELL.x1 - WELL.x0 + 0.2, 1.1, 0.2, (WELL.x0 + WELL.x1) / 2 - 0.1, T1 + 0.55, WELL.z1 + 0.1);
  k.box('marble', 0.2, 1.1, WELL.z1 - WELL.z0, WELL.x0 - 0.1, T1 + 0.55, (WELL.z0 + WELL.z1) / 2);
  accentStrip(k, IV, WELL.x1 - WELL.x0, 0.02, 0.1, (WELL.x0 + WELL.x1) / 2, T1 + 1.111, WELL.z1 + 0.1, 0, 0.9);
  L.gold.push(bx(Math.hypot(WELL.x1 - WELL.x0, T1 - F0) - 1.6, 0.07, 0.02, 0, 0, 0, 0, Math.atan((T1 - F0) / (WELL.x1 - WELL.x0))).translate((WELL.x0 + WELL.x1) / 2 + 0.3, (F0 + T1) / 2 - 0.25, WELL.z1 + 0.011));

  // lobby behind the grand stair: the wordmark, reception, the plaque beside either front door
  display(k, project.images.art!, 0, F0 + 1.85, A.zf - A.t - 0.12, 4.4, Math.PI);
  counter(k, 0, F0, 4.6, 4.6, Math.PI);
  plant(k, -4.4, F0, 8.25, 1.2);
  plant(k, 4.4, F0, 8.25, 1.2);
  for (const s of [-1, 1]) plaque(k, project, s * 7.6, F0 + 1.5, A.zf - A.t - 0.06, Math.PI);

  // west wing: the study hall — rows of desks facing the verdict screen on the back wall
  screen(k, project, 0, -17.75, F0 + 1.78, A.zb + A.t + 0.12, 4.8, 0, { light: 0, intensity: 1.15 });
  for (const z of [-9.6, -6.6, -3.6]) for (const x of [-21.35, -17.75, -14.15]) study(x, F0, z);
  k.box('carpet', 11.4, 0.02, 9.6, -17.75, F0 + 0.011, -6.4, DECAL);
  L.ivs.push(bx(5.6, 0.06, 0.02, -17.75, F0 + 0.2, A.zb + A.t + 0.011));
  lockers(k, -26.42, F0, -9.6, 3, Math.PI / 2);
  // west wing, front: the ranks board over a five-step ladder, and a reading corner
  screen(k, project, 3, -A.x + A.t + 0.12, F0 + 2.2, 2.6, 3.4, Math.PI / 2, { light: 0 });
  for (let i = 0; i < 5; i++) {
    const h = 0.2 * (i + 1), z = 1.24 + i * 0.68;
    k.box('marble', 0.5, h, 0.64, -A.x + A.t + 0.25, F0 + h / 2, z);
    accentStrip(k, i === 4 ? GD : IV, 0.4, 0.012, 0.54, -A.x + A.t + 0.25, F0 + h + 0.007, z, 0, i === 4 ? 3 : 1.4);
  }
  sofa(k, -20, F0, 8.42, Math.PI);
  table(k, -20, F0, 5.6, 3, 1.1, 0, 'wood_dark');
  shelf(k, -15.5, F0, 2.4, 3.6, Math.PI);

  // east wing, back: the weekly boss — one desk on a dais in front of the boss problem, a tick for every day of the week
  const BX = 21.9, BZ = -8.8;
  screen(k, project, 1, A.x - A.t - 0.12, F0 + 1.98, BZ, 4.0, -Math.PI / 2, { light: 0 });
  k.mesh('glow_gold', fuse([0, 1, 2, 3, 4, 5, 6].map((i) => bx(0.012, 0.1, 0.44, A.x - A.t - 0.007, F0 + 0.5, BZ - 1.77 + i * 0.59))), 0, 0, 0, { solid: false, hint: 'box', shadow: false, material: glowMat(GD, 3) });
  k.box('marble_green', 5.0, 0.2, 4.6, BX, F0 + 0.1, BZ);
  for (const s of [-1, 1]) {
    accentStrip(k, GD, 4.8, 0.06, 0.012, BX, F0 + 0.1, BZ + s * 2.307, 0, 2.6);
    k.box('marble_green', 0.5, H0, 0.5, A.x - A.t - 0.25, F0 + H0 / 2, BZ + s * 2.6);
    L.gold.push(bx(0.02, H0 - 0.8, 0.12, A.x - A.t - 0.511, F0 + H0 / 2, BZ + s * 2.6));
  }
  accentStrip(k, GD, 0.012, 0.06, 4.4, BX - 2.507, F0 + 0.1, BZ, 0, 2.6);
  study(BX, F0 + 0.2, BZ, -Math.PI / 2);
  // east wing, front: the library
  shelf(k, 26.42, F0, 2.6, 3, -Math.PI / 2);
  shelf(k, 20.5, F0, 8.62, 3, Math.PI);
  shelf(k, 15.5, F0, 0.9, 3.6, 0);
  table(k, 19.5, F0, 3.4, 4.2, 1.3, 0, 'wood_dark');
  plant(k, 8.2, F0, 2.2, 1.1);
  // hall lighting + gold floor inlay
  for (const s of [-1, 1]) {
    bar(s * 11, C0, 2.4, 2.6, 0);
    bar(s * 5.6, C0, 5.6, 2.2, Math.PI / 2);
    L.ivs.push(bx(0.02, 0.08, A.zf - A.zb - 1.2, s * (A.x - A.t - 0.011), C0 - 0.2, (A.zf + A.zb) / 2));
    k.box('paint_gold', 0.16, 0.012, 9.4, s * 11, F0 + 0.007, 4.1, DECAL);
  }
  bar(0, C0, -11.8, 3, 0);
  for (const x of [-24, -11.5]) bar(x, C0, -8, 2.6, Math.PI / 2); // either side of the study rows
  bar(-24.5, C0, -2.5, 2.6, Math.PI / 2);
  bar(21, C0, -2.5, 2.6, Math.PI / 2);
  bar(24, C0, -13.2, 2.6, 0, GD); // gold over the boss corner
  L.ivs.push(bx(A.x * 2 - 1.2, 0.08, 0.02, 0, C0 - 0.2, A.zb + A.t + 0.011));
  k.box('paint_gold', A.x * 2 - 1.4, 0.012, 0.16, 0, F0 + 0.007, -0.7, DECAL);

  // ------------------------------------------------------------------ lecture hall (tier 2)
  screen(k, project, 2, 0, T1 + 1.62, B.zf - B.t - 0.12, 4.4, Math.PI, { light: 0 });
  for (const s of [-1, 1]) poster(k, project, s * 5.0, T1 + 1.6, B.zf - B.t - 0.06, Math.PI, 1.3);
  k.box('carpet', 15.2, 0.02, 8.6, 0, T1 + 0.011, -3.6, DECAL);
  for (const z of [-1.4, -3.8, -6.2]) for (const s of [-1, 1]) { // benches with a writing ledge, facing the screen
    k.box('wood_dark', 5.6, 0.45, 0.5, s * 4.0, T1 + 0.225, z);
    k.box('wood_dark', 5.6, 0.76, 0.08, s * 4.0, T1 + 0.38, z + 0.9);
    k.box('wood', 5.7, 0.05, 0.42, s * 4.0, T1 + 0.785, z + 0.75);
    L.ivs.push(bx(5.2, 0.05, 0.02, s * 4.0, T1 + 0.55, z + 0.951));
  }
  k.box('wood_dark', 0.8, 1.1, 0.5, -3.6, T1 + 0.55, 1.3); // lectern
  accentStrip(k, IV, 0.6, 0.6, 0.012, -3.6, T1 + 0.6, 1.043, 0, 0.9);
  sofa(k, -13.5, T1, -9.52, 0);
  sofa(k, -6.5, T1, -9.52, 0);
  shelf(k, 5.6, T1, -9.72, 3, 0, 'wood_dark');
  shelf(k, -18.82, T1, -7.8, 3, Math.PI / 2, 'wood_dark');
  desk(k, -16.6, T1, -6.6, Math.PI / 2);
  counter(k, 11, T1, -2.5, 4, Math.PI / 2, 'marble', 'wood_dark');
  sofa(k, 15.5, T1, 2.52, Math.PI);
  plant(k, -18.6, T1, 2.5, 1.1);
  plant(k, 18.6, T1, 2.5, 1.1);
  for (const x of [-15, -7, 7, 15]) bar(x, C1, -3.5, 2.6, 0);
  L.ivs.push(bx(B.x * 2 - 1.2, 0.08, 0.02, 0, C1 - 0.2, B.zf - B.t - 0.011));

  // ------------------------------------------------------------------ outside, on the base tier
  for (const s of [-1, 1]) {
    poster(k, project, s * 6.35, 1.95, A.zf + 0.06, 0, 1.4);
    mural(k, project.images.billboard, s * A.x, 1.95, 3.1, 4.4, s * Math.PI / 2, 2, 0.8);
  }
  mural(k, project.images.art!, -8.6, 1.9, A.zb, 4.6, Math.PI, 1.6, 0.8);
  mural(k, project.images.billboard, 8.6, 1.9, A.zb, 4.6, Math.PI, 2, 0.8);
  accentLight(k, IV, 0, 2.6, A.zf + 7, 0.7, 12);

  k.mesh('marble', fuse(L.marble));
  k.mesh('grass', fuse(L.leaf), 0, 0, 0, { surface: 'grass', material: leafMat() });
  k.mesh('rubber', fuse(L.seat));
  k.mesh('glow_gold', fuse(L.iv), 0, 0, 0, { material: glowMat(IV, 1.5) });
  k.mesh('glow_gold_soft', fuse(L.ivs), 0, 0, 0, { material: glowMat(IV, 0.8) });
  k.mesh('glow_gold', fuse(L.gold), 0, 0, 0, { material: glowMat(GD, 3) });

  // ------------------------------------------------------------------ loot
  k.lootAt(-15.7, F0 + 0.3, -5.2, 1);
  k.lootAt(-23, F0 + 0.3, 5, 1);
  k.lootAt(2.6, F0 + 0.3, 6.6, 1);
  k.lootAt(18.5, F0 + 0.3, -3.5, 1);
  k.lootAt(3, F0 + 0.3, -12, 1);
  k.lootAt(22.5, F0 + 0.3, 5.4, 1);
  k.lootAt(0, T1 + 0.3, -6.4, 1);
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
      // rear court
      { name: 'lowWall', x: -9, z: -19, ry: 0 }, { name: 'bench', x: 12, z: -18.6, ry: 0 },
    ],
    hx: 27.8, hz: 15, height: 18.3,
  };
};
