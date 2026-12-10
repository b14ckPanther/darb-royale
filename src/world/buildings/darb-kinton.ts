import * as THREE from 'three';
import type { Builder, FxSpec } from '../buildings';
import type { Kit, PartOpts } from '../kit';
import type { ProjectConfig } from '../../config/projects';
import { glowMat } from '../materials';
import { ceilingLight, counter, desk, lockers, pendant, sofa, table, wallLamp } from '../furnish';
import { accentLight, accentStrip, logoPlate, mural, plaque, poster, screen } from '../brand';

/**
 * Darb Kinton — the waterfront relay station. Two dark corrugated relay blocks slipped past each other, a
 * service passage between them and a glazed skybridge ("the link") across it at +5 m. Six antenna masts of
 * different heights (two on each roof, two on footings in the yard) pass beams of light to each other.
 * Inside each block the double-height hall holds the devices: glowing orbs on slim pedestals, linked by lines
 * of light. Block A carries the control room on its gallery, block B the strongroom with the relay case.
 * Local +Z is the front.
 */
const F0 = 0.16; // ground floor / plinth top
const MC = 4.7; // gallery underside
const U = 5.0; // gallery + skybridge floor
const RC = 9.6; // roof underside
const RT = 9.9; // roof top
const TOP = 10.9; // parapet top
const WH = TOP - F0;
const UI = 4.6; // inner (passage) wall face, measured from the passage axis
const UO = 22.2; // outer wall face
const WB = -12, WF = 12; // back / front wall faces relative to the block centre
const T = 0.5;
const ME = 11.5; // gallery edge
const BH = 3.1; // bridge clear height
const DH = 3.6; // blast door height
const DECAL: PartOpts = { solid: false };
type V3 = [number, number, number];

const SPHERE = new THREE.SphereGeometry(1, 16, 12);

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

/** Pendant lamp in a brand colour. */
function dropLight(k: Kit, color: number, x: number, ceilY: number, z: number, drop: number, intensity = 1) {
  k.cyl('metal_trim', 0.02, drop, x, ceilY - drop / 2, z, { seg: 6 });
  k.cyl('brass', 0.28, 0.2, x, ceilY - drop - 0.1, z, { rTop: 0.1, seg: 12 });
  k.cyl('glow_gold', 0.2, 0.02, x, ceilY - drop - 0.205, z, { seg: 12, solid: false, shadow: false, material: glowMat(color, 2.2) });
  accentLight(k, color, x, ceilY - drop - 0.5, z, intensity, 10);
}

/**
 * Vertical-lift blast door, open: guide rails either side of the opening and the leaf parked above it.
 * (cx, cz) = centre of the opening on the outer wall face, (nx, nz) = outward normal.
 */
function blastDoor(k: Kit, cx: number, cz: number, nx: number, nz: number, w: number, h: number, color: number) {
  const ax = nz !== 0;
  const part = (m: string, along: number, hh: number, depth: number, a: number, y: number, out: number, o: PartOpts = {}) =>
    k.box(m, ax ? along : depth, hh, ax ? depth : along, cx + (ax ? a : nx * out), y, cz + (ax ? nz * out : a), o);
  const lit: PartOpts = { ...DECAL, shadow: false, material: glowMat(color, 2.6) };
  const top = F0 + h, railH = top + h + 0.1 - F0;
  for (const e of [-1, 1]) {
    part('metal_dark', 0.5, railH, 0.45, e * (w / 2 + 0.25), F0 + railH / 2, 0.225);
    part('glow_gold', 0.08, h - 0.4, 0.02, e * (w / 2 + 0.25), F0 + h / 2, 0.461, lit);
  }
  part('metal_green', w, h - 0.3, 0.3, 0, top + 0.25 + (h - 0.3) / 2, 0.15);
  part('paint_gold', w, 0.45, 0.02, 0, top + 0.6, 0.311, DECAL);
  part('glow_gold', w, 0.1, 0.02, 0, top + 0.12, 0.011, lit);
}

