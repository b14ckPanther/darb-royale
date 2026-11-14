import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Builder } from '../buildings';
import type { Kit, PartOpts } from '../kit';
import { glowMat } from '../materials';
import { counter, desk, lockers, plant, shelf, sofa, table, wallLamp } from '../furnish';
import { accentLight, accentStrip, logoPlate, mirrorMat, mural, plaque, poster, screen } from '../brand';

/**
 * Project 4 — training gym with the posture-tracking mirror wall.
 * A 42 x 30 m steel shed under five sawtooth roof bays: the steep west faces are lit glazing, the east
 * slopes carry rooflights. Roller doors front and back on a through lane, a side door on the east,
 * a raised terrace with ramp, steps and canopy on the front. Inside: a 16 m mirror wall under the west
 * gallery edge (the golden-outline screen in its middle, ideal-posture outlines on the mirrors, tracking
 * cameras on stalks in front), treadmills facing it, a free-weights floor on the east side, a stretching
 * class in front of the trainer's pod, changing rooms behind the mirrors, an L-shaped gallery reached by
 * two stairs and the cache in the glazed calibration room at the end of the main lane.
 * Local frame: +Z = front, y = 0 lot surface.
 */
const F = 0.16; // shed floor
const PL = 1.36; // top of the concrete plinth
const EAVE = 7.0; // wall top / roof valleys
const PEAK = 10.4; // roof ridges
const MZ = 4.0; // gallery deck top
const DK = 1.1; // front terrace top
const HX = 21, ZB = -18.5, ZF = 11.5;
const D = ZF - ZB, ZC = (ZF + ZB) / 2;
const TW = 8.4, TEETH = 5; // roof bay width / count
const G0 = 0.6, G1 = 1.8; // glazing foot and ridge, measured from the valley line
const GA = Math.atan2(PEAK - EAVE, G1 - G0), GL = Math.hypot(PEAK - EAVE, G1 - G0);
const SA = Math.atan2(PEAK - EAVE, TW - G1), SL = Math.hypot(PEAK - EAVE, TW - G1);
const DECAL: PartOpts = { solid: false };
const MX = -15.6; // mirror wall face (the west gallery edge)
const MZC = -7.2; // middle of the mirror wall along Z

type Op = { at: number; w: number; y0: number; y1: number; glass?: boolean };
type Geo = THREE.BufferGeometry;
/** Small parts merged per material: one part (and one collider mesh) per list. */
interface Lists { trim: Geo[]; chrome: Geo[]; iron: Geo[] }

/** Box geometry with a baked transform, for merging many small trims into one part. */
function bx(sx: number, sy: number, sz: number, x: number, y: number, z: number, ry = 0, rz = 0, rx = 0): Geo {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(1, 1, 1)));
  return g;
}
/** Cylinder lying along X (bars, weight plates). */
function rod(r: number, len: number, x: number, y: number, z: number, seg = 10): Geo {
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  g.rotateZ(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}
const fuse = (list: Geo[]) => mergeGeometries(list, false)!;

const tints = new Map<number, THREE.MeshStandardMaterial>();
/** Matte, unlit paint in a brand colour (mats, exercise balls). */
function tint(color: number): THREE.MeshStandardMaterial {
  let m = tints.get(color);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: 0.75 });
    m.name = `tint_${color.toString(16)}`;
    tints.set(color, m);
  }
  return m;
}

/** Convex XY profile extruded along +Z from z0; the collider is its convex hull. */
function xyPrism(k: Kit, mat: string, pts: [number, number][], z0: number, depth: number, opts: PartOpts = {}) {
  const s = new THREE.Shape();
  pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  k.mesh(mat, new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }), 0, 0, z0, { hint: 'hull', ...opts });
}

/** Outer wall in two tiers: concrete plinth, corrugated cladding above. Openings use absolute heights. */
function shell(k: Kit, x1: number, z1: number, x2: number, z2: number, ops: Op[]) {
  const tier = (mat: string, y0: number, y1: number, t: number) => k.wall(mat, x1, z1, x2, z2, y0, y1 - y0, {
    t,
    openings: ops.filter((o) => o.y0 < y1 && o.y1 > y0).map((o) => ({ at: o.at, w: o.w, sill: Math.max(o.y0, y0) - y0, h: Math.min(o.y1, y1) - Math.max(o.y0, y0), glass: o.glass, frame: false as const })),
  });
  tier('concrete_dark', 0, PL, 0.46);
  tier('corrugated', PL, EAVE, 0.4);
}

/** The app's "golden outline": a head-and-shoulders silhouette as [across, up] points in metres. */
const BUST: [number, number][] = [
  [-0.8, 0.5], [-0.6, 1.2], [-0.42, 1.52], [-0.2, 1.68], [-0.13, 1.84], [-0.24, 2.05], [-0.26, 2.34], [-0.14, 2.57],
  [0.14, 2.57], [0.26, 2.34], [0.24, 2.05], [0.13, 1.84], [0.2, 1.68], [0.42, 1.52], [0.6, 1.2], [0.8, 0.5],
];
/** Camera tracking frame: four corner brackets around the outline. */
const BRACKETS: [number, number][][] = [-1, 1].flatMap((su) => [0.42, 2.72].map((v, i) => [[su * 0.84, v + (i ? -0.26 : 0.26)], [su * 0.84, v], [su * 0.58, v]] as [number, number][]));

/** Paper-thin light strokes along a polyline drawn on a wall plane that faces `ry` (they lie flush on it). */
function strokes(pts: [number, number][], x: number, y: number, z: number, ry: number, scale = 1, w = 0.05): Geo[] {
  const out: Geo[] = [];
  const ax = Math.cos(ry), az = -Math.sin(ry);
  for (let i = 0; i < pts.length - 1; i++) {
    const [u1, v1] = pts[i], [u2, v2] = pts[i + 1];
    const um = ((u1 + u2) / 2) * scale, vm = ((v1 + v2) / 2) * scale;
    out.push(bx(Math.hypot(u2 - u1, v2 - v1) * scale + w * 0.6, w, 0.012, x + ax * um, y + vm, z + az * um, ry, Math.atan2(v2 - v1, u2 - u1)));
  }
  return out;
}

