import * as THREE from 'three';
import type { Builder, FxSpec } from '../buildings';
import type { Kit, PartOpts } from '../kit';
import { PAL, glowMat } from '../materials';
import { ceilingLight, desk, lockers, shelf, table, wallLamp } from '../furnish';
import { accentLight, accentStrip, globeMat, logoPlate, mural, plaque, poster, screen } from '../brand';

/**
 * Darb Ki — the security bunker. A buttressed concrete plinth with slit windows and open blast doors, and a
 * heavier upper block that slides forward over the entry undercroft on four thick piers. At its heart a
 * two-storey hall holds the attack globe under a roof light, ringed by watch consoles; behind it the sensor
 * vault (cache), to the sides the operations room, the honeypot floor and the legend wall of the three
 * attacker classes. An external stair climbs the back to a terrace and on to the roof with its sensor masts.
 * Local +Z is the front.
 */
const F0 = 0.16; // ground floor top
const C0 = 4.6; // ground ceiling underside
const F1 = 4.9; // upper floor / terrace top
const C1 = 9.2; // upper ceiling underside
const R1 = 9.5; // roof top
const DOOR = 3.2; // door head: high enough that a jumping player never meets the lintel
const GX = 0, GZ = 5, GR = 2.6; // attack globe
const GY = F0 + 0.76 + GR; // globe centre: it floats just above the plinth
const VX = 4, VZ0 = 1, VZ1 = 9; // void in the upper floor over the globe
const SK = 3.5; // half-size of the roof light over it

const DECAL: PartOpts = { solid: false };
const off = (cx: number, cz: number, ry: number, lx: number, lz: number): [number, number] =>
  [cx + lx * Math.cos(ry) + lz * Math.sin(ry), cz - lx * Math.sin(ry) + lz * Math.cos(ry)];

/** Paper-thin glowing strip in a brand colour, flush on a solid part. */
function glow(k: Kit, color: number, intensity: number, sx: number, sy: number, sz: number, x: number, y: number, z: number, o: PartOpts = {}) {
  k.box('glow_gold', sx, sy, sz, x, y, z, { solid: false, shadow: false, material: glowMat(color, intensity), ...o });
}

/** Ceiling light bar in a brand colour. `ceilY` is the underside of the ceiling. */
function lightBar(k: Kit, color: number, x: number, ceilY: number, z: number, len: number, ry = 0, intensity = 1) {
  k.box('metal_trim', len, 0.07, 0.24, x, ceilY - 0.035, z, { ry });
  accentStrip(k, color, len - 0.1, 0.012, 0.18, x, ceilY - 0.076, z, ry, 2.2);
  accentLight(k, color, x, ceilY - 0.5, z, intensity, 11);
}

/** Frameless glass block filling a wall opening through (almost) the whole wall depth: no sill ledge to stand on. */
function pane(k: Kit, axis: 'x' | 'z', along: number, across: number, w: number, y: number, h: number, t: number) {
  if (axis === 'x') k.box('glass', w, h, t - 0.06, along, y + h / 2, across, { shadow: false });
  else k.box('glass', t - 0.06, h, w, across, y + h / 2, along, { shadow: false });
}

/** Glazed partition: concrete kerb + header, glass between steel jamb posts, glowing heads over the door gaps. */
function glassWall(k: Kit, x1: number, z1: number, x2: number, z2: number, y0: number, h: number, gaps: [number, number][], color: number) {
  const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz), ux = dx / len, uz = dz / len;
  const ry = Math.atan2(-dz, dx);
  const gh = DOOR + 0.1;
  const put = (m: string, a: number, b: number, yb: number, yt: number, t: number, side = 0, o: PartOpts = {}) => {
    if (b - a < 0.05) return;
    const mid = (a + b) / 2;
    k.box(m, b - a, yt - yb, t, x1 + ux * mid - uz * side, y0 + (yb + yt) / 2, z1 + uz * mid + ux * side, { ry, ...o });
  };
  put('concrete_dark', 0, len, gh, h, 0.24);
  const segs: [number, number, boolean, boolean][] = [];
  let c = 0, open = false;
  for (const [at, w] of [...gaps].sort((p, q) => p[0] - q[0])) {
    segs.push([c, at - w / 2, open, true]);
    c = at + w / 2;
    open = true;
    for (const s of [-1, 1]) put('glow_gold', at - w / 2, at + w / 2, gh + 0.12, gh + 0.22, 0.02, s * 0.131, { ...DECAL, shadow: false, material: glowMat(color, 2.4) });
  }
  segs.push([c, len, open, false]);
  for (const [a, b, postA, postB] of segs) {
    if (b - a < 0.3) continue;
    put('concrete_dark', a, b, 0, 0.3, 0.2);
    put('glass', a, b, 0.3, gh, 0.06, 0, { shadow: false });
    if (postA) put('metal_trim', a, a + 0.1, 0.3, gh, 0.14);
    if (postB) put('metal_trim', b - 0.1, b, 0.3, gh, 0.14);
  }
}