/** Bank of relay cabinets against a wall (one solid body, continuous status lights). Runs along Z, or X. */
function rackBank(k: Kit, x: number, y: number, z: number, len: number, face: number, color: number, alongX = false) {
  k.box('metal_dark', alongX ? len : 1.0, 2.2, alongX ? 1.0 : len, x, y + 1.1, z);
  const row = (c: number, i: number, hh: number, dy: number) => (alongX
    ? glow(k, c, i, len - 0.3, hh, 0.006, x, y + dy, z + face * 0.506)
    : glow(k, c, i, 0.006, hh, len - 0.3, x + face * 0.506, y + dy, z));
  row(color, 2.2, 0.03, 1.7);
  k.box('glow_gold', alongX ? len - 0.3 : 0.006, 0.03, alongX ? 0.006 : len - 0.3, x + (alongX ? 0 : face * 0.506), y + 1.3, z + (alongX ? face * 0.506 : 0), DECAL);
  row(color, 0.7, 0.5, 0.7);
}

/** Free-standing double-sided cabinet block (one body, status lights on both long faces). Runs along Z. */
function rackBlock(k: Kit, x: number, y: number, z: number, len: number, color: number) {
  k.box('metal_dark', 2.0, 2.2, len, x, y + 1.1, z);
  for (const f of [-1, 1]) {
    glow(k, color, 2.2, 0.006, 0.03, len - 0.3, x + f * 1.006, y + 1.7, z);
    k.box('glow_gold', 0.006, 0.03, len - 0.3, x + f * 1.006, y + 1.3, z, DECAL);
    glow(k, color, 0.7, 0.006, 0.5, len - 0.3, x + f * 1.006, y + 0.7, z);
  }
}

/** A device: a glowing orb held on a slim pedestal. Returns the orb centre. */
function orb(k: Kit, x: number, y: number, z: number, h: number, r: number, color: number): V3 {
  k.cyl('metal_dark', 0.42, 0.16, x, y + 0.08, z, { seg: 12 });
  k.cyl('metal_trim', 0.05, h - r - 0.1, x, y + 0.16 + (h - r - 0.1) / 2, z, { seg: 6 });
  k.cyl('brass', 0.07, 0.16, x, y + h - r + 0.02, z, { rTop: r * 0.6, seg: 10 });
  k.mesh('glow_gold', SPHERE, x, y + h, z, { scale: r, hint: 'hull', shadow: false, material: glowMat(color, 1.6) });
  return [x, y + h, z];
}

/**
 * Antenna mast: footing, tapered pole, cross-arms with lit collars, and an emitter head (a ring, or a relay
 * drum aimed along `yaw`) with a glowing core. Returns the emitter position (where the beams land).
 */
