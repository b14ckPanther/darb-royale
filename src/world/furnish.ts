import * as THREE from 'three';
import type { Kit } from './kit';
import { PAL, glowMat } from './materials';

/**
 * Shared interior / exterior furnishing helpers. Every helper adds parts to the building's Kit in the
 * building's local space, so each piece gets its collider from its own geometry like everything else.
 * (x, z) is the piece's centre on the floor, y the floor height, ry its yaw.
 */
const rot = (x: number, z: number, ry: number): [number, number] => [x * Math.cos(ry) + z * Math.sin(ry), -x * Math.sin(ry) + z * Math.cos(ry)];
const at = (cx: number, cz: number, ry: number, lx: number, lz: number): [number, number] => {
  const [dx, dz] = rot(lx, lz, ry);
  return [cx + dx, cz + dz];
};

/** Office desk with a dark screen and a glowing edge. 1.6 x 0.75 m, 0.76 high. */
export function desk(k: Kit, x: number, y: number, z: number, ry = 0) {
  k.box('wood_dark', 1.6, 0.06, 0.75, x, y + 0.73, z, { ry });
  for (const sx of [-0.72, 0.72]) { const [px, pz] = at(x, z, ry, sx, 0); k.box('metal_trim', 0.06, 0.7, 0.66, px, y + 0.35, pz, { ry }); }
  const [mx, mz] = at(x, z, ry, 0, -0.18);
  k.box('screen_off', 0.62, 0.38, 0.04, mx, y + 1.02, mz, { ry });
  const [gx, gz] = at(x, z, ry, 0, -0.157);
  k.box('glow_gold', 0.56, 0.32, 0.006, gx, y + 1.02, gz, { ry, solid: false, material: glowMat(0xe6ece6, 0.85) });
}

/** Long table (meeting / workshop). */
export function table(k: Kit, x: number, y: number, z: number, w = 3, d = 1.1, ry = 0, mat = 'wood') {
  k.box(mat, w, 0.07, d, x, y + 0.74, z, { ry });
  for (const sx of [-w / 2 + 0.2, w / 2 - 0.2]) { const [px, pz] = at(x, z, ry, sx, 0); k.box('metal_trim', 0.1, 0.71, d - 0.3, px, y + 0.355, pz, { ry }); }
}

/** Tall shelving unit, solid cover. w wide, 2.1 high, 0.5 deep. */
export function shelf(k: Kit, x: number, y: number, z: number, w = 2, ry = 0, mat = 'metal_dark') {
  k.box(mat, w, 2.1, 0.5, x, y + 1.05, z, { ry });
  for (const h of [0.5, 1.0, 1.5]) {
    const [px, pz] = at(x, z, ry, 0, 0.26);
    k.box('glow_gold_soft', w - 0.2, 0.03, 0.012, px, y + h, pz, { ry, solid: false });
  }
}

/** Server rack with status lights; a row of these makes a data hall. 0.8 x 2.2 x 1.0 */
export function serverRack(k: Kit, x: number, y: number, z: number, ry = 0) {
  k.box('metal_dark', 0.8, 2.2, 1.0, x, y + 1.1, z, { ry });
  const [fx, fz] = at(x, z, ry, 0, 0.506);
  k.box('glow_mint', 0.5, 0.03, 0.006, fx, y + 1.7, fz, { ry, solid: false });
  k.box('glow_gold', 0.5, 0.03, 0.006, fx, y + 1.3, fz, { ry, solid: false });
  k.box('glow_mint_soft', 0.5, 0.5, 0.006, fx, y + 0.7, fz, { ry, solid: false });
}

/** Waist-high counter / bar: good crouch cover. */
export function counter(k: Kit, x: number, y: number, z: number, w = 3, ry = 0, top = 'marble_green', body = 'wood_dark') {
  k.box(body, w, 1.0, 0.7, x, y + 0.5, z, { ry });
  k.box(top, w + 0.1, 0.06, 0.8, x, y + 1.03, z, { ry });
  const [gx, gz] = at(x, z, ry, 0, 0.356);
  k.box('glow_gold_soft', w - 0.3, 0.05, 0.008, gx, y + 0.12, gz, { ry, solid: false });
}