/** Barbell along X with two plates per side. */
function barbell(L: Lists, x: number, y: number, z: number, len: number, r: number) {
  L.chrome.push(rod(0.022, len, x, y, z, 8));
  for (const s of [-1, 1]) {
    L.iron.push(rod(r, 0.07, x + s * (len / 2 - 0.2), y, z, 12));
    L.iron.push(rod(r * 0.78, 0.06, x + s * (len / 2 - 0.12), y, z, 12));
  }
}

/** Treadmill facing -X (towards the mirror wall): deck, belt, console with a lit readout. */
function treadmill(k: Kit, L: Lists, x: number, z: number, color: number) {
  k.box('metal_dark', 1.9, 0.24, 0.86, x, F + 0.12, z);
  k.box('rubber', 1.5, 0.02, 0.6, x + 0.12, F + 0.25, z, DECAL);
  k.box('plastic_dark', 0.14, 0.34, 0.76, x - 0.82, F + 1.36, z);
  accentStrip(k, color, 0.012, 0.2, 0.52, x - 0.743, F + 1.36, z, 0, 1.8);
  for (const s of [-1, 1]) {
    L.trim.push(bx(0.06, 1.1, 0.06, x - 0.82, F + 0.75, z + s * 0.4));
    L.trim.push(bx(0.7, 0.05, 0.05, x - 0.5, F + 1.08, z + s * 0.4));
  }
}

/** Power rack with a loaded bar on the hooks; the open side faces +Z. */
function squatRack(k: Kit, L: Lists, x: number, z: number, color: number) {
  for (const sx of [-0.65, 0.65]) {
    for (const sz of [-0.55, 0.55]) L.trim.push(bx(0.09, 2.4, 0.09, x + sx, F + 1.2, z + sz));
    L.trim.push(bx(0.09, 0.09, 1.19, x + sx, F + 2.355, z));
    L.trim.push(bx(0.07, 0.07, 1.1, x + sx, F + 0.75, z));
    L.trim.push(bx(0.07, 0.1, 0.22, x + sx, F + 1.46, z + 0.68));
  }
  L.trim.push(bx(1.39, 0.09, 0.09, x, F + 2.355, z - 0.55));
  k.box('metal_trim', 1.39, 0.16, 0.1, x, F + 2.32, z + 0.55);
  accentStrip(k, color, 1.1, 0.06, 0.012, x, F + 2.32, z + 0.607);
  L.chrome.push(rod(0.02, 1.39, x, F + 2.42, z - 0.2, 8));
  barbell(L, x, F + 1.54, z + 0.7, 2.2, 0.23);
  k.box('wood', 1.2, 0.012, 2.2, x, F + 0.027, z + 0.5, DECAL);
}

/** Flat weight bench with bar stands; the head end is towards -Z. */
function weightBench(k: Kit, L: Lists, x: number, z: number) {
  k.box('rubber', 0.36, 0.1, 1.25, x, F + 0.47, z + 0.1);
  L.trim.push(bx(0.08, 0.08, 1.2, x, F + 0.38, z + 0.1));
  for (const dz of [-0.4, 0.62]) L.trim.push(bx(0.34, 0.36, 0.07, x, F + 0.18, z + dz));
  for (const s of [-1, 1]) {
    L.trim.push(bx(0.07, 1.16, 0.07, x + s * 0.55, F + 0.58, z - 0.62));
    L.trim.push(bx(0.07, 0.06, 0.5, x + s * 0.55, F + 0.03, z - 0.62));
  }
  barbell(L, x, F + 1.185, z - 0.62, 2.0, 0.2);
}

/** Two-tier dumbbell rack along Z, standing against a wall on its +X side. */
function dumbbellRack(k: Kit, L: Lists, x: number, z: number, len: number, color: number) {
  const tiers: [number, number][] = [[0.5, -0.1], [0.98, 0.08]];
  for (const [y, dx] of tiers) k.box('metal_dark', 0.44, 0.06, len, x + dx, F + y, z);
  for (const s of [-1, 0, 1]) L.trim.push(bx(0.62, 1.12, 0.08, x, F + 0.56, z + s * (len / 2 - 0.04)));
  accentStrip(k, color, 0.012, 0.04, len - 0.3, x - 0.327, F + 0.5, z, 0, 2);
  const n = Math.floor(len / 0.52);
  tiers.forEach(([y, dx], t) => {
    for (let i = 0; i < n; i++) {
      const zz = z - len / 2 + 0.34 + (i * (len - 0.68)) / (n - 1);
      const r = (t ? 0.06 : 0.1) + i * 0.006;
      for (const s of [-1, 1]) L.iron.push(rod(r, 0.11, x + dx + s * 0.13, F + y + 0.03 + r, zz, 8));
      L.chrome.push(rod(0.016, 0.16, x + dx, F + y + 0.03 + r, zz, 6));
    }
  });
}

/** Tracking camera on a stalk; the lens looks along `ry`. */
function camPod(k: Kit, L: Lists, x: number, z: number, ry: number, color: number) {
  L.trim.push(bx(0.3, 0.04, 0.3, x, F + 0.02, z));
  L.trim.push(bx(0.05, 1.5, 0.05, x, F + 0.79, z));
  k.box('plastic_dark', 0.18, 0.15, 0.26, x, F + 1.6, z, { ry });
  accentStrip(k, color, 0.09, 0.08, 0.012, x + Math.sin(ry) * 0.137, F + 1.6, z + Math.cos(ry) * 0.137, ry, 3);
}