function mast(k: Kit, x: number, baseY: number, z: number, tipY: number, head: 'ring' | 'dish', yaw: number, color: number, core: number, yard: boolean, fx: FxSpec[]): V3 {
  const dx = Math.sin(yaw), dz = Math.cos(yaw);
  const lit = glowMat(color, 2.6);
  let y0 = baseY;
  if (yard) {
    k.box('concrete', 2.0, 0.5, 2.0, x, baseY + 0.25, z);
    k.box('brass', 1.0, 0.1, 1.0, x, baseY + 0.55, z);
    y0 += 0.6;
  } else {
    k.box('metal_dark', 1.3, 0.3, 1.3, x, baseY + 0.15, z);
    y0 += 0.3;
  }
  const top = head === 'ring' ? tipY - 0.85 : tipY + 0.75;
  const h = top - y0, r0 = yard ? 0.4 : 0.32, r1 = 0.09;
  k.cyl('metal_dark', r0, h, x, y0 + h / 2, z, { rTop: r1, seg: 6 });
  [0.4, 0.62, 0.82].forEach((f, i) => {
    const y = y0 + h * f, r = r0 + (r1 - r0) * f;
    k.box('metal_trim', 3.2 - i * 0.7, 0.12, 0.12, x, y, z, { ry: yaw + (i % 2 ? Math.PI / 2 : 0) });
    k.cyl('glow_gold', r + 0.07, 0.18, x, y - 0.22, z, { seg: 6, shadow: false, material: lit });
  });
  let tip: V3, lampY: number;
  if (head === 'ring') {
    k.mesh('glow_gold', new THREE.TorusGeometry(0.85, 0.07, 6, 22), x, tipY, z, { ry: yaw, hint: 'trimesh', shadow: false, material: lit });
    k.cyl('metal_trim', 0.035, 2.6, x, tipY + 0.4, z, { seg: 6 });
    tip = [x, tipY, z];
    lampY = tipY + 1.7;
  } else {
    k.cyl('metal_dark', 0.9, 0.4, x + dx * 0.3, tipY, z + dz * 0.3, { rTop: 0.55, rx: -Math.PI / 2, ry: yaw, seg: 14 });
    k.cyl('glow_gold', 0.72, 0.03, x + dx * 0.515, tipY, z + dz * 0.515, { rx: -Math.PI / 2, ry: yaw, seg: 14, shadow: false, material: glowMat(color, 1.2) });
    tip = [x + dx * 0.56, tipY, z + dz * 0.56];
    lampY = tipY + 0.75;
  }
  k.mesh('glow_gold', SPHERE, tip[0], tip[1], tip[2], { scale: 0.2, hint: 'hull', shadow: false, material: glowMat(core, 3.2) });
  k.mesh('glow_gold', SPHERE, x, lampY, z, { scale: 0.11, hint: 'hull', shadow: false, material: glowMat(core, 3) });
  fx.push({ kind: 'beacon', at: [x, lampY, z], color: core, size: 2.2 });
  return tip;
}

