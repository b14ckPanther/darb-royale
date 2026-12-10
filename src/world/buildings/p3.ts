import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Builder } from '../buildings';
import type { Kit, PartOpts } from '../kit';
import { PAL } from '../materials';
import { ceilingLight, counter, crateStack, desk, lockers, pendant, shelf, table, wallLamp } from '../furnish';

/**
 * Project 3 — "Sawtooth warehouse".
 * A 42 x 30 m steel shed under five sawtooth roof bays: the steep west faces are lit glazing, the east
 * slopes carry rooflights. Roller doors front and back on a through lane, a personnel door on the east side,
 * a raised loading dock with ramp, steps and canopy on the front. Inside: six pallet-rack rows with
 * walk-through bays, an L-shaped catwalk gallery (west + back) reached by two stairs, an office pod under
 * the gallery and the cache in a vault under the back gallery at the end of the main aisle.
 * Local frame: +Z = front, y = 0 lot surface.
 */
const F = 0.16; // shed floor
const PL = 1.36; // top of the concrete plinth
const EAVE = 7.0; // wall top / roof valleys
const PEAK = 10.4; // roof ridges
const MZ = 4.0; // gallery deck top
const DK = 1.1; // loading dock top
const HX = 21, ZB = -18.5, ZF = 11.5;
const D = ZF - ZB, ZC = (ZF + ZB) / 2;
const TW = 8.4, TEETH = 5; // roof bay width / count
const G0 = 0.6, G1 = 1.8; // glazing foot and ridge, measured from the valley line
const GA = Math.atan2(PEAK - EAVE, G1 - G0), GL = Math.hypot(PEAK - EAVE, G1 - G0);
const SA = Math.atan2(PEAK - EAVE, TW - G1), SL = Math.hypot(PEAK - EAVE, TW - G1);
const DECAL: PartOpts = { solid: false };

type Op = { at: number; w: number; y0: number; y1: number; glass?: boolean };

/** Box geometry with a baked transform, for merging many small trims into one part. */
function bx(sx: number, sy: number, sz: number, x: number, y: number, z: number, ry = 0, rz = 0, rx = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(1, 1, 1)));
  return g;
}
const fuse = (list: THREE.BufferGeometry[]) => mergeGeometries(list, false)!;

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

/** Parked forklift with a crate on the forks: body and load are boxes, wheels and frame are merged trims. */
function forklift(k: Kit, x: number, z: number, ry: number) {
  const m = new THREE.Matrix4().makeRotationY(ry).setPosition(x, F, z);
  const P = (lx: number, lz: number): [number, number] => [x + lx * Math.cos(ry) + lz * Math.sin(ry), z - lx * Math.sin(ry) + lz * Math.cos(ry)];
  const put = (mat: string, sx: number, sy: number, sz: number, lx: number, y: number, lz: number, o: PartOpts = {}) => { const [px, pz] = P(lx, lz); k.box(mat, sx, sy, sz, px, F + y, pz, { ry, ...o }); };
  put('paint_gold', 1.15, 0.72, 1.9, 0, 0.66, 0);
  put('metal_dark', 1.15, 0.45, 0.6, 0, 1.245, -0.65);
  put('wood', 1.0, 1.0, 1.0, 0, 0.84, 1.72);
  put('glow_warm', 0.5, 0.1, 0.02, 0, 0.8, 0.961, { solid: false });
  const wheels: THREE.BufferGeometry[] = [];
  for (const sx of [-0.5, 0.5]) for (const sz of [-0.62, 0.62]) {
    const w = new THREE.CylinderGeometry(0.32, 0.32, 0.26, 12);
    w.rotateZ(Math.PI / 2);
    w.translate(sx, 0.32, sz);
    wheels.push(w);
  }
  k.mesh('rubber', fuse(wheels).applyMatrix4(m));
  const fr: THREE.BufferGeometry[] = [];
  for (const sx of [-0.5, 0.5]) for (const sz of [-0.38, 0.72]) fr.push(bx(0.07, 1.1, 0.07, sx, 1.57, sz));
  fr.push(bx(1.15, 0.05, 1.24, 0, 2.14, 0.17));
  for (const sx of [-0.36, 0.36]) { fr.push(bx(0.1, 2.5, 0.1, sx, 1.35, 1.04)); fr.push(bx(0.12, 0.06, 1.15, sx * 0.8, 0.31, 1.66)); }
  for (const y of [0.55, 1.5, 2.55]) fr.push(bx(0.82, 0.1, 0.08, 0, y, 1.04));
  k.mesh('metal_trim', fuse(fr).applyMatrix4(m));
}