/** Analyst bench: waist-high cover with a low glowing instrument and lit toe-kick lines. */
function bench(k: Kit, x: number, y: number, z: number, len: number, ry: number, color: number) {
  k.box('metal_dark', len, 0.86, 0.9, x, y + 0.43, z, { ry });
  k.box('marble', len + 0.1, 0.06, 1.0, x, y + 0.89, z, { ry });
  for (const s of [-1, 1]) {
    const [px, pz] = off(x, z, ry, 0, s * 0.457);
    glow(k, color, 0.9, len - 0.3, 0.06, 0.012, px, y + 0.14, pz, { ry });
  }
  const [ix, iz] = off(x, z, ry, -len * 0.24, 0);
  k.box('glow_gold', 0.9, 0.24, 0.5, ix, y + 1.04, iz, { ry, shadow: false, material: glowMat(color, 0.8) });
}

/** Watch console: a low desk whose small tilted screen faces the operator (local +Z). */
function watchConsole(k: Kit, x: number, y: number, z: number, ry: number, color: number) {
  k.box('metal_dark', 1.7, 0.8, 0.7, x, y + 0.4, z, { ry });
  const [sx, sz] = off(x, z, ry, 0, -0.12);
  k.box('screen_off', 1.3, 0.55, 0.06, sx, y + 1.03, sz, { ry, rx: -0.35 });
  const [gx, gz] = off(x, z, ry, 0, -0.084);
  glow(k, color, 1.1, 1.18, 0.44, 0.012, gx, y + 1.043, gz, { ry, rx: -0.35 });
}

/** Sensor core: a glowing column in a glass sleeve. */
function sensorCore(k: Kit, x: number, y: number, z: number, color: number) {
  k.cyl('metal_dark', 0.5, 0.3, x, y + 0.15, z, { seg: 12 });
  k.cyl('glow_gold', 0.26, 2.1, x, y + 1.35, z, { seg: 10, shadow: false, material: glowMat(color, 0.9) });
  k.cyl('glass', 0.42, 2.1, x, y + 1.35, z, { seg: 12, shadow: false });
  k.cyl('metal_dark', 0.5, 0.26, x, y + 2.53, z, { seg: 12 });
}

/** Row of sensor racks in one body, status lights on the face along `ry`. */
function rackRow(k: Kit, x: number, y: number, z: number, len: number, ry: number, color: number) {
  k.box('metal_dark', len, 2.2, 1.0, x, y + 1.1, z, { ry });
  const [fx, fz] = off(x, z, ry, 0, 0.506);
  glow(k, color, 2.2, len - 0.3, 0.03, 0.006, fx, y + 1.7, fz, { ry });
  k.box('glow_gold', len - 0.3, 0.03, 0.006, fx, y + 1.3, fz, { ry, ...DECAL });
  glow(k, color, 0.6, len - 0.3, 0.5, 0.006, fx, y + 0.7, fz, { ry });
}

/** Battered concrete buttress leaning on a wall (convex wedge). Local +X points away from the wall. */
function wedgeGeo(depth: number, h: number, w: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(0, 0); s.lineTo(depth, 0); s.lineTo(0.3, h); s.lineTo(0, h); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false });
  g.translate(0, 0, -w / 2);
  return g;
}

/**
 * Blast-door frame, open: heavy jambs and lintel proud of the wall, lit in the accent colour, a lamp on the
 * lintel. (cx, cz) = centre of the opening on the outer wall face, (nx, nz) = outward normal.
 */
function blastFrame(k: Kit, cx: number, cz: number, nx: number, nz: number, w: number, color: number, leaves = false) {
  const ax = nz !== 0;
  const part = (m: string, along: number, hh: number, depth: number, a: number, y: number, out: number, o: PartOpts = {}) =>
    k.box(m, ax ? along : depth, hh, ax ? depth : along, cx + (ax ? a : nx * out), y, cz + (ax ? nz * out : a), o);
  const lit: PartOpts = { ...DECAL, shadow: false, material: glowMat(color, 2.6) };
  const D = 0.5, top = F0 + DOOR + 0.06;
  for (const e of [-1, 1]) {
    part('concrete', 0.6, top, D, e * (w / 2 + 0.3), top / 2, D / 2);
    part('glow_gold', 0.1, 2.5, 0.02, e * (w / 2 + 0.3), 1.75, D + 0.011, lit);
    if (leaves) {
      // the two leaves of the blast door, slid open along the wall
      part('metal_dark', 1.9, DOOR, 0.26, e * (w / 2 + 1.55), F0 + DOOR / 2, 0.13);
      part('paint_gold', 1.9, 0.4, 0.02, e * (w / 2 + 1.55), F0 + 1.2, 0.271, DECAL);
    }
  }
  part('concrete', w + 1.2, 0.64, D, 0, top + 0.32, D / 2);
  part('glow_gold', w, 0.08, 0.02, 0, top + 0.12, D + 0.011, lit);
  wallLamp(k, cx + nx * D, top + 0.44, cz + nz * D, nx, nz, color);
}