function block(k: Kit, s: number, zo: number, kind: 'A' | 'B', p: ProjectConfig, fx: FxSpec[]) {
  const A = p.accent, A2 = p.accent2;
  const X = (u: number) => s * u, Z = (w: number) => zo + w;
  const pw = kind === 'A' ? -4.5 : 4.5; // passage door (the two are staggered along the passage)
  const M = 'corrugated_dark';
  const nf = { frame: false as const };
  const side = s * Math.PI / 2; // facing away from the passage

  // ---------------------------------------------------------------- shell
  k.wall(M, X(UI), Z(WF) - T / 2, X(UO), Z(WF) - T / 2, F0, WH, { t: T, openings: [
    { at: 12 - UI, w: 4.4, h: DH, ...nf }, { at: 18.3 - UI, w: 2, sill: 1.0, h: 6, ...nf }] });
  k.box('glass', 2, 6, T - 0.08, X(18.3), F0 + 4, Z(WF) - T / 2, { shadow: false });
  k.wall(M, X(UI), Z(WB) + T / 2, X(UO), Z(WB) + T / 2, F0, WH, { t: T, openings: [{ at: 20 - UI, w: 2.6, h: 3.2, ...nf }] });
  k.wall(M, X(UI + T / 2), Z(WB + T), X(UI + T / 2), Z(WF - T), F0, WH, { t: T, openings: [
    { at: pw - WB - T, w: 4.4, h: DH, ...nf }, { at: -zo - WB - T, w: 3, sill: U - F0, h: BH, ...nf }] });
  k.wall(M, X(UO - T / 2), Z(WB + T), X(UO - T / 2), Z(WF - T), F0, WH, { t: T });
  k.box('concrete_dark', UO - UI - 2 * T, RT - RC, WF - WB - 2 * T, X((UI + UO) / 2), (RC + RT) / 2, zo); // roof
  k.box('concrete_dark', ME - UI - T, U - MC, WF - WB - 2 * T, X((UI + T + ME) / 2), (MC + U) / 2, zo); // gallery

  // ---------------------------------------------------------------- exterior dressing
  blastDoor(k, X(12), Z(WF), 0, 1, 4.4, DH, A);
  blastDoor(k, X(UI), Z(pw), -s, 0, 4.4, DH, A);
  glow(k, A, 2.6, 2.6, 0.1, 0.02, X(20), F0 + 3.32, Z(WB) - 0.011);
  k.box('metal_dark', 3.4, 0.2, 1.0, X(20), F0 + 3.6, Z(WB) - 0.5);
  wallLamp(k, X(15.4), 3.6, Z(WF), 0, 1);
  wallLamp(k, X(17.8), 3.0, Z(WB), 0, -1);
  for (const [u, w, nz] of [[UI + 0.25, WF, 1], [UO - 0.25, WF, 1], [UI + 0.25, WB, -1], [UO - 0.25, WB, -1]] as const) {
    glow(k, A, 2.4, 0.12, WH - 1.2, 0.02, X(u), F0 + WH / 2, Z(w) + nz * 0.011);
  }
  // roofline in the accent colour, gold cap lines on the parapet
  for (const e of [-1, 1]) glow(k, A, 2.8, UO - UI, 0.14, 0.02, X((UI + UO) / 2), TOP - 0.2, Z(e > 0 ? WF : WB) + e * 0.011);
  glow(k, A, 2.8, 0.02, 0.14, WF - WB, X(UO) + s * 0.011, TOP - 0.2, zo);
  glow(k, A, 2.8, 0.02, 0.14, WF - WB, X(UI) - s * 0.011, TOP - 0.2, zo);
  // cooling fins down the outer flank, lit from behind
  glow(k, A, 0.55, 0.02, 5.4, 19.4, X(UO) + s * 0.011, 6.2, zo);
  for (let i = 0; i < 9; i++) {
    k.box('metal_dark', 0.7, 6, 1.0, X(UO + 0.35), 6.2, Z(-8.8 + i * 2.2));
    glow(k, A, 2.2, 0.02, 5.6, 0.07, X(UO + 0.711), 6.2, Z(-8.8 + i * 2.2));
  }
  // parapet cap lines + roof light slots (the roofs read from the air)
  for (const e of [-1, 1]) {
    k.box('glow_gold', UO - UI - 0.6, 0.02, 0.12, X((UI + UO) / 2), TOP + 0.011, Z(e * (WF - T / 2)), DECAL);
    k.box('glow_gold', 0.12, 0.02, WF - WB - 0.6, X(e > 0 ? UO - T / 2 : UI + T / 2), TOP + 0.011, zo, DECAL);
    glow(k, A, 0.8, 0.7, 0.02, 14, X(13.4 + e * 0.8), RT + 0.011, Z(3.5));
    glow(k, A, 0.8, 0.3, 0.02, 18, X(16.6 + e * 2.6), RC - 0.011, Z(1));
  }
  k.box('glow_gold_soft', 0.02, 0.12, 22, X(UO - T) - s * 0.011, 4.2, zo, DECAL);
  glow(k, A, 0.8, 0.02, 0.5, 22, X(UO - T) - s * 0.011, 7.4, zo);
  // exhaust louvre on the back
  k.box('metal_trim', 4.4, 2.6, 0.2, X(10), 5.6, Z(WB) - 0.1);
  for (const dy of [-0.8, 0, 0.8]) glow(k, A, 0.9, 4, 0.14, 0.02, X(10), 5.6 + dy, Z(WB) - 0.211);
  // the project on the walls that face the streets
  mural(k, p.images.billboard, X(UO) + s * 0.004, 1.8, zo, 5.2, side, 2, 0.8);

  // ---------------------------------------------------------------- gallery edge, columns, stair
  const cr = kind === 'A' ? 3.6 : WF - T; // control room starts here on block A's gallery
  k.box('metal_dark', 0.2, 1.1, WF - T + 9.3, X(ME - 0.1), U + 0.55, Z((WF - T - 9.3) / 2));
  glow(k, A, 2.4, 0.02, 0.12, WF - T + 9.3, X(ME + 0.011), (MC + U) / 2, Z((WF - T - 9.3) / 2));
  for (const w of kind === 'A' ? [-5, 1, 7] : [1, 7]) k.box('concrete_dark', 0.5, MC - F0, 0.5, X(ME - 0.25), (MC + F0) / 2, Z(w));
  const run = 17.9 - ME, rise = U - F0;
  k.stairs('metal_dark', X(17.9), F0, Z(-10.4), 2.2, rise, run, s > 0 ? Math.PI : 0);
  k.box('glow_gold', Math.hypot(run, rise) - 1.8, 0.07, 0.02, X((17.9 + ME) / 2 + 0.2), (F0 + U) / 2 - 0.3, Z(-9.3) + 0.011, { rz: -s * Math.atan(rise / run), ...DECAL });

  // ---------------------------------------------------------------- device hall (double height)
  rackBank(k, X(UO - T - 0.5), F0, Z(2), 14, -s, A);
  rackBlock(k, X(17.2), F0, Z(-4.6), 3.6, A);
  // the devices: orbs at different heights, linked by lines of light on the floor and packets of light in the air
  const spots: [number, number, number, number, number][] = [[15.0, 8.2, 1.35, 0.4, A], [18.0, 5.0, 2.35, 0.34, A], [14.3, 2.2, 3.25, 0.38, A2], [17.4, -0.6, 1.85, 0.32, A]];
  const orbs = spots.map(([u, w, h, r, c]) => orb(k, X(u), F0, Z(w), h, r, c));
  const line = (u1: number, w1: number, u2: number, w2: number) => {
    const ex = X(u2) - X(u1), ez = w2 - w1;
    accentStrip(k, A, Math.hypot(ex, ez), 0.012, 0.08, (X(u1) + X(u2)) / 2, F0 + 0.007, Z((w1 + w2) / 2), Math.atan2(-ez, ex), 1.3);
  };
  line(12, 11.4, spots[0][0], spots[0][1]);
  for (let i = 0; i < 3; i++) {
    line(spots[i][0], spots[i][1], spots[i + 1][0], spots[i + 1][1]);
    fx.push({ kind: 'beam', a: orbs[i], b: orbs[i + 1], color: i === 1 ? A2 : A, width: 0.16 });
  }
  line(spots[3][0], spots[3][1], 20.7, -0.6);
  dropLight(k, A, X(14.4), RC, Z(-4.5), 3.8, 1.1);
  dropLight(k, A, X(14.4), RC, Z(5.5), 3.8, 1.1);
  // big screen over the main door, seen from the hall and the gallery
  screen(k, p, kind === 'A' ? 0 : 1, X(14.3), 6.5, Z(WF - T) - 0.12, 5.2, Math.PI);
  // under the gallery
  ceilingLight(k, X(8.3), MC, Z(pw), 2.4, Math.PI / 2);
  lightBar(k, A, X(8.6), MC, Z(kind === 'A' ? 5.5 : -1.6), 2.4, Math.PI / 2);
  // gallery
  pendant(k, X(8.3), RC, Z(-5), 1.3);
  pendant(k, X(8.3), RC, Z(kind === 'A' ? 7.5 : 6), 1.3);

  if (kind === 'A') {
    // ground: reception + relay room under the gallery; plaque beside the main entrance
    plaque(k, p, X(8.3), F0 + 1.55, Z(WF - T) - 0.06, Math.PI, 1.6);
    logoPlate(k, p, X(6.4), F0 + 1.7, Z(WF - T) - 0.1, 1.0, Math.PI);
    lockers(k, X(UI + T + 0.27), F0, Z(7), 3.6, side);
    counter(k, X(8.1), F0, Z(1.2), 3.4, 0, 'marble_green', 'metal_dark');
    rackBank(k, X(9.2), F0, Z(WB + T + 0.5), 3.2, 1, A, true);
    // gallery: control room behind glass, the three screens on its walls
    k.wall('metal_dark', X(UI + T), Z(cr), X(ME), Z(cr), U, RC - U, { t: 0.2, openings: [{ at: 3.4, w: 2.4, h: 3.2, ...nf }] });
    k.box('glass', 0.1, RC - U - 1.1, WF - T - cr - 0.1, X(ME - 0.1), U + 1.1 + (RC - U - 1.1) / 2, Z((WF - T + cr + 0.1) / 2), { shadow: false });
    glow(k, A, 2.4, 2.4, 0.1, 0.02, X(UI + T + 3.4), U + 3.32, Z(cr) - 0.111);
    desk(k, X(ME - 0.6), U, Z(6), -side);
    desk(k, X(ME - 0.6), U, Z(9), -side);
    table(k, X(8), U, Z(7.6), 3, 1.1, Math.PI / 2, 'metal_dark');
    screen(k, p, 0, X(UI + T + 0.12), U + 2.25, Z(7.6), 5.0, side);
    screen(k, p, 1, X(9.9), U + 2.1, Z(WF - T) - 0.12, 2.6, Math.PI);
    screen(k, p, 2, X(6.9), U + 2.1, Z(WF - T) - 0.12, 2.6, Math.PI);
    rackBank(k, X(UI + T + 0.5), U, Z(-7.5), 6, s, A);
  } else {
    // ground: strongroom under the gallery, behind a rack row
    k.wall('metal_dark', X(UI + T), Z(-5.5), X(ME - 0.3), Z(-5.5), F0, MC - F0, { t: 0.3, openings: [{ at: 7 - UI - T, w: 2.4, h: 3.2, ...nf }] });
    k.wall('metal_dark', X(ME - 0.15), Z(WB + T), X(ME - 0.15), Z(-5.35), F0, MC - F0, { t: 0.3 });
    glow(k, A, 2.6, 2.4, 0.1, 0.02, X(7), F0 + 3.32, Z(-5.5) + 0.161);
    for (const e of [-1, 1]) k.box('paint_gold', 0.3, 3.2, 0.02, X(7 + e * 1.5), F0 + 1.6, Z(-5.5) + 0.161, DECAL);
    logoPlate(k, p, X(ME) + s * 0.1, F0 + 2.5, Z(-7.3), 1.4, side);
    k.cache(X(8.2), F0, Z(-9.6), 0);
    for (const e of [-1, 1]) {
      k.box('glow_gold', 0.08, 0.012, 2.2, X(8.2 + e * 1.3), F0 + 0.007, Z(-9.6), DECAL);
      k.box('glow_gold', 2.68, 0.012, 0.08, X(8.2), F0 + 0.007, Z(-9.6 + e * 1.1), DECAL);
    }
    lockers(k, X(UI + T + 0.27), F0, Z(-8.6), 3, side);
    ceilingLight(k, X(8.2), MC, Z(-8.2), 2, 0);
    rackBank(k, X(UI + T + 1.6), F0, Z(-3), 3.2, 1, A, true);
    rackBank(k, X(UI + T + 0.5), F0, Z(WF - T - 2), 3.2, s, A);
    screen(k, p, 2, X(8), F0 + 2.2, Z(WF - T) - 0.12, 3.0, Math.PI);
    plaque(k, p, X(15.7), F0 + 1.55, Z(WF - T) - 0.06, Math.PI, 1.6);
    // gallery: operators' lounge + relay spares
    sofa(k, X(UI + T + 0.47), U, Z(6.5), side);
    lockers(k, X(8.5), U, Z(WF - T - 0.27), 3, Math.PI);
    rackBank(k, X(UI + T + 0.5), U, Z(-7.5), 6, s, A);
    desk(k, X(ME - 0.6), U, Z(4.6), -side);
    table(k, X(8.2), U, Z(2.4), 2.6, 1.1, Math.PI / 2, 'metal_dark');
  }
}