export const build: Builder = (k) => {
  const glow = (mat: string, sx: number, sy: number, sz: number, x: number, y: number, z: number, o: PartOpts = {}) => k.box(mat, sx, sy, sz, x, y, z, { ...o, solid: false });
  const steel: THREE.BufferGeometry[] = []; // trusses, purlins, pilasters
  const trim: THREE.BufferGeometry[] = []; // glazing bars, rail posts, rack frames
  const yellow: THREE.BufferGeometry[] = []; // rack beams
  // Light lines that sit 1 cm proud of walls, frames and beams are merged into one part per material.
  const gold: THREE.BufferGeometry[] = [], soft: THREE.BufferGeometry[] = [], warm: THREE.BufferGeometry[] = [];
  const line = (list: THREE.BufferGeometry[], sx: number, sy: number, sz: number, x: number, y: number, z: number, ry = 0, rz = 0) => { list.push(bx(sx, sy, sz, x, y, z, ry, rz)); };

  /** Catwalk guard: kick panel + safety-yellow top rail; posts and mid rail go into the merged trim. */
  const rail = (x1: number, z1: number, x2: number, z2: number, y: number) => {
    const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz), ry = Math.atan2(-dz, dx), mx = (x1 + x2) / 2, mz = (z1 + z2) / 2;
    k.box('metal_dark', len, 0.5, 0.06, mx, y + 0.3, mz, { ry });
    k.box('paint_gold', len, 0.08, 0.1, mx, y + 1.06, mz, { ry });
    trim.push(bx(len, 0.05, 0.05, mx, y + 0.8, mz, ry));
    const n = Math.max(1, Math.round(len / 2.6));
    for (let i = 0; i <= n; i++) trim.push(bx(0.08, 1.02, 0.08, x1 + (dx * i) / n, y + 0.51, z1 + (dz * i) / n, ry));
  };

  // ------------------------------------------------------------------ floor + painted lanes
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
  line(gold, HX * 2, 0.1, 0.02, 0, EAVE - 0.3, ZF + 0.011);
  line(gold, HX * 2, 0.1, 0.02, 0, EAVE - 0.3, ZB - 0.011);
  for (const s of [-1, 1]) line(gold, 0.02, 0.1, D, s * (HX + 0.011), EAVE - 0.3, ZC);
  // base line at the top of the plinth, around the outside
  line(soft, 0.02, 0.05, D, -HX - 0.041, PL + 0.06, ZC);
  line(soft, 0.02, 0.05, 19.6, HX + 0.041, PL + 0.06, -8.5);
  line(soft, 0.02, 0.05, 6.6, HX + 0.041, PL + 0.06, 8);
  line(soft, 29.2, 0.05, 0.02, -6.2, PL + 0.06, ZB - 0.041);
  line(soft, 6.2, 0.05, 0.02, 17.7, PL + 0.06, ZB - 0.041);
  line(soft, 17.6, 0.05, 0.02, 12, PL + 0.06, ZF + 0.041);
  // lit dado line inside, along the open stretches of the front and east walls
  line(soft, 17.4, 0.06, 0.02, 11.8, PL - 0.1, ZF - 0.441);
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
    line(gold, 0.12, 0.02, D, xr, PEAK + 0.161, ZC);
    k.box('metal_dark', i === 0 ? 0.95 : 0.8, 0.5, D + 0.6, x0 + (i === 0 ? 0.275 : 0.3), EAVE - 0.2, ZC); // valley gutter beam
    // rooflights: lit panels on the slope, seen from above and from the floor
    const px = xr + (TW - G1) * 0.45, py = PEAK - (PEAK - EAVE) * 0.45;
    for (const zc of [-13.5, -3.5, 6.5]) for (const s of [1, -1]) glow('glow_gold_soft', 1.5, 0.02, 7.4, px + s * nx * 0.111, py + s * ny * 0.111, zc, { rz: -SA });
    // gable ends with the lit sawtooth outline
    for (const [z, zg] of [[ZB, ZB - 0.011], [ZF - 0.4, ZF + 0.011]]) {
      xyPrism(k, 'corrugated', [[x0 + G0, EAVE], [x0 + TW, EAVE], [xr, PEAK]], z, 0.4);
      line(gold, GL - 0.6, 0.1, 0.02, gx + Math.sin(GA) * 0.3, my - Math.cos(GA) * 0.3 - 0.05, zg, 0, GA);
      line(gold, SL - 1.2, 0.1, 0.02, xr + (TW - G1) / 2 - nx * 0.34, my - ny * 0.34, zg, 0, -SA);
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
    line(gold, 0.1, 4.6, 0.02, s * 2.68, 2.5, ZF + 0.111);
    line(gold, 0.1, 4.6, 0.02, s * 2.68, 2.5, ZF - 0.511);
  }
  k.box('metal_trim', 5.72, 0.36, 0.6, 0, 4.94, ZF - 0.2);
  line(gold, 5, 0.1, 0.02, 0, 4.94, ZF + 0.111);
  line(gold, 5, 0.1, 0.02, 0, 4.94, ZF - 0.511);
  k.box('corrugated_dark', 5, 0.9, 0.14, 0, 4.31, ZF - 0.2);
  k.box('paint_gold', 5, 0.12, 0.2, 0, 3.8, ZF - 0.2);
  // back roller door (5 x 3.5, under the gallery)
  for (const x of [8.82, 14.18]) {
    k.box('metal_trim', 0.36, 4.0, 0.6, x, 2.0, ZB + 0.2);
    line(gold, 0.1, 3.5, 0.02, x, 1.9, ZB - 0.111);
    line(gold, 0.1, 3.5, 0.02, x, 1.9, ZB + 0.511);
  }
  k.box('metal_trim', 5.72, 0.36, 0.6, 11.5, 3.84, ZB + 0.2);
  line(gold, 5, 0.1, 0.02, 11.5, 3.84, ZB - 0.111);
  // east personnel door with a small canopy
  for (const z of [1.7, 4.3]) k.box('brass', 0.56, 2.96, 0.2, HX - 0.2, 1.48, z);
  k.box('brass', 0.56, 0.2, 2.8, HX - 0.2, 2.96, 3);
  k.box('metal_dark', 1.5, 0.14, 3.6, HX + 0.75, 3.3, 3);
  glow('glow_warm', 1.0, 0.02, 2.4, HX + 0.7, 3.219, 3);
  line(gold, 0.02, 0.1, 3.6, HX + 1.511, 3.3, 3);

  // ------------------------------------------------------------------ loading dock (front, west of the roller door)
  k.slab('concrete', -20.5, 0, ZF, 12.5, DK, 4.5);
  glow('paint_gold', 12.5, 0.16, 0.02, -14.25, DK - 0.1, ZF + 4.511);
  line(soft, 12.5, 0.05, 0.02, -14.25, 0.25, ZF + 4.511);
  xyPrism(k, 'concrete', [[-8, 0], [-4.4, 0], [-8, DK]], ZF + 2.1, 2.4); // ramp down towards the door apron
  k.stairs('concrete', -15, 0, ZF + 6.3, 2.4, DK, 1.8, Math.PI / 2);
  k.slab('metal_dark', -20.8, 4.9, ZF, 13.6, 0.2, 5.0); // canopy
  line(gold, 13.6, 0.1, 0.02, -14, 5.0, ZF + 5.011);
  for (const x of [-18.4, -14, -9.6]) line(warm, 3.2, 0.02, 0.3, x, 4.889, ZF + 2.6);
  for (const x of [-20.2, -16, -11.8, -7.8]) trim.push(bx(0.07, 4.76, 0.07, x, 5.8, ZF + 2.325, 0, 0, -1.272)); // canopy tie rods
  for (const [i, x] of [-14.2, -10.5].entries()) { // dock-level shutters
    k.box('corrugated_dark', 2.6, 2.9, 0.1, x, DK + 1.45, ZF + 0.03);
    k.box('metal_trim', 2.9, 0.2, 0.16, x, DK + 3.0, ZF + 0.06);
    if (i) glow('glow_mint', 2.4, 0.08, 0.02, x, DK + 3.0, ZF + 0.151); else line(gold, 2.4, 0.08, 0.02, x, DK + 3.0, ZF + 0.151);
    glow('paint_gold', 2.6, 0.12, 0.02, x, DK + 0.08, ZF + 0.091);
  }
  crateStack(k, -18.6, DK, ZF + 3.2, 'pair');
  crateStack(k, -8.7, DK, ZF + 0.62, 'single');

  // ------------------------------------------------------------------ catwalk gallery (west + back) and stairs
  k.slab('metal_dark', -20.6, MZ - 0.3, -18.1, 5, 0.3, 29.2);
  k.slab('metal_dark', -15.6, MZ - 0.3, -18.1, 36.2, 0.3, 3);
  rail(-15.6, -15.1, -15.6, 1, MZ);
  rail(-15.6, 3, -15.6, ZF - 0.4, MZ);
  rail(-15.6, -15.1, 18.55, -15.1, MZ);
  line(soft, 0.02, 0.12, 16.1, -15.589, MZ - 0.15, -7.05);
  line(soft, 0.02, 0.12, 8.1, -15.589, MZ - 0.15, 7.05);
  line(soft, 34.1, 0.12, 0.02, 1.5, MZ - 0.15, -15.089);
  for (const z of [-15.25, -10, -5, 0.85, 3.15]) k.box('metal_dark', 0.3, MZ - 0.3 - F, 0.3, -15.75, (MZ - 0.3 + F) / 2, z);
  for (const x of [-10, 7.5, 15.5]) k.box('metal_dark', 0.3, MZ - 0.3 - F, 0.3, x, (MZ - 0.3 + F) / 2, -15.25);
  const RISE = MZ - F, RUN = 6.2, sa = Math.atan2(RISE, RUN), sl = Math.hypot(RISE, RUN);
  // stair A: from the staging floor west up to the gallery
  k.stairs('metal_dark', -9.4, F, 2, 2, RISE, RUN, Math.PI);
  for (const z of [1.03, 2.97]) {
    k.box('metal_dark', sl, 0.9, 0.06, -12.5, F + RISE / 2 + 0.5, z, { ry: Math.PI, rz: sa });
    k.box('paint_gold', sl, 0.08, 0.1, -12.5, F + RISE / 2 + 1.0, z, { ry: Math.PI, rz: sa });
  }
  line(gold, sl - 0.6, 0.06, 0.02, -12.5, F + RISE / 2 + 0.5, 3.011, Math.PI, sa);
  line(gold, sl - 0.6, 0.06, 0.02, -12.5, F + RISE / 2 + 0.5, 0.989, Math.PI, sa);
  // stair C: along the east wall down from the back gallery
  k.stairs('metal_dark', 19.55, F, -8.9, 2, RISE, RUN, Math.PI / 2);
  k.box('metal_dark', sl, 0.9, 0.06, 18.58, F + RISE / 2 + 0.5, -12, { ry: Math.PI / 2, rz: sa });
  k.box('paint_gold', sl, 0.08, 0.1, 18.58, F + RISE / 2 + 1.0, -12, { ry: Math.PI / 2, rz: sa });
  line(gold, sl - 0.6, 0.06, 0.02, 18.539, F + RISE / 2 + 0.5, -12, Math.PI / 2, sa);

  // ------------------------------------------------------------------ vault under the back gallery (cache)
  const VH = MZ - 0.3 - F;
  k.wall('metal_green', -4.1, -15.2, 4.1, -15.2, F, VH, { t: 0.25, openings: [
    { at: 1.35, w: 1.5, sill: 1.0, h: 1.5, glass: true, frame: false }, { at: 4.1, w: 2.4, h: 2.6, frame: false }, { at: 6.85, w: 1.5, sill: 1.0, h: 1.5, glass: true, frame: false },
  ] });
  for (const s of [-1, 1]) {
    k.box('metal_green', 0.25, VH, 2.78, s * 4.1, F + VH / 2, -16.69);
    k.box('brass', 0.16, 2.7, 0.36, s * 1.28, F + 1.35, -15.2);
    line(gold, 0.08, 2.5, 0.02, s * 1.28, F + 1.3, -15.009);
    glow('glow_mint', 1.5, 0.06, 0.02, s * 2.75, F + 2.62, -15.064);
  }
  k.box('brass', 2.72, 0.16, 0.36, 0, F + 2.68, -15.2);
  line(gold, 2.4, 0.08, 0.02, 0, F + 2.68, -15.009);
  k.cache(0, F, -17.3, 0);
  shelf(k, -2.8, F, -17.76, 2, 0);
  shelf(k, 2.8, F, -17.76, 2, 0);
  ceilingLight(k, 0, MZ - 0.3, -16.4, 2, 0, PAL.mint, 0.9);

  // ------------------------------------------------------------------ office pod under the west gallery
  k.wall('concrete_green', -20.55, 5.1, -15.48, 5.1, F, VH, { t: 0.25, openings: [{ at: 2.5, w: 2.6, sill: 1.0, h: 1.6, glass: true, frame: false }] });
  k.wall('concrete_green', -15.6, 5.225, -15.6, ZF - 0.44, F, VH, { t: 0.25, openings: [{ at: 1.3, w: 1.7, sill: 1.0, h: 1.6, glass: true, frame: false }, { at: 4.1, w: 2.2, h: 2.5, frame: false }] });
  line(gold, 0.02, 0.08, 2.2, -15.464, F + 2.6, 9.325);
  glow('glow_mint_soft', 0.02, 0.5, 5.6, -15.464, F + 3.2, 8.2);
  desk(k, -18.2, F, 5.64, Math.PI);
  table(k, -19.3, F, 10.52, 2.4, 1.0, 0, 'wood_dark');
  lockers(k, -20.28, F, 8.2, 3, Math.PI / 2);
  ceilingLight(k, -18, MZ - 0.3, 8.2, 2, Math.PI / 2, PAL.mint, 0.9);

  // ------------------------------------------------------------------ pallet racks (rows along Z, walk-through bay each)
  const LOADS = ['wood', 'container_b', 'metal_green', 'container_c', 'wood_dark', 'container_a'];
  const RZ0 = -13, RLEN = 11, BAY = (RLEN - 0.1) / 4;
  [-12.6, -8.4, -4.2, 4.2, 8.4, 12.6].forEach((x, r) => {
    const zc = RZ0 + RLEN / 2, gap = 1 + (r % 2);
    for (const y of [2.3, 4.0]) {
      k.box('metal_dark', 1.2, 0.1, RLEN, x, y - 0.05, zc);
      for (const s of [-1, 1]) yellow.push(bx(0.06, 0.18, RLEN, x + s * 0.6, y - 0.07, zc));
    }
    for (let b = 0; b <= 4; b++) for (const s of [-1, 1]) trim.push(bx(0.1, 4.6 - F, 0.1, x + s * 0.55, (4.6 + F) / 2, RZ0 + 0.05 + b * BAY));
    for (let b = 0; b < 4; b++) {
      const z = RZ0 + 0.05 + (b + 0.5) * BAY, m = (i: number) => LOADS[(r * 2 + b + i) % LOADS.length];
      if (b !== gap) k.box(m(0), 1.0, 1.3 + ((r + b) % 3) * 0.3, BAY - 0.2, x, F + (1.3 + ((r + b) % 3) * 0.3) / 2, z);
      if ((r + b) % 4 !== 1) k.box(m(1), 0.96, 0.9 + ((r + b * 2) % 3) * 0.25, BAY - 0.3, x, 2.3 + (0.9 + ((r + b * 2) % 3) * 0.25) / 2, z);
      if ((r + b) % 2 === 0) k.box(m(3), 0.9, 0.8 + (b % 2) * 0.3, BAY - 0.5, x, 4.0 + (0.8 + (b % 2) * 0.3) / 2, z);
    }
    // aisle marker on the front end frame
    const ze = Math.abs(x) === 8.4 ? -1.96 : -1.56;
    k.box('metal_dark', 1.2, 0.7, 0.06, x, 3.2, ze);
    glow(r % 2 ? 'glow_mint_soft' : 'glow_gold_soft', 0.9, 0.4, 0.02, x, 3.2, ze + 0.041);
  });

  // ------------------------------------------------------------------ floor furniture / cover
  crateStack(k, 15.6, F, 7.4, 'pyramid', 0.2);
  crateStack(k, 8.6, F, 3.2, 'pair', Math.PI / 2);
  crateStack(k, -6.6, F, 7.6, 'pair', -0.3);
  crateStack(k, 1.9, F, -9.2, 'single', 0.2);
  crateStack(k, -1.9, F, -4.6, 'single', -0.15);
  crateStack(k, 16.4, F, -5.2, 'pyramid', Math.PI / 2);
  counter(k, 16.6, F, 0.4, 3.4, 0, 'metal_dark', 'metal_green');
  forklift(k, 10.2, 7.4, -1.95);
  k.box('container_a', 2.6, 2.2, 1.2, 12.4, F + 1.1, 10.4); // goods parked under the front windows
  k.box('wood', 1.3, 1.3, 1.2, 14.4, F + 0.65, 10.4);
  k.box('container_c', 1.2, 2.4, 2.6, 19.9, F + 1.2, -4.4);
  // under the west gallery
  lockers(k, -20.28, F, -2.6, 3.6, Math.PI / 2);
  crateStack(k, -19.95, F, -9.4, 'pyramid', Math.PI / 2);
  shelf(k, -20.28, F, -14.6, 3, Math.PI / 2);
  // under the back gallery
  lockers(k, -10.6, F, -17.78, 3.6, 0);
  shelf(k, 6.9, F, -17.76, 2.4, 0);
  crateStack(k, 16.6, F, -17.2, 'pair');
  // on the gallery
  crateStack(k, -20.02, MZ, -9.6, 'pair', Math.PI / 2);
  desk(k, -16.06, MZ, 7.4, -Math.PI / 2);
  shelf(k, -20.3, MZ, 0.4, 2.4, Math.PI / 2);
  crateStack(k, 4.6, MZ, -17.4, 'single');

  // ------------------------------------------------------------------ lighting
  for (const [x, z] of [[-10.8, 5], [0, 5], [10.8, 5], [0, -1.8], [-10.8, -13.2], [10.8, -13.2], [16.5, -1.8]]) pendant(k, x, 6.59, z, 1.3, PAL.gold, 1.1);
  ceilingLight(k, -18.1, MZ - 0.3, -10, 2.4, Math.PI / 2);
  ceilingLight(k, -18.1, MZ - 0.3, -1, 2.4, Math.PI / 2);
  ceilingLight(k, -10, MZ - 0.3, -16.6, 2.4);
  ceilingLight(k, 11.5, MZ - 0.3, -16.6, 2.4);
  ceilingLight(k, -18.1, 6.59, 5, 2.4); // over the gallery, on the tie beams
  ceilingLight(k, -18.1, 6.59, -13.2, 2.4);
  line(soft, 0.02, 0.06, 28.8, -HX + 0.411, MZ + 0.12, -3.5);
  line(soft, 35, 0.06, 0.02, 2, MZ + 0.12, ZB + 0.411);
  wallLamp(k, -3.5, 4.3, ZF, 0, 1);
  wallLamp(k, 3.5, 4.3, ZF, 0, 1);
  wallLamp(k, 16.2, 4.4, ZB, 0, -1);
  wallLamp(k, HX, 4.2, 5.2, 1, 0);

  k.mesh('metal_dark', fuse(steel));
  k.mesh('metal_trim', fuse(trim));
  k.mesh('paint_gold', fuse(yellow));
  k.mesh('glow_gold', fuse(gold));
  k.mesh('glow_gold_soft', fuse(soft));
  k.mesh('glow_warm', fuse(warm));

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
      { name: 'container', x: 15.5, z: 19.2, ry: Math.PI / 2 }, { name: 'containerGrey', x: 15.9, z: 21.8, ry: Math.PI / 2 },
      { name: 'containerGold', x: 15.6, z: 20.4, ry: Math.PI / 2, y: 2.59 },
      { name: 'pallets', x: 7.2, z: 14.2 }, { name: 'spool', x: 19.2, z: 14.6, ry: 0.4 }, { name: 'spool', x: 8.6, z: 22.6, ry: 1.2 },
      { name: 'lamp', x: -7, z: 24.5, ry: Math.PI }, { name: 'lamp', x: 7, z: 26.5, ry: Math.PI },
      { name: 'barrel', x: -3.5, z: 17.4 }, { name: 'barrel', x: -4.3, z: 18.0 },
      { name: 'containerGrey', x: 27, z: -8.5 }, { name: 'tyreStack', x: 24.2, z: 9.4 },
      { name: 'dumpster', x: 3, z: -22.2 }, { name: 'pallets', x: 18.2, z: -21.6, ry: 0.3 },
    ],
    hx: HX, hz: 18.5, height: 10.6,
    outline: [[-HX, ZB], [HX, ZB], [HX, ZF], [-8, ZF], [-8, ZF + 4.5], [-20.5, ZF + 4.5], [-20.5, ZF], [-HX, ZF]],
  };
};