/** Low sofa. 2.2 x 0.9 footprint. */
export function sofa(k: Kit, x: number, y: number, z: number, ry = 0, mat = 'carpet') {
  k.box(mat, 2.2, 0.42, 0.9, x, y + 0.21, z, { ry });
  const [bx, bz] = at(x, z, ry, 0, -0.34);
  k.box(mat, 2.2, 0.55, 0.22, bx, y + 0.66, bz, { ry });
  for (const sx of [-1.0, 1.0]) { const [ax, az] = at(x, z, ry, sx, 0.05); k.box(mat, 0.2, 0.3, 0.8, ax, y + 0.55, az, { ry }); }
}

/** Potted plant: solid pot with a foliage lump. */
export function plant(k: Kit, x: number, y: number, z: number, scale = 1) {
  k.cyl('concrete_dark', 0.32 * scale, 0.5 * scale, x, y + 0.25 * scale, z, { rTop: 0.38 * scale, seg: 10 });
  const g = new THREE.IcosahedronGeometry(1, 1);
  k.mesh('grass', g, x, y + 1.05 * scale, z, { scale: new THREE.Vector3(0.5 * scale, 0.65 * scale, 0.5 * scale), hint: 'hull', surface: 'grass', material: plantMat() });
}
let _plantMat: THREE.MeshStandardMaterial | null = null;
function plantMat() {
  if (!_plantMat) { _plantMat = new THREE.MeshStandardMaterial({ color: 0x1f5a3c, roughness: 0.9, flatShading: true }); _plantMat.name = 'plant'; }
  return _plantMat;
}

/** Stack of supply crates (1.0 m cubes) for warehouse-style cover. */
export function crateStack(k: Kit, x: number, y: number, z: number, layout: 'single' | 'pair' | 'pyramid' = 'pair', ry = 0) {
  const put = (lx: number, ly: number, lz: number, m = 'wood') => {
    const [px, pz] = at(x, z, ry, lx, lz);
    k.box(m, 1.0, 1.0, 1.0, px, y + ly + 0.5, pz, { ry });
    k.box('metal_trim', 1.04, 0.07, 1.04, px, y + ly + 0.965, pz, { ry, solid: false });
  };
  put(0, 0, 0);
  if (layout !== 'single') put(1.05, 0, 0.1, 'metal_green');
  if (layout === 'pyramid') { put(-1.05, 0, -0.05); put(0.5, 1.0, 0.05, 'wood'); }
}

/** Ceiling light: slim fixture, glowing panel and a pooled light site. `ceilY` is the underside of the ceiling. */
export function ceilingLight(k: Kit, x: number, ceilY: number, z: number, len = 1.6, ry = 0, color: number = PAL.gold, intensity = 1) {
  k.box('metal_trim', len, 0.07, 0.24, x, ceilY - 0.035, z, { ry });
  k.box(color === PAL.mint ? 'glow_mint' : 'glow_warm', len - 0.1, 0.012, 0.18, x, ceilY - 0.076, z, { ry, solid: false });
  k.light(x, ceilY - 0.5, z, 'interior', color === PAL.mint ? 0x8fe8c0 : 0xffc46a, intensity, 11);
}

/** Hanging pendant lamp on a rod. */
export function pendant(k: Kit, x: number, ceilY: number, z: number, drop = 1.2, color: number = PAL.gold, intensity = 0.9) {
  k.cyl('metal_trim', 0.02, drop, x, ceilY - drop / 2, z, { seg: 6 });
  k.cyl('brass', 0.28, 0.2, x, ceilY - drop - 0.1, z, { rTop: 0.1, seg: 12 });
  k.cyl(color === PAL.mint ? 'glow_mint' : 'glow_warm', 0.2, 0.02, x, ceilY - drop - 0.205, z, { seg: 12, solid: false });
  k.light(x, ceilY - drop - 0.5, z, 'interior', color === PAL.mint ? 0x8fe8c0 : 0xffc46a, intensity, 10);
}