export const build: Builder = (k, _lot, _index, p) => {
  const A = p.accent, A2 = p.accent2;
  const ZA = -1.5, ZB = 1.5;
  const fx: FxSpec[] = [];
  // common plinth (also the passage floor)
  k.slab('tiles_dark', -UO, 0, ZA + WB, UO * 2, F0, ZB + WF - ZA - WB);
  block(k, -1, ZA, 'A', p, fx);
  block(k, 1, ZB, 'B', p, fx);

  // ------------------------------------------------------------------ street-facing art
  poster(k, p, -7.2, F0 + 2.7, ZA + WF + 0.06, 0, 2.6);
  if (p.images.art) mural(k, p.images.art, 7, F0 + 2.5, ZB + WF + 0.004, 3.8, 0, 1.6, 0.8);
  poster(k, p, 14.5, F0 + 2.7, ZB + WB - 0.06, Math.PI, 2.6);

  // ------------------------------------------------------------------ skybridge: "the link"
  k.box('metal_dark', UI * 2, U - MC, 3.4, 0, (MC + U) / 2, 0);
  k.box('metal_dark', UI * 2, 0.25, 3.6, 0, U + BH + 0.125, 0);
  for (const e of [-1, 1]) {
    k.box('glass', UI * 2, BH, 0.08, 0, U + BH / 2, e * 1.6, { shadow: false });
    for (const x of [-1.55, 1.55]) k.box('metal_trim', 0.14, BH, 0.14, x, U + BH / 2, e * 1.6);
    k.box('glow_gold', UI * 2, 0.08, 0.02, 0, U + BH + 0.125, e * 1.811, DECAL);
    glow(k, A, 3, UI * 2, 0.2, 0.02, 0, (MC + U) / 2, e * 1.711);
    glow(k, A, 0.9, UI * 2 - 0.4, 0.012, 0.1, 0, U + 0.007, e * 1.3);
    glow(k, A, 0.8, 0.3, 0.012, ZB + WF - ZA - WB - 1, e * (UI - 0.3), F0 + 0.007, 0);
  }
  glow(k, A, 2.4, UI * 2 - 0.6, 0.02, 0.3, 0, MC - 0.011, 0);
  glow(k, A, 2.8, UI * 2, 0.02, 0.3, 0, U + BH + 0.261, 0);
  // one unbroken line of light along the floor from control room to lounge
  glow(k, A, 2.2, 16.4, 0.012, 0.22, 0, U + 0.007, 0);
  lightBar(k, A, 0, U + BH, 0, 3, 0);
  accentLight(k, A, 0, 3.6, 0, 0.9, 12);
  k.box('paint_gold', 0.2, 0.012, ZB + WF - ZA - WB - 1, 0, F0 + 0.007, 0, DECAL);

  // ------------------------------------------------------------------ roof plant
  for (const z of [-7, -1]) {
    k.cyl('metal_dark', 1.4, 2.4, -9.5, RT + 1.2, ZA + z, { seg: 14 });
    k.cyl('glow_gold', 1.1, 0.02, -9.5, RT + 2.411, ZA + z, { seg: 14, solid: false, shadow: false, material: glowMat(A, 0.8) });
  }
  k.box('corrugated_dark', 5, 2.2, 9, 9.5, RT + 1.1, ZB - 2);
  for (const e of [-1, 1]) glow(k, A, 2.4, 0.02, 0.1, 9, 9.5 + e * 2.511, RT + 2.0, ZB - 2);

  // ------------------------------------------------------------------ antenna masts + the beams between them
  const aim = (x: number, z: number, tx: number, tz: number) => Math.atan2(tx - x, tz - z);
  const a1 = mast(k, -18.5, RT, -10, 19.6, 'ring', aim(-18.5, -10, 18.5, 10), A, A2, false, fx);
  const a2 = mast(k, -8, RT, 7, 15.4, 'dish', aim(-8, 7, 8, -7.5), A, A2, false, fx);
  const b1 = mast(k, 18.5, RT, 10, 17.6, 'ring', aim(18.5, 10, -18.5, -10), A, A2, false, fx);
  const b2 = mast(k, 8, RT, -7.5, 14.4, 'dish', aim(8, -7.5, -8, 7), A, A2, false, fx);
  const y1 = mast(k, -19.5, 0, 14.4, 12.6, 'dish', aim(-19.5, 14.4, -8, 7), A, A2, true, fx);
  const y2 = mast(k, 11, 0, -14.4, 11.0, 'ring', aim(11, -14.4, 8, -7.5), A, A2, true, fx);
  const beam = (a: V3, b: V3, color: number, width = 0.5) => fx.push({ kind: 'beam', a, b, color, width });
  // neighbours, all the way round
  beam(y1, a2, A); beam(a2, b1, A); beam(b1, b2, A); beam(b2, y2, A); beam(y2, a1, A); beam(a1, a2, A); beam(a1, y1, A);
  // the link over the skybridge, and the two long diagonals
  beam(a2, b2, A2); beam(a1, b1, A2, 0.65); beam(y1, y2, A);
  accentLight(k, A, -19.5, 5, 16.5, 0.9, 14);
  accentLight(k, A, 11, 5, -16.5, 0.9, 14);

  // ------------------------------------------------------------------ loot
  k.lootAt(-14, F0 + 0.3, ZA - 7, 1);
  k.lootAt(-8.5, F0 + 0.3, ZA + 4.5, 1);
  k.lootAt(13, F0 + 0.3, ZB + 6, 1);
  k.lootAt(9.8, F0 + 0.3, ZB - 1.5, 1);
  k.lootAt(19.5, F0 + 0.3, ZB - 7, 1);
  k.lootAt(-8, U + 0.3, ZA + 5.2, 1);
  k.lootAt(0, U + 0.3, 0, 1);
  k.lootAt(8, U + 0.3, ZB + 9, 1);

  return {
    kit: k,
    doors: [[-12, 0, ZA + WF + 1.6], [12, 0, ZB + WF + 1.6], [-20, 0, ZA + WB - 1.6], [20, 0, ZB + WB - 1.6], [-2.6, 0, ZA - 4.5], [2.6, 0, ZB + 4.5]],
    signs: [{ x: 12, y: 9.0, z: ZB + WF + 0.17, yaw: 0, width: 9 }, { x: -13.4, y: 8.8, z: ZA + WB - 0.17, yaw: Math.PI, width: 8 }],
    props: [
      // roof plant
      { name: 'acUnit', x: -17, y: RT, z: -5 }, { name: 'acUnit', x: -17, y: RT, z: -1.5 }, { name: 'acUnit', x: -16.5, y: RT, z: 4 },
      { name: 'acUnit', x: 17, y: RT, z: -3 }, { name: 'acUnit', x: 17, y: RT, z: 0.5 }, { name: 'acUnit', x: 17, y: RT, z: 4 },
      // passage ends
      { name: 'bollard', x: -2.2, z: 15.5 }, { name: 'bollard', x: 2.2, z: 15.5 }, { name: 'bollard', x: -2.2, z: -15.5 }, { name: 'bollard', x: 2.2, z: -15.5 },
      // guards round the yard masts, cable spools in the service court behind block B
      { name: 'bollard', x: -21.2, z: 16.6 }, { name: 'bollard', x: -17.8, z: 16.6 }, { name: 'bollard', x: 9.3, z: -16.6 }, { name: 'bollard', x: 12.7, z: -16.6 },
      { name: 'spool', x: 16, z: -16.5, ry: 0.4 }, { name: 'spool', x: 24.5, z: -14, ry: 1.2 },
      { name: 'lamp', x: -26.5, z: 14, ry: Math.PI / 2 }, { name: 'bench', x: -10, z: -18, ry: Math.PI },
    ],
    hx: 23, hz: 15, height: 21.5,
    effects: fx,
  };
};