export const build: Builder = (k, _lot, _index, project) => {
  const A = project.accent, G = project.accent2;
  const glow = (mat: string, sx: number, sy: number, sz: number, x: number, y: number, z: number, o: PartOpts = {}) => k.box(mat, sx, sy, sz, x, y, z, { ...o, solid: false });
  const steel: Geo[] = []; // trusses, purlins, pilasters
  const L: Lists = { trim: [], chrome: [], iron: [] }; // glazing bars, rail posts, mirror frames, gym steel
  const trim = L.trim;
  // Light lines that sit 1 cm proud of walls, frames and beams are merged into one part per colour.
  const edge: Geo[] = [], soft: Geo[] = [], gold: Geo[] = [], warm: Geo[] = [];
  const line = (list: Geo[], sx: number, sy: number, sz: number, x: number, y: number, z: number, ry = 0, rz = 0) => { list.push(bx(sx, sy, sz, x, y, z, ry, rz)); };
  /** Flush light drawing (no collider): every stroke in the list lies on the same wall or floor plane. */
  const drawing = (list: Geo[], color: number, intensity = 2.6) => k.mesh('glow_gold', fuse(list), 0, 0, 0, { solid: false, hint: 'box', shadow: false, material: glowMat(color, intensity) });
  /** Flush floor finish in one material (no collider). */
  const floorDecal = (mat: string, list: Geo[], material?: THREE.Material) => k.mesh(mat, fuse(list), 0, 0, 0, { solid: false, hint: 'box', shadow: false, material });
  /** Linear ceiling fixture in a brand colour. */
  const bar = (x: number, ceilY: number, z: number, len: number, ry = 0, color = A, intensity = 1.1) => {
    k.box('metal_trim', len, 0.07, 0.24, x, ceilY - 0.035, z, { ry });
    accentStrip(k, color, len - 0.1, 0.012, 0.18, x, ceilY - 0.076, z, ry, 2.4);
    k.light(x, ceilY - 0.5, z, 'interior', color, intensity, 11);
  };
  /** Pendant lamp in a brand colour. */
  const pend = (x: number, ceilY: number, z: number, drop: number, color: number, intensity = 1.2) => {
    k.cyl('metal_trim', 0.02, drop, x, ceilY - drop / 2, z, { seg: 6 });
    k.cyl('brass', 0.28, 0.2, x, ceilY - drop - 0.1, z, { rTop: 0.1, seg: 12 });
    k.cyl('glow_gold', 0.2, 0.02, x, ceilY - drop - 0.205, z, { seg: 12, solid: false, shadow: false, material: glowMat(color, 2.6) });
    k.light(x, ceilY - drop - 0.5, z, 'interior', color, intensity, 11);
  };

  /** Gallery guard: kick panel + gold top rail; posts and mid rail go into the merged trim. */
  const rail = (x1: number, z1: number, x2: number, z2: number, y: number) => {
    const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz), ry = Math.atan2(-dz, dx), mx = (x1 + x2) / 2, mz = (z1 + z2) / 2;
    k.box('metal_dark', len, 0.5, 0.06, mx, y + 0.3, mz, { ry });
    k.box('paint_gold', len, 0.08, 0.1, mx, y + 1.06, mz, { ry });
    trim.push(bx(len, 0.05, 0.05, mx, y + 0.8, mz, ry));
    const n = Math.max(1, Math.round(len / 2.6));
    for (let i = 0; i <= n; i++) trim.push(bx(0.08, 1.02, 0.08, x1 + (dx * i) / n, y + 0.51, z1 + (dz * i) / n, ry));
  };

  // ------------------------------------------------------------------ floor + painted lane
  k.slab('concrete', -HX, 0, ZB, HX * 2, F, D);
  for (const s of [-1, 1]) glow('paint_gold', 0.14, 0.012, 23.5, s * 3.3, F + 0.007, -2.2);
  glow('paint_gold', 6.74, 0.012, 0.14, 0, F + 0.007, 9.5);
  glow('paint_gold', 6.74, 0.012, 0.14, 0, F + 0.007, -13.9);

  // ------------------------------------------------------------------ shell
  shell(k, -HX, ZF - 0.2, HX, ZF - 0.2, [
    { at: HX, w: 5, y0: 0, y1: 4.76 },
    { at: HX - 18.4, w: 2.2, y0: 2.0, y1: 3.3, glass: true },
    { at: HX + 8, w: 3.2, y0: 3.0, y1: 5.2, glass: true }, { at: HX + 12.4, w: 3.2, y0: 3.0, y1: 5.2, glass: true }, { at: HX + 16.8, w: 3.2, y0: 3.0, y1: 5.2, glass: true },
  ]);
  shell(k, -HX, ZB + 0.2, HX, ZB + 0.2, [
    { at: HX + 11.5, w: 5, y0: 0, y1: 3.66 },
    { at: HX - 12, w: 3, y0: 5.0, y1: 6.3, glass: true }, { at: HX, w: 3, y0: 5.0, y1: 6.3, glass: true }, { at: HX + 17.3, w: 2.6, y0: 5.0, y1: 6.3, glass: true },
  ]);
  const ZS = ZB + 0.4; // side walls run between the end walls
  shell(k, -HX + 0.2, ZS, -HX + 0.2, ZF - 0.4, [-11.5, -3.5, 2.6].map((z) => ({ at: z - ZS, w: 3, y0: 5.0, y1: 6.3, glass: true })));
  shell(k, HX - 0.2, ZS, HX - 0.2, ZF - 0.4, [
    { at: 3 - ZS, w: 2.4, y0: 0, y1: 2.86 },
    { at: -3.5 - ZS, w: 3, y0: 2.6, y1: 4.6, glass: true }, { at: 8 - ZS, w: 3, y0: 2.6, y1: 4.6, glass: true },
  ]);
  // window heads + eave lines
  for (const x of [8, 12.4, 16.8]) line(soft, 3.2, 0.08, 0.02, x, 5.3, ZF + 0.011);
  line(soft, 2.2, 0.08, 0.02, -18.4, 3.4, ZF + 0.011);
  for (const z of [-3.5, 8]) line(soft, 0.02, 0.08, 3, HX + 0.011, 4.7, z);
  for (const z of [-11.5, -3.5, 2.6]) line(soft, 0.02, 0.08, 3, -HX - 0.011, 6.4, z);
  for (const x of [-12, 0, 17.3]) line(soft, 3, 0.08, 0.02, x, 6.4, ZB - 0.011);
  line(edge, HX * 2, 0.1, 0.02, 0, EAVE - 0.3, ZF + 0.011);
  line(edge, HX * 2, 0.1, 0.02, 0, EAVE - 0.3, ZB - 0.011);
  for (const s of [-1, 1]) line(edge, 0.02, 0.1, D, s * (HX + 0.011), EAVE - 0.3, ZC);
  // base line at the top of the plinth, around the outside
  line(soft, 0.02, 0.05, D, -HX - 0.041, PL + 0.06, ZC);
  line(soft, 0.02, 0.05, 19.6, HX + 0.041, PL + 0.06, -8.5);
  line(soft, 0.02, 0.05, 6.6, HX + 0.041, PL + 0.06, 8);
  line(soft, 29.2, 0.05, 0.02, -6.2, PL + 0.06, ZB - 0.041);
  line(soft, 6.2, 0.05, 0.02, 17.7, PL + 0.06, ZB - 0.041);
  line(soft, 17.6, 0.05, 0.02, 12, PL + 0.06, ZF + 0.041);
  // lit dado line inside, along the open stretches of the front and east walls
  line(soft, 15.3, 0.06, 0.02, 12.85, PL - 0.1, ZF - 0.441);
  line(soft, 12, 0.06, 0.02, -9.2, PL - 0.1, ZF - 0.441);
  line(soft, 0.02, 0.06, 10, HX - 0.441, PL - 0.1, -3.6);
  line(soft, 0.02, 0.06, 6.3, HX - 0.441, PL - 0.1, 7.75);
  // pilasters on the portal lines
  for (const x of [-20.75, -12.6, -4.2, 4.2, 12.6, 20.75]) for (const z of [ZF + 0.05, ZB - 0.05]) {
    const overDoor = z < 0 && x === 12.6; // the back roller door sits on this portal line: stop the pilaster on its header
    steel.push(overDoor ? bx(0.5, EAVE - 4.02, 0.16, x, (EAVE + 4.02) / 2, z) : bx(0.5, EAVE, 0.16, x, EAVE / 2, z));
  }
  for (const z of [-7, 0, 5.4]) for (const s of [-1, 1]) steel.push(bx(0.16, EAVE, 0.5, s * (HX + 0.05), EAVE / 2, z));

  // ------------------------------------------------------------------ sawtooth roof
  const nx = Math.sin(SA), ny = Math.cos(SA);
  for (let i = 0; i < TEETH; i++) {
    const x0 = -HX + i * TW, xr = x0 + G1, gx = x0 + (G0 + G1) / 2, my = (EAVE + PEAK) / 2;
    k.box('glow_gold_soft', GL, 0.12, D - 0.1, gx, my, ZC, { rz: GA });
    for (let j = 0; j <= 10; j++) trim.push(bx(GL, 0.22, 0.1, gx, my, ZB + 0.5 + (j * (D - 1)) / 10, 0, GA));
    trim.push(bx(0.1, 0.22, D - 0.2, gx, my, ZC, 0, GA));
    const len = SL + 0.35;
    k.box('corrugated_dark', len, 0.2, D + 0.6, xr + (Math.cos(SA) * len) / 2, PEAK - (Math.sin(SA) * len) / 2, ZC, { rz: -SA });
    k.box('metal_trim', 0.5, 0.24, D + 0.7, xr, PEAK + 0.03, ZC);
    line(edge, 0.12, 0.02, D, xr, PEAK + 0.161, ZC);
    k.box('metal_dark', i === 0 ? 0.95 : 0.8, 0.5, D + 0.6, x0 + (i === 0 ? 0.275 : 0.3), EAVE - 0.2, ZC); // valley gutter beam
    // rooflights: lit panels on the slope, seen from above and from the floor
    const px = xr + (TW - G1) * 0.45, py = PEAK - (PEAK - EAVE) * 0.45;
    for (const zc of [-13.5, -3.5, 6.5]) for (const s of [1, -1]) glow('glow_gold_soft', 1.5, 0.02, 7.4, px + s * nx * 0.111, py + s * ny * 0.111, zc, { rz: -SA });
    // gable ends with the lit sawtooth outline
    for (const [z, zg] of [[ZB, ZB - 0.011], [ZF - 0.4, ZF + 0.011]]) {
      xyPrism(k, 'corrugated', [[x0 + G0, EAVE], [x0 + TW, EAVE], [xr, PEAK]], z, 0.4);
      line(edge, GL - 0.6, 0.1, 0.02, gx + Math.sin(GA) * 0.3, my - Math.cos(GA) * 0.3 - 0.05, zg, 0, GA);
      line(edge, SL - 1.2, 0.1, 0.02, xr + (TW - G1) / 2 - nx * 0.34, my - ny * 0.34, zg, 0, -SA);
    }
    // truss webs on the three tie lines, purlins under the slope
    for (const z of [-13.2, -1.8, 5]) {
      steel.push(bx(0.12, PEAK - 6.9, 0.12, xr, (PEAK + 6.8) / 2, z));
      steel.push(bx(Math.hypot(3.3, 1.6), 0.12, 0.12, xr + 1.65, 7.65, z, 0, Math.atan2(1.6, 3.3)));
      steel.push(bx(0.12, 1.6, 0.12, xr + 3.3, 7.65, z));
    }
    for (const t of [0.3, 0.72]) steel.push(bx(0.14, 0.16, D - 0.8, xr + (TW - G1) * t - nx * 0.18, PEAK - (PEAK - EAVE) * t - ny * 0.18, ZC, 0, -SA));
  }
  k.box('metal_dark', 0.3, 0.4, D + 0.6, HX + 0.2, EAVE - 0.05, ZC); // east eave fascia
  for (const z of [-13.2, -1.8, 5]) { // tie beams with linear downlights
    steel.push(bx(HX * 2 - 0.8, 0.26, 0.2, 0, 6.72, z));
    for (const x of [-16.5, -5.2, 5.2, 16.5]) line(warm, 4.4, 0.02, 0.12, x, 6.579, z);
  }
  for (const x of [-12.6, -4.2, 4.2, 12.6]) for (const z of [-13.2, -1.8]) k.box('metal_dark', 0.4, 6.55 - F, 0.4, x, (6.55 + F) / 2, z);

  // ------------------------------------------------------------------ doors
  // front roller door (5 x 4.6, shutter rolled part-way down)
  for (const s of [-1, 1]) {
    k.box('metal_trim', 0.36, 5.1, 0.6, s * 2.68, 2.55, ZF - 0.2);
    line(edge, 0.1, 4.6, 0.02, s * 2.68, 2.5, ZF + 0.111);
    line(edge, 0.1, 4.6, 0.02, s * 2.68, 2.5, ZF - 0.511);
  }
  k.box('metal_trim', 5.72, 0.36, 0.6, 0, 4.94, ZF - 0.2);
  line(edge, 5, 0.1, 0.02, 0, 4.94, ZF + 0.111);
  line(edge, 5, 0.1, 0.02, 0, 4.94, ZF - 0.511);
  k.box('corrugated_dark', 5, 0.9, 0.14, 0, 4.31, ZF - 0.2);
  k.box('paint_gold', 5, 0.12, 0.2, 0, 3.8, ZF - 0.2);
  // back roller door (5 x 3.5, under the gallery)
  for (const x of [8.82, 14.18]) {
    k.box('metal_trim', 0.36, 4.0, 0.6, x, 2.0, ZB + 0.2);
    line(edge, 0.1, 3.5, 0.02, x, 1.9, ZB - 0.111);
    line(edge, 0.1, 3.5, 0.02, x, 1.9, ZB + 0.511);
  }
  k.box('metal_trim', 5.72, 0.36, 0.6, 11.5, 3.84, ZB + 0.2);
  line(edge, 5, 0.1, 0.02, 11.5, 3.84, ZB - 0.111);
  // east side door with a small canopy
  for (const z of [1.7, 4.3]) k.box('brass', 0.56, 2.96, 0.2, HX - 0.2, 1.48, z);
  k.box('brass', 0.56, 0.2, 2.8, HX - 0.2, 2.96, 3);
  k.box('metal_dark', 1.5, 0.14, 3.6, HX + 0.75, 3.3, 3);
  glow('glow_warm', 1.0, 0.02, 2.4, HX + 0.7, 3.219, 3);
  line(edge, 0.02, 0.1, 3.6, HX + 1.511, 3.3, 3);

  // ------------------------------------------------------------------ front terrace (west of the roller door)
  k.slab('concrete', -20.5, 0, ZF, 12.5, DK, 4.5);
  glow('paint_gold', 12.5, 0.16, 0.02, -14.25, DK - 0.1, ZF + 4.511);
  line(soft, 12.5, 0.05, 0.02, -14.25, 0.25, ZF + 4.511);
  xyPrism(k, 'concrete', [[-8, 0], [-4.4, 0], [-8, DK]], ZF + 2.1, 2.4); // ramp down towards the door apron
  k.stairs('concrete', -15, 0, ZF + 6.3, 2.4, DK, 1.8, Math.PI / 2);
  k.slab('metal_dark', -20.8, 4.9, ZF, 13.6, 0.2, 5.0); // canopy
  line(edge, 13.6, 0.1, 0.02, -14, 5.0, ZF + 5.011);
  for (const x of [-18.4, -14, -9.6]) line(warm, 3.2, 0.02, 0.3, x, 4.889, ZF + 2.6);
  for (const x of [-20.2, -16, -11.8, -7.8]) trim.push(bx(0.07, 4.76, 0.07, x, 5.8, ZF + 2.325, 0, 0, -1.272)); // canopy tie rods
  // billboard wall under the canopy
  k.box('metal_trim', 6.1, 3.1, 0.2, -12.35, DK + 1.6, ZF + 0.05);
  mural(k, project.images.billboard, -12.35, DK + 1.6, ZF + 0.15, 5.7, 0, 2, 0.8);
  line(edge, 6.1, 0.06, 0.02, -12.35, DK + 3.1, ZF + 0.161);
  line(edge, 6.1, 0.06, 0.02, -12.35, DK + 0.1, ZF + 0.161);
  k.box('wood_dark', 2.4, 0.45, 0.5, -18.2, DK + 0.225, ZF + 0.6); // terrace bench under the pod window

  // ------------------------------------------------------------------ gallery (west + back) and stairs
  k.slab('metal_dark', -20.6, MZ - 0.3, -18.1, 5, 0.3, 29.2);
  k.slab('metal_dark', -15.6, MZ - 0.3, -18.1, 36.2, 0.3, 3);
  rail(-15.6, -15.1, -15.6, 1, MZ);
  rail(-15.6, 3, -15.6, ZF - 0.4, MZ);
  rail(-15.6, -15.1, 18.55, -15.1, MZ);
  line(soft, 0.02, 0.12, 16.1, -15.589, MZ - 0.15, -7.05);
  line(soft, 0.02, 0.12, 8.1, -15.589, MZ - 0.15, 7.05);
  line(soft, 34.1, 0.12, 0.02, 1.5, MZ - 0.15, -15.089);
  for (const z of [-15.25, 0.85, 3.15]) k.box('metal_dark', 0.3, MZ - 0.3 - F, 0.3, -15.75, (MZ - 0.3 + F) / 2, z);
  for (const x of [-10, 7.5, 15.5]) k.box('metal_dark', 0.3, MZ - 0.3 - F, 0.3, x, (MZ - 0.3 + F) / 2, -15.25);
  const RISE = MZ - F, RUN = 6.2, sa = Math.atan2(RISE, RUN), sl = Math.hypot(RISE, RUN);
  // stair A: from the gym floor west up to the gallery
  k.stairs('metal_dark', -9.4, F, 2, 2, RISE, RUN, Math.PI);
  for (const z of [1.03, 2.97]) {
    k.box('metal_dark', sl, 0.9, 0.06, -12.5, F + RISE / 2 + 0.5, z, { ry: Math.PI, rz: sa });
    k.box('paint_gold', sl, 0.08, 0.1, -12.5, F + RISE / 2 + 1.0, z, { ry: Math.PI, rz: sa });
  }
  line(edge, sl - 0.6, 0.06, 0.02, -12.5, F + RISE / 2 + 0.5, 3.011, Math.PI, sa);
  line(edge, sl - 0.6, 0.06, 0.02, -12.5, F + RISE / 2 + 0.5, 0.989, Math.PI, sa);
  // stair C: along the east wall down from the back gallery
  k.stairs('metal_dark', 19.55, F, -8.9, 2, RISE, RUN, Math.PI / 2);
  k.box('metal_dark', sl, 0.9, 0.06, 18.58, F + RISE / 2 + 0.5, -12, { ry: Math.PI / 2, rz: sa });
  k.box('paint_gold', sl, 0.08, 0.1, 18.58, F + RISE / 2 + 1.0, -12, { ry: Math.PI / 2, rz: sa });
  line(edge, sl - 0.6, 0.06, 0.02, 18.539, F + RISE / 2 + 0.5, -12, Math.PI / 2, sa);

  // ------------------------------------------------------------------ the posture mirror wall (under the west gallery edge)
  const VH = MZ - 0.3 - F;
  k.box('metal_dark', 0.25, VH, 15.8, MX - 0.125, F + VH / 2, MZC);
  const M0 = F + 0.3, M1 = 3.5, MH = M1 - M0, PW = 5.35 / 3; // mirror foot / head, panel width
  const wallArt: Geo[] = [], wallTrack: Geo[] = [];
  for (const s of [-1, 1]) {
    const zc = MZC + s * 5.125; // two runs of three panels either side of the big screen
    k.box('chrome', 0.06, MH, 5.35, MX + 0.03, (M0 + M1) / 2, zc, { material: mirrorMat() });
    for (let i = 0; i <= 3; i++) trim.push(bx(0.08, MH + 0.12, 0.06, MX + 0.04, (M0 + M1) / 2, zc - 2.675 + i * PW));
    for (const y of [M0 - 0.03, M1 + 0.03]) trim.push(bx(0.08, 0.06, 5.41, MX + 0.04, y, zc));
    // ideal-posture outlines on the two outer panels, each inside a tracking frame; a camera at every mullion
    for (const i of s < 0 ? [0, 1] : [1, 2]) {
      const pz = zc - 2.675 + (i + 0.5) * PW;
      wallArt.push(...strokes(BUST, MX + 0.07, M0 + 0.12, pz, Math.PI / 2));
      for (const b of BRACKETS) wallTrack.push(...strokes(b, MX + 0.07, M0 + 0.12, pz, Math.PI / 2, 1, 0.04));
    }
    for (const i of [1, 2]) camPod(k, L, MX + 0.85, zc - 2.675 + i * PW, Math.PI / 2, A);
  }
  drawing(wallArt, G, 3);
  drawing(wallTrack, A, 2.2);
  screen(k, project, 0, MX + 0.12, F + 1.84, MZC, 4.6, Math.PI / 2, { light: 0 });
  accentLight(k, project, MX + 0.4, 3.6, MZC, 1.0, 13); // above the screen head, so it does not glare on the image
  accentStrip(k, A, 0.02, 0.06, 15.6, MX + 0.011, 3.63, MZC, 0, 2.4);
  accentStrip(k, A, 0.02, 0.05, 15.6, MX + 0.011, F + 0.14, MZC, 0, 2);
  // sprung floor in front of the mirrors, treadmills facing the big screen, mats under the outlines
  const zones: Geo[] = [bx(6.9, 0.02, 15.5, -12.0, F + 0.01, MZC)];
  const matsG: Geo[] = [], matsA: Geo[] = [], floorLines: Geo[] = [];
  floorLines.push(bx(0.06, 0.012, 15.5, -8.52, F + 0.007, MZC));
  for (const z of [-10.5, -8.3, -6.1, -3.9]) treadmill(k, L, -10.3, z, A);
  for (const [i, z] of [-14.11, -12.33, -2.07, -0.29].entries()) (i % 2 ? matsA : matsG).push(bx(1.7, 0.012, 0.66, -13.7, F + 0.027, z));
  // demo station: the product itself — a desk, a seat and a camera watching your back
  desk(k, -6.6, F, -4.4, Math.PI / 2);
  k.box('rubber', 0.44, 0.46, 0.44, -5.75, F + 0.23, -4.4);
  camPod(k, L, -7.25, -3.3, Math.PI / 2, A);

  // ------------------------------------------------------------------ calibration room under the back gallery (cache)
  k.wall('metal_green', -4.1, -15.2, 4.1, -15.2, F, VH, { t: 0.25, openings: [
    { at: 1.35, w: 1.5, sill: 1.0, h: 1.5, glass: true, frame: false }, { at: 4.1, w: 2.4, h: 2.6, frame: false }, { at: 6.85, w: 1.5, sill: 1.0, h: 1.5, glass: true, frame: false },
  ] });
  for (const s of [-1, 1]) {
    k.box('metal_green', 0.25, VH, 2.78, s * 4.1, F + VH / 2, -16.69);
    k.box('brass', 0.16, 2.7, 0.36, s * 1.28, F + 1.35, -15.2);
    line(gold, 0.08, 2.5, 0.02, s * 1.28, F + 1.3, -15.009);
    accentStrip(k, A, 1.5, 0.06, 0.02, s * 2.75, F + 2.62, -15.064);
    k.box('chrome', 0.06, 2.9, 2.3, s * 3.945, F + 1.75, -16.7, { material: mirrorMat() }); // facing mirrors
    camPod(k, L, s * 2.5, -17.6, 0, A);
  }
  k.box('brass', 2.72, 0.16, 0.36, 0, F + 2.68, -15.2);
  line(gold, 2.4, 0.08, 0.02, 0, F + 2.68, -15.009);
  k.cache(0, F, -17.3, 0);
  drawing(strokes(BUST, 0, 1.2, -18.09, 0, 0.8), G, 3);
  drawing(BRACKETS.flatMap((b) => strokes(b, 0, 1.2, -18.09, 0, 0.8, 0.04)), A, 2.2);
  bar(0, MZ - 0.3, -16.4, 2, 0, A, 1);

  // ------------------------------------------------------------------ trainer's pod under the west gallery
  k.wall('concrete_green', -20.55, 5.1, -15.48, 5.1, F, VH, { t: 0.25, openings: [{ at: 2.5, w: 2.6, sill: 1.0, h: 1.6, glass: true, frame: false }] });
  k.wall('concrete_green', -15.6, 5.225, -15.6, ZF - 0.44, F, VH, { t: 0.25, openings: [{ at: 4.1, w: 2.2, h: 2.5, frame: false }] });
  line(edge, 0.02, 0.08, 2.2, -15.464, F + 2.6, 9.325);
  accentStrip(k, A, 0.02, 0.1, 5.6, -15.464, F + 3.3, 8.2, 0, 1.6);
  screen(k, project, 2, -15.355, F + 1.86, 6.675, 2.4, Math.PI / 2, { light: 0 });
  accentLight(k, project, -15.1, 3.3, 6.675, 0.6, 9);
  screen(k, project, 1, -20.48, F + 2.3, 8.2, 2.6, Math.PI / 2);
  desk(k, -19.2, F, 8.2, -Math.PI / 2);
  k.box('rubber', 0.44, 0.46, 0.44, -20.05, F + 0.23, 8.2);
  table(k, -19.3, F, 10.52, 2.4, 1.0, 0, 'wood_dark');
  plant(k, -16.4, F, 5.9, 0.9);
  bar(-18, MZ - 0.3, 8.2, 2, Math.PI / 2, A, 1);

  // ------------------------------------------------------------------ free-weights floor (east side)
  zones.push(bx(15.0, 0.02, 9.8, 12.4, F + 0.01, -8.0));
  floorLines.push(bx(0.06, 0.012, 9.8, 4.87, F + 0.007, -8.0), bx(15.0, 0.012, 0.06, 12.4, F + 0.007, -3.07));
  for (const x of [7, 11, 15]) {
    squatRack(k, L, x, -11.4, A);
    weightBench(k, L, x, -5.6);
    for (const s of [-1, 1]) line(edge, 0.02, 1.9, 0.05, x + s * 0.706, F + 1.25, -10.85); // light lines up the rack posts
  }
  dumbbellRack(k, L, 20.24, -4.6, 4.8, A);
  k.box('chrome', 0.06, 1.15, 4.8, 20.57, 1.98, -4.6, { material: mirrorMat() }); // mirror band over the dumbbells
  accentStrip(k, G, 0.012, 0.04, 4.8, 20.534, 1.385, -4.6, 0, 2.4);
  for (const [x, z, s] of [[17.6, -1.2, 0.75], [18.5, -1.1, 0.5]]) k.box('wood', 0.75, s, 0.75, x, F + s / 2, z); // plyo boxes
  // bag rig between the lobby and the weights floor: portal frame with two heavy bags
  for (const x of [9.4, 13.6]) k.box('metal_trim', 0.14, 3.0, 0.14, x, F + 1.5, 1.2);
  k.box('metal_trim', 4.5, 0.16, 0.16, 11.5, F + 3.08, 1.2);
  accentStrip(k, A, 4.0, 0.05, 0.012, 11.5, F + 3.08, 1.286);
  accentStrip(k, A, 4.0, 0.05, 0.012, 11.5, F + 3.08, 1.114);
  for (const x of [10.6, 12.4]) {
    L.chrome.push(new THREE.CylinderGeometry(0.015, 0.015, 0.8, 6).translate(x, F + 2.6, 1.2));
    k.cyl('rubber', 0.2, 1.25, x, F + 1.6, 1.2, { seg: 12 });
    k.cyl('glow_gold', 0.204, 0.05, x, F + 1.95, 1.2, { seg: 12, solid: false, shadow: false, material: glowMat(G, 2) });
  }

  // ------------------------------------------------------------------ stretching class in front of the pod screen
  const zoneCarpet: Geo[] = [bx(8.6, 0.02, 4.0, -9.9, F + 0.01, 6.3)];
  for (const [i, x] of [-12.7, -10.1, -7.5].entries()) for (const [j, z] of [5.4, 7.2].entries()) ((i + j) % 2 ? matsA : matsG).push(bx(1.8, 0.012, 0.66, x, F + 0.027, z));
  const balls: Geo[] = [];
  for (const [x, z, r] of [[-5.3, 9.3, 0.36], [-6.2, 9.9, 0.3], [-4.9, 10.2, 0.28]]) balls.push(new THREE.IcosahedronGeometry(r, 2).translate(x, F + r, z));
  k.mesh('rubber', fuse(balls), 0, 0, 0, { material: tint(A) });
  k.box('wood_dark', 2.4, 0.45, 0.5, -9.9, F + 0.225, 10.6);

  // ------------------------------------------------------------------ reception, changing corner, back of house
  counter(k, 7.2, F, 8.2, 3.4, -Math.PI / 2, 'metal_dark', 'metal_green');
  logoPlate(k, project, 6.75, F + 0.58, 8.2, 0.6, -Math.PI / 2);
  plaque(k, project, 4.3, F + 1.55, ZF - 0.46, Math.PI, 1.6);
  lockers(k, 16.2, F, 10.8, 4.8, Math.PI);
  k.box('wood_dark', 2.6, 0.45, 0.5, 16.2, F + 0.225, 8.6);
  plant(k, 19.8, F, 10.3, 1.1);
  // changing rooms behind the mirror wall
  lockers(k, -20.28, F, -2.6, 3.6, Math.PI / 2);
  lockers(k, -20.28, F, -8.6, 3.6, Math.PI / 2);
  for (const z of [-2.6, -8.6]) k.box('wood_dark', 0.5, 0.45, 2.4, -17.9, F + 0.225, z);
  shelf(k, -20.28, F, -14.6, 3, Math.PI / 2);
  // under the back gallery
  lockers(k, -10.6, F, -17.78, 3.6, 0);
  shelf(k, 6.9, F, -17.76, 2.4, 0);
  // gallery lounge
  sofa(k, -19.9, MZ, -9.6, Math.PI / 2);
  plant(k, -19.9, MZ, -12.2, 1);
  desk(k, -16.06, MZ, 7.4, -Math.PI / 2);
  shelf(k, -20.3, MZ, 0.4, 2.4, Math.PI / 2);

  // ------------------------------------------------------------------ lighting
  for (const [x, z] of [[0, 5], [0, -1.8]]) pend(x, 6.59, z, 1.3, G, 1.1);
  for (const [x, z] of [[-10.8, 5], [10.8, 5], [-10.8, -1.8], [-10.8, -13.2], [10.8, -13.2], [16.5, -1.8]]) pend(x, 6.59, z, 1.3, A);
  bar(-18.1, MZ - 0.3, -10, 2.4, Math.PI / 2);
  bar(-18.1, MZ - 0.3, -1, 2.4, Math.PI / 2);
  bar(-10, MZ - 0.3, -16.6, 2.4);
  bar(11.5, MZ - 0.3, -16.6, 2.4, 0, G);
  bar(-18.1, 6.59, 5, 2.4); // over the gallery, on the tie beams
  bar(-18.1, 6.59, -13.2, 2.4);
  line(soft, 0.02, 0.06, 28.8, -HX + 0.411, MZ + 0.12, -3.5);
  line(soft, 35, 0.06, 0.02, 2, MZ + 0.12, ZB + 0.411);
  wallLamp(k, -3.5, 4.3, ZF, 0, 1);
  wallLamp(k, 3.5, 4.3, ZF, 0, 1);
  wallLamp(k, 16.2, 4.4, ZB, 0, -1);
  wallLamp(k, HX, 4.2, 5.2, 1, 0);

  // ------------------------------------------------------------------ outside: poster by the main door, mural on the east side
  poster(k, project, 5.3, 2.7, ZF + 0.06, 0, 1.5);
  mural(k, project.images.art!, HX, 2.68, -12, 3.8, Math.PI / 2, 1.6, 0.8);

  k.mesh('metal_dark', fuse(steel));
  k.mesh('metal_trim', fuse(trim));
  k.mesh('chrome', fuse(L.chrome));
  k.mesh('rubber', fuse(L.iron));
  k.mesh('glow_gold', fuse(edge), 0, 0, 0, { material: glowMat(A, 1.5) });
  k.mesh('glow_gold_soft', fuse(soft), 0, 0, 0, { material: glowMat(A, 0.9) });
  k.mesh('glow_gold', fuse(gold), 0, 0, 0, { material: glowMat(G, 3) });
  k.mesh('glow_warm', fuse(warm));
  floorDecal('tiles_dark', zones);
  floorDecal('carpet', zoneCarpet);
  floorDecal('carpet', matsG, tint(G));
  floorDecal('carpet', matsA, tint(A));
  drawing(floorLines, A, 1.6);

  // ------------------------------------------------------------------ loot
  k.lootAt(-18.2, F + 0.3, 7.6, 1);
  k.lootAt(15.4, F + 0.3, 3.6, 1);
  k.lootAt(0, F + 0.3, -7, 1);
  k.lootAt(-6.3, F + 0.3, -9, 1);
  k.lootAt(11, F + 0.3, -14.2, 1);
  k.lootAt(-18, F + 0.3, -12.4, 1);
  k.lootAt(-18, MZ + 0.3, -3, 1);
  k.lootAt(9, MZ + 0.3, -16.6, 1);

  return {
    kit: k,
    doors: [[0, 0, ZF + 1.4], [11.5, 0, ZB - 1.4], [HX + 1.4, 0, 3]],
    signs: [{ x: 0, y: 6.45, z: ZF + 0.17, yaw: 0, width: 9 }, { x: HX + 0.17, y: 4.9, z: -12, yaw: Math.PI / 2, width: 7 }],
    props: [
      { name: 'planter', x: 7.2, z: 14.2 }, { name: 'bench', x: 12.4, z: 14.4 }, { name: 'planter', x: 17.6, z: 14.2 },
      { name: 'bollard', x: -3.8, z: 17.4 }, { name: 'bollard', x: 3.8, z: 17.4 },
      { name: 'lamp', x: -7, z: 24.5, ry: Math.PI }, { name: 'lamp', x: 7, z: 26.5, ry: Math.PI },
      { name: 'palm', x: 16, z: 20.4 }, { name: 'shrub', x: 18.6, z: 19.4 }, { name: 'bench', x: 12.6, z: 21.2, ry: Math.PI },
      { name: 'palm', x: 26, z: -8.5 }, { name: 'tyreStack', x: 24.2, z: 9.4 },
      { name: 'dumpster', x: 3, z: -22.2 }, { name: 'shrub', x: 18.2, z: -21.6 },
    ],
    hx: HX, hz: 18.5, height: 10.6,
    outline: [[-HX, ZB], [HX, ZB], [HX, ZF], [-8, ZF], [-8, ZF + 4.5], [-20.5, ZF + 4.5], [-20.5, ZF], [-HX, ZF]],
  };
};