/** Wall-mounted exterior lamp (lights the yard, shows up from the street). `nx,nz` = outward wall normal. */
export function wallLamp(k: Kit, x: number, y: number, z: number, nx: number, nz: number, color = 0xffc46a) {
  const ry = Math.atan2(nx, nz);
  k.box('metal_trim', 0.5, 0.12, 0.32, x + nx * 0.16, y, z + nz * 0.16, { ry });
  k.box('glow_warm', 0.4, 0.02, 0.24, x + nx * 0.17, y - 0.068, z + nz * 0.17, { ry, solid: false });
  k.light(x + nx * 0.9, y - 0.5, z + nz * 0.9, 'accent', color, 0.75, 10);
}

/** Round or square structural column. */
export function column(k: Kit, x: number, y: number, z: number, h: number, r = 0.3, mat = 'concrete', round = true) {
  if (round) k.cyl(mat, r, h, x, y + h / 2, z, { seg: 12 });
  else k.box(mat, r * 2, h, r * 2, x, y + h / 2, z);
  k.box('brass', r * 2.5, 0.08, r * 2.5, x, y + 0.04, z);
  k.box('brass', r * 2.5, 0.08, r * 2.5, x, y + h - 0.04, z);
}

/** Solid railing between two points: posts, top rail and a glass or mesh infill panel (blocks movement, 1.1 m high). */
export function railing(k: Kit, x1: number, z1: number, x2: number, z2: number, y: number, infill: 'glass' | 'bars' = 'glass') {
  const len = Math.hypot(x2 - x1, z2 - z1);
  if (len < 0.2) return;
  const ry = Math.atan2(-(z2 - z1), x2 - x1);
  const mx = (x1 + x2) / 2, mz = (z1 + z2) / 2;
  const n = Math.max(1, Math.round(len / 2.4));
  for (let i = 0; i <= n; i++) k.box('metal_trim', 0.07, 1.1, 0.07, x1 + ((x2 - x1) * i) / n, y + 0.55, z1 + ((z2 - z1) * i) / n, { ry });
  k.box('brass', len, 0.06, 0.1, mx, y + 1.11, mz, { ry });
  if (infill === 'glass') k.box('glass', len, 0.9, 0.05, mx, y + 0.55, mz, { ry, shadow: false });
  else for (const h of [0.3, 0.6, 0.85]) k.box('metal_trim', len, 0.05, 0.05, mx, y + h, mz, { ry });
}

/** Large emissive media wall / screen (decor + light). */
export function screenWall(k: Kit, x: number, y: number, z: number, w: number, h: number, ry = 0, glow: 'glow_mint_soft' | 'glow_gold_soft' = 'glow_mint_soft') {
  k.box('metal_trim', w + 0.16, h + 0.16, 0.12, x, y + h / 2, z, { ry });
  const [px, pz] = at(x, z, ry, 0, 0.066);
  k.box(glow, w, h, 0.01, px, y + h / 2, pz, { ry, solid: false });
  const [lx, lz] = at(x, z, ry, 0, 1.2);
  k.light(lx, y + h / 2, lz, 'accent', glow === 'glow_mint_soft' ? 0x6fe0b0 : 0xffc46a, 0.6, 8);
}

/** Row of lockers / cabinets against a wall. */
export function lockers(k: Kit, x: number, y: number, z: number, w = 2.4, ry = 0) {
  k.box('metal_green', w, 1.9, 0.5, x, y + 0.95, z, { ry });
  const n = Math.round(w / 0.6);
  for (let i = 1; i < n; i++) { const [px, pz] = at(x, z, ry, -w / 2 + (i * w) / n, 0.252); k.box('metal_trim', 0.02, 1.8, 0.01, px, y + 0.95, pz, { ry, solid: false }); }
}