/** Roof sensor mast with a blinking tip. */
function sensorMast(k: Kit, x: number, y0: number, z: number, h: number, ry: number, color: number, fx: FxSpec[]) {
  k.box('metal_dark', 0.5, 0.3, 0.5, x, y0 + 0.15, z);
  k.cyl('metal_trim', 0.07, h, x, y0 + 0.3 + h / 2, z, { seg: 6 });
  k.box('metal_trim', 1.3, 0.07, 0.07, x, y0 + 0.3 + h * 0.72, z, { ry });
  const tip = y0 + 0.3 + h + 0.1;
  k.mesh('glow_gold', new THREE.SphereGeometry(0.14, 10, 8), x, tip, z, { hint: 'hull', shadow: false, material: glowMat(color, 3) });
  fx.push({ kind: 'beacon', at: [x, tip, z], color, size: 2 });
}

export const build: Builder = (k, _lot, _index, p) => {
  const A = p.accent, A2 = p.accent2;
  const H0 = C0 - F0;
  const H1 = C1 - F1;
  const NF = { frame: false as const };
  const fx: FxSpec[] = [];
  const GS = 1.2, GH = 0.9; // front slits
  const SS = 1.5, SH = 0.8; // flank slits
  const US = 1.3, UH = 0.75; // upper slits

  // ------------------------------------------------------------------ slabs
  k.slab('tiles_dark', -17, 0, -20, 34, F0, 32);
  k.slab('concrete', -19.5, 0, 12, 39, F0, 9.5); // undercroft plinth
  k.slab('concrete', -17, C0, -20, 34, 0.3, 8); // terrace
  // upper floor, open over the globe
  k.slab('concrete', -19, C0, -12, 19 - VX, 0.3, 33);
  k.slab('concrete', VX, C0, -12, 19 - VX, 0.3, 33);
  k.slab('concrete', -VX, C0, -12, VX * 2, 0.3, VZ0 + 12);
  k.slab('concrete', -VX, C0, VZ1, VX * 2, 0.3, 21 - VZ1);
  // roof, with the roof light over the globe
  k.slab('concrete', -19.3, C1, -12, 19.3 - SK, 0.3, 33.3);
  k.slab('concrete', SK, C1, -12, 19.3 - SK, 0.3, 33.3);
  k.slab('concrete', -SK, C1, -12, SK * 2, 0.3, GZ - SK + 12);
  k.slab('concrete', -SK, C1, GZ + SK, SK * 2, 0.3, 21.3 - GZ - SK);

  // ------------------------------------------------------------------ ground block shell: slit windows
  k.room('concrete_dark', -17, -20, 17, 12, F0, H0, {
    s: [{ at: 17, w: 4.4, h: DOOR, ...NF }, { at: 5.5, w: 8, sill: GS, h: GH, ...NF }, { at: 28.5, w: 8, sill: GS, h: GH, ...NF }],
    n: [{ at: 7, w: 2.8, h: DOOR, ...NF }],
    w: [{ at: 15.6, w: 2.8, h: DOOR, ...NF }, { at: 24.6, w: 8, sill: SS, h: SH, ...NF }, { at: 4.6, w: 5, sill: SS, h: SH, ...NF }],
    e: [{ at: 13.6, w: 2.8, h: DOOR, ...NF }, { at: 25.6, w: 8, sill: SS, h: SH, ...NF }, { at: 4.6, w: 5, sill: SS, h: SH, ...NF }],
  }, { t: 0.4 });
  pane(k, 'x', -11.5, 11.8, 8, F0 + GS, GH, 0.4);
  pane(k, 'x', 11.5, 11.8, 8, F0 + GS, GH, 0.4);
  for (const s of [-1, 1]) {
    glow(k, A, 2.2, 8, 0.06, 0.02, s * 11.5, F0 + GS - 0.12, 12.011);
    pane(k, 'z', s < 0 ? 5 : 6, s * 16.8, 8, F0 + SS, SH, 0.4);
    pane(k, 'z', -15, s * 16.8, 5, F0 + SS, SH, 0.4);
  }
  // open blast doors on all four entrances
  blastFrame(k, 0, 12, 0, 1, 4.4, A, true);
  blastFrame(k, -10, -20, 0, -1, 2.8, A);
  blastFrame(k, -17, -4, -1, 0, 2.8, A);
  blastFrame(k, 17, -6, 1, 0, 2.8, A);
  // battered buttresses carrying the overhang down the flanks, and along the back
  const flank = wedgeGeo(1.75, H0 + F0, 1.2), rear = wedgeGeo(1.6, 3.9, 1.2);
  for (const z of [-19.2, -10.6, -0.4, 10.6]) k.mesh('concrete', flank, -17, 0, z, { ry: Math.PI, hint: 'hull' });
  for (const z of [-19.2, -10.4, 0.2, 11]) k.mesh('concrete', flank, 17, 0, z, { hint: 'hull' });
  for (const x of [-15.5, -5.6, 14.2]) k.mesh('concrete', rear, x, 0, -20, { ry: Math.PI / 2, hint: 'hull' });
  // the project on the outside walls
  poster(k, p, -6.1, F0 + 1.95, 12.06, 0, 1.9);
  logoPlate(k, p, 6.1, F0 + 2.0, 12.1, 1.6, 0);
  poster(k, p, -17.06, F0 + 1.9, -8.3, -Math.PI / 2, 1.7);
  poster(k, p, 17.06, F0 + 1.9, -2.2, Math.PI / 2, 1.7);
  mural(k, p.images.billboard, -2, F0 + 2.3, -20.004, 4.4, Math.PI, 2, 0.8);
  accentLight(k, A, -18.4, 3, -7, 0.8, 11);
  accentLight(k, A, 18.4, 3, -3, 0.8, 11);

  // ------------------------------------------------------------------ undercroft: piers, edge beam, soffit lines
  for (const x of [-16.5, -5.5, 5.5, 16.5]) {
    k.box('concrete', 1.8, H0, 1.8, x, F0 + H0 / 2, 19.6);
    glow(k, A, 2.6, 1.0, 0.08, 0.02, x, 1.3, 20.511);
  }
  k.box('concrete', 38, 0.8, 0.6, 0, C0 - 0.4, 20.7);
  glow(k, A, 2.6, 37, 0.02, 0.14, 0, C0 - 0.811, 20.7);
  for (const x of [-11, 0, 11]) glow(k, A, 1.6, 0.16, 0.02, 7, x, C0 - 0.011, 16.2);
  accentLight(k, A, 0, 3.4, 16, 1.0, 14);

  // ------------------------------------------------------------------ upper block shell: slits + fins
  k.room('concrete', -19, -12, 19, 21, F1, H1, {
    s: [{ at: 6.75, w: 11.5, sill: US, h: UH, ...NF }, { at: 31.25, w: 11.5, sill: US, h: UH, ...NF }],
    n: [{ at: 19, w: 3, h: DOOR, frame: 'brass' }, { at: 29, w: 2.6, h: DOOR, ...NF }, { at: 34.5, w: 4, sill: US, h: UH, ...NF }],
    w: [{ at: 16.6, w: 28, sill: US, h: UH, ...NF }],
    e: [{ at: 16.6, w: 28, sill: US, h: UH, ...NF }],
  }, { t: 0.4 });
  pane(k, 'x', -12.25, 20.8, 11.5, F1 + US, UH, 0.4);
  pane(k, 'x', 12.25, 20.8, 11.5, F1 + US, UH, 0.4);
  pane(k, 'x', 15.5, -11.8, 4, F1 + US, UH, 0.4);
  pane(k, 'z', 5, -18.8, 28, F1 + US, UH, 0.4);
  pane(k, 'z', 5, 18.8, 28, F1 + US, UH, 0.4);
  for (const s of [-1, 1]) {
    for (const x of [6.8, 9.6, 12.4, 15.2, 18.0]) k.box('concrete_dark', 0.35, 5.2, 1.2, s * x, F1 + 2.3, 21.6);
    for (let z = -9; z <= 19.1; z += 5.6) k.box('concrete_dark', 1.0, 5.2, 0.35, s * 19.5, F1 + 2.3, z);
  }
  // sign monolith between the two front slits
  k.box('concrete', 12.6, 4.9, 0.5, 0, F1 + 2.35, 21.25);
  glow(k, A, 2.8, 12.0, 0.08, 0.02, 0, F1 + 0.15, 21.511);
  // lit coves behind the slit heads (read from the street through the glazing)
  glow(k, A, 2.2, 11, 0.02, 0.4, -12.25, C1 - 0.011, 19.4);
  glow(k, A, 2.2, 11, 0.02, 0.4, 12.25, C1 - 0.011, 19.4);
  for (const s of [-1, 1]) glow(k, A, 2.2, 0.4, 0.02, 27, s * 17.4, C1 - 0.011, 5);
  // terrace doors
  glow(k, A, 2.6, 3, 0.1, 0.02, 0, F1 + DOOR + 0.3, -12.011);
  glow(k, A, 2.6, 2.6, 0.1, 0.02, 10, F1 + DOOR + 0.2, -12.011);
  wallLamp(k, 5, F1 + 3.8, -12, 0, -1, A);

  // ------------------------------------------------------------------ roof: parapet, service core, roof light, sensor masts
  k.room('concrete', -19.3, -12, 19.3, 21.3, R1, 0.9, { n: [{ at: 10.5, w: 2.4, h: 0.9, frame: false }] }, { t: 0.4 });
  glow(k, A, 2.8, 38.6, 0.1, 0.02, 0, R1 + 0.62, 21.311);
  glow(k, A, 2.8, 0.02, 0.1, 33.3, -19.311, R1 + 0.62, 4.65);
  glow(k, A, 2.8, 0.02, 0.1, 33.3, 19.311, R1 + 0.62, 4.65);
  glow(k, A, 2.8, 26, 0.1, 0.02, 6.3, R1 + 0.62, -12.011);
  k.box('concrete', 7, 3.2, 5, 11, R1 + 1.6, -6.5);
  k.box('concrete_dark', 7.4, 0.3, 5.4, 11, R1 + 3.35, -6.5);
  glow(k, A, 2.4, 5, 0.1, 0.02, 11, R1 + 2.9, -3.989);
  k.box('concrete_dark', 6, 1.3, 3.4, -11, R1 + 0.65, 14);
  glow(k, A, 0.7, 5.2, 0.02, 2.6, -11, R1 + 1.311, 14);
  // roof light: kerb + glass, the globe shows from the air
  for (const s of [-1, 1]) {
    k.box('concrete_dark', 0.4, 0.5, SK * 2 + 0.8, s * (SK + 0.2), R1 + 0.25, GZ);
    k.box('concrete_dark', SK * 2, 0.5, 0.4, 0, R1 + 0.25, GZ + s * (SK + 0.2));
    glow(k, A, 2.4, 0.02, 0.1, SK * 2 + 0.8, s * (SK + 0.411), R1 + 0.3, GZ);
    glow(k, A, 2.4, SK * 2 + 0.8, 0.1, 0.02, 0, R1 + 0.3, GZ + s * (SK + 0.411));
  }
  k.box('glass', SK * 2 + 0.4, 0.08, SK * 2 + 0.4, 0, R1 + 0.54, GZ, { shadow: false });
  sensorMast(k, -17.6, R1, 19.6, 3.6, 0.5, A, fx);
  sensorMast(k, 17.6, R1, 19.6, 4.4, -0.5, A, fx);
  sensorMast(k, -17.6, R1, -10.2, 3.2, 1.1, A, fx);
  sensorMast(k, 11, R1 + 3.5, -6.5, 4.6, 0.3, A2, fx);

  // ------------------------------------------------------------------ external stairs
  // flight 1: yard -> terrace, along the back wall
  k.stairs('concrete', 10.2, 0, -21.1, 2.2, F1, 7.5, Math.PI);
  k.slab('concrete', 0.5, C0, -22.2, 2.2, 0.3, 2.2);
  k.box('concrete', 0.4, C0, 2.2, 0.7, C0 / 2, -21.1);
  const l1 = Math.hypot(7.5, F1), a1 = Math.atan(F1 / 7.5);
  k.box('concrete_dark', l1, 1.5, 0.2, 6.45, F1 / 2 + 0.45, -22.3, { rz: -a1 });
  glow(k, A, 2.4, l1 - 0.8, 0.05, 0.02, 6.45, F1 / 2 + 0.95, -22.189, { rz: -a1 });
  k.box('concrete_dark', 2.6, 1.1, 0.2, 1.5, F1 + 0.55, -22.3);
  k.box('concrete_dark', 0.2, 1.1, 2.4, 0.4, F1 + 0.55, -21.2);
  // terrace parapet
  k.box('concrete_dark', 0.3, 1.1, 8, -16.85, F1 + 0.55, -16);
  k.box('concrete_dark', 0.3, 1.1, 8, 16.85, F1 + 0.55, -16);
  k.box('concrete_dark', 17.2, 1.1, 0.3, -8.1, F1 + 0.55, -19.85);
  k.box('concrete_dark', 14.0, 1.1, 0.3, 9.7, F1 + 0.55, -19.85);
  // flight 2: terrace -> roof, against the upper block
  const rise2 = R1 - F1;
  k.stairs('concrete', -16.5, F1, -13.1, 2.2, rise2, 6.5, 0);
  k.slab('concrete', -10, C1, -14.2, 2.4, 0.3, 2.2);
  k.box('concrete', 0.4, C1 - F1, 2.2, -7.8, (C1 + F1) / 2, -13.1);
  const l2 = Math.hypot(6.5, rise2), a2 = Math.atan(rise2 / 6.5);
  k.box('concrete_dark', l2, 1.5, 0.2, -13.25, F1 + rise2 / 2 + 0.45, -14.3, { rz: a2 });
  glow(k, A, 2.4, l2 - 0.8, 0.05, 0.02, -13.25, F1 + rise2 / 2 + 0.95, -14.189, { rz: a2 });
  k.box('concrete_dark', 2.8, 1.1, 0.2, -8.8, R1 + 0.55, -14.3);
  k.box('concrete_dark', 0.2, 1.1, 2.4, -7.5, R1 + 0.55, -13.2);

  // ------------------------------------------------------------------ ground floor partitions
  glassWall(k, -7, -10, -7, 11.6, F0, H0, [[4, 2.6], [17, 2.6]], A);
  glassWall(k, 7, -10, 7, 11.6, F0, H0, [[5, 2.6], [16, 2.6]], A);
  k.wall('concrete', 7.03, 0, 16.6, 0, F0, H0, { t: 0.3 });
  k.wall('concrete', -16.6, -10, -7, -10, F0, H0, { t: 0.3, openings: [{ at: 4.6, w: 2.6, h: DOOR, ...NF }] });
  k.wall('concrete', 7, -10, 16.6, -10, F0, H0, { t: 0.3, openings: [{ at: 4, w: 2.6, h: DOOR, ...NF }] });
  // runway lines along the globe hall
  for (const s of [-1, 1]) glow(k, A, 1.1, 0.1, 0.012, 13, s * 6.6, F0 + 0.007, 5);

  // ------------------------------------------------------------------ the globe hall
  k.cyl('concrete_dark', 2.3, 0.4, GX, F0 + 0.2, GZ, { seg: 16 });
  k.cyl('brass', 2.36, 0.06, GX, F0 + 0.43, GZ, { seg: 16 });
  k.cyl('glow_gold', 1.9, 0.02, GX, F0 + 0.471, GZ, { seg: 16, solid: false, shadow: false, material: glowMat(A2, 0.6) });
  k.cyl('metal_dark', 0.5, 0.5, GX, F0 + 0.71, GZ, { rTop: 0.3, seg: 12 });
  k.mesh('glow_gold', new THREE.SphereGeometry(GR, 40, 24), GX, GY, GZ, { hint: 'hull', keepUV: true, material: globeMat(A2, A) });
  const ringMat = glowMat(PAL.gold, 1.5);
  for (const [r, tilt, ry] of [[3.12, 0.12, 0.4], [3.3, 0.42, 2.2], [3.02, -0.3, 4.3]] as const) {
    k.mesh('glow_gold', new THREE.TorusGeometry(r, 0.035, 5, 44), GX, GY, GZ, { rx: Math.PI / 2 + tilt, ry, hint: 'trimesh', shadow: false, material: ringMat });
  }
  // watch consoles in a ring, facing the globe; the entrance and vault axes stay open
  [50, -50, 120, -120, 155, -155].forEach((deg, i) => {
    const a = (deg * Math.PI) / 180;
    watchConsole(k, GX + Math.sin(a) * 4.8, F0, GZ + Math.cos(a) * 4.8, a, i === 2 || i === 3 ? A2 : A);
  });
  // gallery edge round the void: glass balustrade, a line of light on the fascia
  for (const s of [-1, 1]) {
    k.box('glass', 0.06, 1.0, VZ1 - VZ0 + 0.18, s * (VX + 0.06), F1 + 0.5, GZ, { shadow: false });
    k.box('glass', VX * 2 + 0.06, 1.0, 0.06, 0, F1 + 0.5, GZ + s * (GZ - VZ0 + 0.06), { shadow: false });
    glow(k, A, 2.6, 0.02, 0.12, VZ1 - VZ0, s * (VX - 0.011), C0 + 0.15, GZ);
    glow(k, A, 2.6, VX * 2, 0.12, 0.02, 0, C0 + 0.15, GZ + s * (GZ - VZ0 - 0.011));
  }
  plaque(k, p, 4.5, F0 + 1.55, 11.54, Math.PI, 1.6);
  logoPlate(k, p, -4.5, F0 + 1.8, 11.5, 1.2, Math.PI);
  lightBar(k, A, -5.5, C0, 5, 2.6, Math.PI / 2, 1.1);
  lightBar(k, A, 5.5, C0, 5, 2.6, Math.PI / 2, 1.1);
  lightBar(k, A, 0, C0, 10.4, 2.6, 0, 1.1);
  lightBar(k, A, 0, C0, -0.5, 2.6, 0, 1.0);
  accentLight(k, A2, 0, 6.8, 5, 0.9, 13);

  // ------------------------------------------------------------------ sensor vault at the core (cache)
  k.room('concrete', -4.5, -10, 4.5, -2, F0, H0, {
    s: [{ at: 4.5, w: 2.8, h: DOOR, frame: 'brass' }],
    n: [{ at: 4.5, w: 2.6, h: DOOR, frame: 'brass' }],
    w: [{ at: 3.4, w: 3.4, sill: 1.5, h: 1.0, ...NF }],
    e: [{ at: 3.4, w: 3.4, sill: 1.5, h: 1.0, ...NF }],
  }, { t: 0.6 });
  pane(k, 'z', -6, -4.2, 3.4, F0 + 1.5, 1.0, 0.6);
  pane(k, 'z', -6, 4.2, 3.4, F0 + 1.5, 1.0, 0.6);
  glow(k, A, 2.6, 3.4, 0.1, 0.02, 0, F0 + DOOR + 0.3, -1.989);
  for (const s of [-1, 1]) glow(k, A, 2.6, 0.1, DOOR, 0.02, s * 1.68, F0 + DOOR / 2, -1.989);
  glow(k, A, 2.6, 3.2, 0.1, 0.02, 0, F0 + DOOR + 0.3, -10.011);
  k.cache(0, F0, -6, 0);
  glow(k, A2, 0.6, 2.2, 0.012, 1.8, 0, F0 + 0.007, -6);
  sensorCore(k, -2.9, F0, -8.5, A);
  sensorCore(k, 2.9, F0, -8.5, A);
  lightBar(k, A, 0, C0, -6, 2.2, 0, 1);
  glow(k, A, 2.2, 0.1, 0.02, 5.4, -3.2, C0 - 0.011, -6);
  glow(k, A, 2.2, 0.1, 0.02, 5.4, 3.2, C0 - 0.011, -6);

  // ------------------------------------------------------------------ classification floor (west): the legend wall
  k.box('concrete', 0.4, 3.2, 7.6, -12, F0 + 1.6, 5);
  ([[2.3, A, 1.0], [4.2, PAL.goldPale, 0.6], [6.1, A2, 0.8]] as const).forEach(([z, c, len]) => {
    k.box('metal_trim', 0.08, 2.4, 1.6, -11.76, F0 + 1.75, z);
    glow(k, c, 2.4, 0.012, 0.06, 1.6, -11.714, F0 + 2.88, z);
    glow(k, c, 2.2, 0.012, 0.7, 0.7, -11.714, F0 + 2.25, z);
    glow(k, c, 1.2, 0.012, 0.1, len * 1.3, -11.714, F0 + 1.45, z - 0.65 + len * 0.65);
  });
  logoPlate(k, p, -11.8, F0 + 1.9, 7.9, 1.1, Math.PI / 2);
  screen(k, p, 1, -12.32, F0 + 1.9, 5, 3.6, -Math.PI / 2);
  desk(k, -15.6, F0, 3.2, Math.PI / 2);
  desk(k, -15.6, F0, 6.8, Math.PI / 2);
  rackRow(k, -12, F0, -6.8, 2.6, Math.PI / 2, A);
  shelf(k, -15, F0, -9.55, 2.4, 0);
  lightBar(k, A, -9.5, C0, 5, 2.4, Math.PI / 2);
  lightBar(k, A, -14.4, C0, -3, 2.0, Math.PI / 2);

  // ------------------------------------------------------------------ honeypot floor (east, front): the sensor cells
  const HX = 11.8, HZ = 6, HR = 0.72;
  const cell = (x: number, z: number, h: number, lit: number) => {
    k.cyl('brass', HR, h, x, F0 + h / 2, z, { seg: 6, hint: 'hull' });
    k.cyl('glow_gold', HR - 0.16, 0.02, x, F0 + h + 0.011, z, { seg: 6, solid: false, shadow: false, material: glowMat(A, lit) });
  };
  cell(HX, HZ, 1.25, 2.4);
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 6 + (i * Math.PI) / 3;
    cell(HX + Math.sin(a) * HR * Math.sqrt(3), HZ + Math.cos(a) * HR * Math.sqrt(3), 0.9, 0.55);
  }
  if (p.images.art) mural(k, p.images.art, 11.8, F0 + 2.3, 0.15, 5.2, 0, 1.6, 0.8);
  glow(k, A, 1.0, 0.02, 0.5, 10.5, 16.589, F0 + 0.5, 5.8);
  lightBar(k, A, 11.8, C0, 3.2, 2.6, 0, 1.1);
  lightBar(k, A, 11.8, C0, 9.2, 2.6, 0, 1.1);

  // ------------------------------------------------------------------ operations room (east, rear): the three screens
  screen(k, p, 0, 11.8, F0 + 2.3, -0.27, 5.6, Math.PI);
  screen(k, p, 1, 16.48, F0 + 2.2, -2.4, 3.2, -Math.PI / 2);
  screen(k, p, 2, 8.4, F0 + 2.2, -9.73, 2.2, 0);
  desk(k, 9.8, F0, -3.6, Math.PI);
  desk(k, 12.6, F0, -3.6, Math.PI);
  rackRow(k, 15.1, F0, -9.3, 2.6, 0, A);
  lightBar(k, A, 11.5, C0, -6, 2.2, 0);

  // ------------------------------------------------------------------ rear service hall
  shelf(k, -3.2, F0, -19.3, 2.4, 0);
  shelf(k, 6, F0, -19.3, 2.4, 0);
  lockers(k, -15.2, F0, -10.42, 2.4, Math.PI);
  rackRow(k, -3.2, F0, -14.4, 2.6, 0, A);
  ceilingLight(k, -9, C0, -15, 2.2, 0);
  ceilingLight(k, 9, C0, -15, 2.2, 0);

  // ------------------------------------------------------------------ upper watch floor
  bench(k, -9, F1, -3.5, 6, 0, A);
  bench(k, 9, F1, -3.5, 6, 0, A);
  table(k, 0, F1, 13, 5, 1.6, 0, 'wood_dark');
  screen(k, p, 0, -11, F1 + 2.3, -11.48, 5.2, 0);
  for (const x of [-6.5, 6.5]) for (const z of [-3.5 + 4.2, 13 + 3.5]) k.box('concrete_dark', 0.8, H1, 0.8, x, F1 + H1 / 2, z);
  lightBar(k, A, -9, C1, -3.5, 2.4, 0);
  lightBar(k, A, 9, C1, -3.5, 2.4, 0);
  lightBar(k, A, -9, C1, 13, 2.4, 0);
  lightBar(k, A, 9, C1, 13, 2.4, 0);

  // ------------------------------------------------------------------ loot
  k.lootAt(-14.2, F0 + 0.3, 0.5, 1);
  k.lootAt(8.6, F0 + 0.3, 9.8, 1);
  k.lootAt(9, F0 + 0.3, -7.5, 1);
  k.lootAt(1, F0 + 0.3, -16.5, 1);
  k.lootAt(5.6, F0 + 0.3, 10.4, 1);
  k.lootAt(0, F1 + 0.3, 10.8, 1);
  k.lootAt(-14, F1 + 0.3, -8, 1);
  k.lootAt(-6, R1 + 0.3, 2, 1);

  return {
    kit: k,
    doors: [[0, F0, 13.4], [-10, 0, -21.4], [-18.4, 0, -4], [18.4, 0, -6]],
    signs: [{ x: 0, y: F1 + 2.5, z: 21.67, yaw: 0, width: 10 }],
    props: [
      // forecourt checkpoint
      { name: 'sandbags', x: -9, z: 24.6 }, { name: 'sandbags', x: 9, z: 24.6 },
      { name: 'bollard', x: -4.5, z: 26 }, { name: 'bollard', x: -1.5, z: 26 }, { name: 'bollard', x: 1.5, z: 26 }, { name: 'bollard', x: 4.5, z: 26 },
      { name: 'barrier', x: -20, z: 27, ry: Math.PI / 2 }, { name: 'barrier', x: 20, z: 27, ry: Math.PI / 2 },
      // service yard behind
      { name: 'containerGrey', x: -19, z: -27, ry: Math.PI / 2 }, { name: 'sandbags', x: -3, z: -25.5, ry: 0.2 },
      { name: 'crateTall', x: 15, z: -26 }, { name: 'dumpster', x: 23.5, z: -15, ry: Math.PI / 2 }, { name: 'barrel', x: 22.6, z: -10.5 },
      // roof plant
      { name: 'acUnit', x: -4, y: R1, z: -7 }, { name: 'acUnit', x: -1.5, y: R1, z: -7 },
    ],
    hx: 20, hz: 22.6, height: 18,
    effects: fx,
  };
};
