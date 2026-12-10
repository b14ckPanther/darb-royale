import * as THREE from 'three';
import type { Builder } from '../buildings';
import type { Kit, PartOpts } from '../kit';
import { ceilingLight, counter, crateStack, desk, lockers, pendant, railing, screenWall, shelf, sofa, table, wallLamp } from '../furnish';

/**
 * Project 6 — "Harbour boathouse". A long timber hall under one big green gabled roof with exposed
 * collar-tie trusses; a tall cross-gabled portico with a glowing gable faces the harbour (+Z) over a posted
 * veranda, the street entrance is behind (-Z). Inside: a boat on its cradle in front of the slip door, a
 * tackle store under a loft at the west end, lanterns hanging from the trusses.
 */
type V3 = [number, number, number];

const F = 0.16; // ground floor / deck top
const EAVE = 5.8; // wall top
const RIDGE = 11.8; // roof top at the ridge
const PITCH = 6 / 11; // rise per metre of |z|
const A = Math.atan(PITCH);
const LOFT = 4.4; // loft floor top
const DECAL: PartOpts = { solid: false };

/** Closed-ish convex solid from points + triangles; every triangle is wound to face away from the centroid. */
function solidGeo(P: V3[], tris: [number, number, number][]): THREE.BufferGeometry {
  const c: V3 = [0, 0, 0];
  for (const p of P) { c[0] += p[0] / P.length; c[1] += p[1] / P.length; c[2] += p[2] / P.length; }
  const pos: number[] = [];
  for (const [a, b, d] of tris) {
    const pa = P[a];
    let pb = P[b], pc = P[d];
    const ux = pb[0] - pa[0], uy = pb[1] - pa[1], uz = pb[2] - pa[2];
    const vx = pc[0] - pa[0], vy = pc[1] - pa[1], vz = pc[2] - pa[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const mx = (pa[0] + pb[0] + pc[0]) / 3 - c[0], my = (pa[1] + pb[1] + pc[1]) / 3 - c[1], mz = (pa[2] + pb[2] + pc[2]) / 3 - c[2];
    if (nx * mx + ny * my + nz * mz < 0) [pb, pc] = [pc, pb];
    pos.push(...pa, ...pb, ...pc);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** Convex prism: planar polygon `pts` swept by `off`. Its collider is the convex hull of the same vertices. */
function prism(k: Kit, mat: string, pts: V3[], off: V3, opts: PartOpts = {}) {
  const n = pts.length;
  const P: V3[] = [...pts, ...pts.map(([x, y, z]) => [x + off[0], y + off[1], z + off[2]] as V3)];
  const tris: [number, number, number][] = [];
  for (let i = 1; i < n - 1; i++) { tris.push([0, i, i + 1]); tris.push([n, n + i, n + i + 1]); }
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; tris.push([i, j, n + j]); tris.push([i, n + j, n + i]); }
  k.mesh(mat, solidGeo(P, tris), 0, 0, 0, { hint: 'hull', ...opts });
}

/** Frameless glass block filling a wall opening through the wall depth (no sill ledge to stand on). */
function pane(k: Kit, axis: 'x' | 'z', along: number, across: number, w: number, y: number, h: number, t = 0.3, mat = 'glass') {
  if (axis === 'x') k.box(mat, w, h, t - 0.06, along, y + h / 2, across, { shadow: false });
  else k.box(mat, t - 0.06, h, w, across, y + h / 2, along, { shadow: false });
}

/** Boat hull lofted through stations; painted bottom and timber topsides are two convex-hull solids. */
function boat(k: Kit, cx: number, y: number, cz: number) {
  // z, half beam at gunwale, half beam at chine, keel y, chine y, gunwale y
  const st: number[][] = [
    [-6.0, 1.35, 1.0, 0.45, 0.95, 2.25],
    [-3.0, 1.7, 1.3, 0.25, 0.95, 2.2],
    [1.0, 1.7, 1.3, 0.2, 0.95, 2.2],
    [4.0, 1.15, 0.8, 0.3, 1.0, 2.4],
    [6.0, 0.07, 0.05, 0.8, 1.3, 2.75],
  ];
  const bottom: V3[] = [], top: V3[] = [];
  st.forEach(([z, bg, bc, yk, yc, yg], i) => {
    const last = i === st.length - 1;
    bottom.push([cx, y + yk, cz + z - (last ? 0.6 : 0)], [cx - bc, y + yc, cz + z - (last ? 0.3 : 0)], [cx + bc, y + yc, cz + z - (last ? 0.3 : 0)]);
    top.push([cx - bc, y + yc, cz + z - (last ? 0.3 : 0)], [cx + bc, y + yc, cz + z - (last ? 0.3 : 0)], [cx - bg, y + yg, cz + z], [cx + bg, y + yg, cz + z]);
  });
  const tb: [number, number, number][] = [[0, 1, 2]];
  const tt: [number, number, number][] = [[0, 1, 3], [0, 3, 2]];
  for (let i = 0; i < st.length - 1; i++) {
    const a = i * 3, b = a + 3;
    tb.push([a, a + 1, b + 1], [a, b + 1, b], [a, a + 2, b + 2], [a, b + 2, b], [a + 1, a + 2, b + 2], [a + 1, b + 2, b + 1]);
    const c = i * 4, d = c + 4;
    tt.push([c, c + 2, d + 2], [c, d + 2, d], [c + 1, c + 3, d + 3], [c + 1, d + 3, d + 1], [c + 2, c + 3, d + 3], [c + 2, d + 3, d + 2]);
  }
  const e = (st.length - 1) * 4;
  tt.push([e, e + 1, e + 3], [e, e + 3, e + 2]);
  k.mesh('metal_green', solidGeo(bottom, tb), 0, 0, 0, { hint: 'hull' });
  k.mesh('wood', solidGeo(top, tt), 0, 0, 0, { hint: 'hull' });
  // cabin, mast, cradle
  k.box('wood_dark', 2.0, 0.95, 3.0, cx, y + 2.2 + 0.47, cz - 1.6);
  k.box('brass', 2.2, 0.08, 3.2, cx, y + 3.19, cz - 1.6);
  for (const s of [-1, 1]) k.box('glow_gold_soft', 0.02, 0.4, 2.2, cx + s * 1.011, y + 2.75, cz - 1.6, DECAL);
  k.cyl('wood_dark', 0.1, 6.2, cx, y + 2.2 + 3.1, cz + 1.4, { seg: 8 });
  k.cyl('brass', 0.14, 0.12, cx, y + 8.4, cz + 1.4, { seg: 8 });
  for (const z of [-4.2, -0.6, 3.0]) k.box('wood_dark', 3.9, 1.0, 0.35, cx, y + 0.5, cz + z);
}

/** Collar-tie truss frame across the hall at x. */
function truss(k: Kit, x: number, postS: boolean, postN: boolean, braces: boolean) {
  const len = 10.4 / Math.cos(A);
  for (const s of [1, -1]) {
    k.box('wood_dark', 0.3, 0.35, len, x, RIDGE - 0.45 - PITCH * 5.4, s * 5.4, { rx: s * A });
    if (s > 0 ? postS : postN) {
      k.box('wood_dark', 0.35, EAVE - 0.2 - F, 0.35, x, (EAVE - 0.2 + F) / 2, s * 10.5);
      k.box('brass', 0.41, 0.12, 0.41, x, F + 1.3, s * 10.5);
      if (braces) k.box('wood_dark', 0.22, 0.22, 2.9, x, 5.65, s * 9.3, { rx: s * Math.PI / 4 });
    }
  }
  k.box('wood_dark', 0.3, 0.3, 13.2, x, 7.9, 0);
  k.box('wood_dark', 0.3, 3.2, 0.3, x, 9.65, 0);
}

export const build: Builder = (k) => {
  const H = EAVE - F;
  const NF = { frame: false as const };

  // ------------------------------------------------------------------ floors
  k.slab('wood_dark', -21, 0, -11, 42, F, 22);
  k.slab('wood', -21.8, 0, 11, 43.6, F, 3.9); // veranda deck
  k.slab('paving', -3.8, 0, -14.4, 7.6, F, 3.4); // street porch
  // slip lines from the cradle to the boat door
  for (const s of [-1, 1]) k.box('paint_gold', 0.14, 0.012, 16, 7 + s * 1.2, F + 0.007, 2.6, DECAL);

  // ------------------------------------------------------------------ timber shell
  k.room('wood', -21, -11, 21, 11, F, H, {
    s: [{ at: 21, w: 5.5, h: 4.4, frame: 'brass' }, { at: 28, w: 6.5, h: 4.6, frame: 'brass' }, { at: 7, w: 4, h: 3.4, ...NF },
      { at: 14, w: 5, sill: 0.9, h: 3.3, ...NF }, { at: 35, w: 5, sill: 0.9, h: 3.3, ...NF }],
    n: [{ at: 21, w: 3.6, h: 3.4, frame: 'brass' }, { at: 35, w: 2.8, h: 3.2, ...NF },
      { at: 14, w: 5, sill: 1.2, h: 2.8, ...NF }, { at: 28, w: 5, sill: 1.2, h: 2.8, ...NF }, { at: 7, w: 5, sill: 1.2, h: 2.8, ...NF }],
    w: [{ at: 1.85, w: 2.6, h: 3.2, ...NF }, { at: 19.55, w: 2.6, h: 3.2, ...NF }],
    e: [{ at: 10.7, w: 10, sill: 0.9, h: 3.9, ...NF }],
  }, { t: 0.3 });
  pane(k, 'x', -7, 10.85, 5, F + 0.9, 3.3);
  pane(k, 'x', 14, 10.85, 5, F + 0.9, 3.3);
  for (const x of [-14, -7, 7]) pane(k, 'x', x, -10.85, 5, F + 1.2, 2.8);
  pane(k, 'z', 0, 20.85, 10, F + 0.9, 3.9);
  // gable ends: timber to the west, glazed and lit to the east
  prism(k, 'wood', [[-21, EAVE, -11], [-21, EAVE, 11], [-21, RIDGE - 0.1, 0]], [0.3, 0, 0]);
  prism(k, 'glass_gold', [[21, EAVE, -11], [21, EAVE, 11], [21, RIDGE - 0.1, 0]], [-0.3, 0, 0], { shadow: false });
  k.box('wood_dark', 0.14, 0.4, 21.4, 21.07, EAVE, 0);
  for (const z of [-5, 0, 5]) {
    const top = RIDGE - 0.5 - PITCH * Math.abs(z);
    k.box('glow_gold_soft', 0.12, top - EAVE - 0.2, 0.16, 20.6, (top + EAVE + 0.2) / 2, z);
  }
  for (const sx of [-1, 1]) for (const s of [-1, 1]) {
    k.box('glow_gold', 0.02, 0.1, 11.6, sx * 21.011, RIDGE - 0.45 - PITCH * 5.6, s * 5.6, { rx: s * A, ...DECAL });
  }

  // ------------------------------------------------------------------ roof: main gable + harbour cross gable
  const yS = RIDGE - PITCH * 11.3, yN = RIDGE - PITCH * 12.2;
  prism(k, 'corrugated', [[-22, RIDGE, 0], [22, RIDGE, 0], [22, yS, 11.3], [-22, yS, 11.3]], [0, -0.25, 0]);
  prism(k, 'corrugated', [[-22, RIDGE, 0], [22, RIDGE, 0], [22, yN, -12.2], [-22, yN, -12.2]], [0, -0.25, 0]);
  k.box('brass', 44.2, 0.2, 0.5, 0, RIDGE + 0.04, 0);
  k.box('glow_gold', 43, 0.02, 0.1, 0, RIDGE + 0.151, 0, DECAL);
  const CR = 10.9, CW = 7.2, cE = CR - PITCH * CW; // cross ridge, half width, cross eave
  const zR = (RIDGE - CR) / PITCH, zV = (RIDGE - cE) / PITCH;
  for (const s of [-1, 1]) {
    prism(k, 'corrugated', [[0, CR, zR], [0, CR, 15], [s * CW, cE, 15], [s * CW, cE, zV]], [0, -0.25, 0]);
    k.box('wood', 0.25, 2.3, 3.6, s * 7, 5.7, 12.8); // cheek wall under the cross eave
    k.box('wood_dark', 0.5, 6.9 - F, 0.5, s * 7, (6.9 + F) / 2, 14.3); // portico post
    k.box('brass', 0.58, 0.14, 0.58, s * 7, F + 1.4, 14.3);
    // veranda lean-to roof, beam and posts
    prism(k, 'corrugated', [[s * 7.12, 5.45, 10.9], [s * 21.9, 5.45, 10.9], [s * 21.9, 4.75, 15], [s * 7.12, 4.75, 15]], [0, -0.2, 0]);
    k.box('wood_dark', 14.6, 0.3, 0.3, s * 14.3, 4.42, 14.4);
    k.box('glow_gold', 14, 0.06, 0.02, s * 14.3, 4.42, 14.561, DECAL);
    for (const x of [14, 20.8]) k.box('wood_dark', 0.3, 4.3 - F, 0.3, s * x, (4.3 + F) / 2, 14.4);
    pendant(k, s * 10.5, 4.27, 14.4, 0.4);
  }
  k.box('brass', 0.5, 0.2, 13.2, 0, CR + 0.04, 8.4);
  k.box('glow_gold', 0.1, 0.02, 12.6, 0, CR + 0.151, 8.5, DECAL);
  // portico front: signboard on the posts, glowing glazed gable above it
  k.box('wood', 14.4, 2.5, 0.3, 0, 5.7, 14.45);
  k.box('glow_gold', 13.6, 0.08, 0.02, 0, 4.6, 14.611, DECAL);
  prism(k, 'glass_gold', [[-6.9, 6.95, 14.5], [6.9, 6.95, 14.5], [0, CR - 0.35, 14.5]], [0, 0, 0.08], { shadow: false });
  prism(k, 'glow_gold_soft', [[-6.4, 6.95, 14.2], [6.4, 6.95, 14.2], [0, CR - 0.6, 14.2]], [0, 0, 0.05]);
  k.box('wood_dark', 0.2, CR - 0.4 - 6.95, 0.16, 0, (CR - 0.4 + 6.95) / 2, 14.66);
  for (const s of [-1, 1]) k.box('wood_dark', 0.16, 1.7, 0.16, s * 3.4, 6.95 + 0.85, 14.66);
  pendant(k, 0, 6.6, 12.6, 1.6);
  k.box('wood_dark', 0.2, 0.2, 13.8, 0, 6.7, 12.6, { ry: Math.PI / 2 }); // tie beam the portico lantern hangs from

  // ------------------------------------------------------------------ street porch (north): small cross gable
  const PR = 6.6, PW = 3.6, pE = PR - PITCH * PW; // porch ridge, half width, eave
  for (const s of [-1, 1]) {
    prism(k, 'corrugated', [[0, PR, -(RIDGE - PR) / PITCH], [0, PR, -14.6], [s * PW, pE, -14.6], [s * PW, pE, -12.2], [s * (PR - yN) / PITCH, yN, -12.2]], [0, -0.2, 0]);
    k.box('wood_dark', 0.3, 4.5 - F, 0.3, s * 3.2, (4.5 + F) / 2, -14.1);
    k.box('brass', 0.36, 0.12, 0.36, s * 3.2, F + 1.3, -14.1);
  }
  k.box('brass', 0.4, 0.16, 5, 0, PR + 0.02, -12.1);
  k.box('wood', 6.7, 1.5, 0.25, 0, 4.35, -14.1);
  prism(k, 'glow_gold_soft', [[-2.5, 5.12, -14.2], [2.5, 5.12, -14.2], [0, PR - 0.25, -14.2]], [0, 0, 0.1]);
  k.box('glow_gold', 6.4, 0.06, 0.02, 0, 3.68, -14.236, DECAL);
  k.box('glow_gold', 41.6, 0.08, 0.02, 0, 5.2, -11.011, DECAL);
  wallLamp(k, -3.2, 4.3, -11, 0, -1);
  wallLamp(k, 3.2, 4.3, -11, 0, -1);
  wallLamp(k, 14, 4.3, -11, 0, -1);
  wallLamp(k, -21, 4.3, 0, -1, 0);

  // ------------------------------------------------------------------ trusses, purlins, lanterns
  truss(k, -17.5, true, true, false);
  truss(k, -10.5, true, true, false);
  truss(k, -3.5, true, true, true);
  truss(k, 3.5, true, true, true);
  truss(k, 10.5, true, true, true);
  truss(k, 17.5, true, true, true);
  k.box('wood_dark', 41.4, 0.3, 0.3, 0, RIDGE - 0.5, 0);
  for (const s of [-1, 1]) {
    k.box('wood_dark', 41.4, 0.25, 0.25, 0, RIDGE - 0.42 - PITCH * 5.5, s * 5.5);
    k.box('glow_warm', 40.6, 0.02, 0.07, 0, RIDGE - 0.556 - PITCH * 5.5, s * 5.5, DECAL); // festoon line under the purlin
    k.box('glow_gold_soft', 41, 0.1, 0.02, 0, 5.2, s * 10.689, DECAL); // wall-head wash
  }
  for (const [x, z] of [[-3.5, 3.5], [3.5, -3.5], [3.5, 3.5], [10.5, -3.5], [10.5, 3.5], [17.5, -3.5], [17.5, 3.5]]) pendant(k, x, 7.75, z, 2.6);

  // ------------------------------------------------------------------ west end: tackle store under the loft
  k.wall('wood', -20.7, 7, -8.85, 7, F, 7.3 - F, { t: 0.3, openings: [{ at: 7.7, w: 2.8, h: 3.2, ...NF }] });
  k.wall('wood', -20.7, -7, -8.85, -7, F, 7.3 - F, { t: 0.3, openings: [{ at: 3.7, w: 2.8, h: 3.2, ...NF }] });
  k.wall('wood', -9, -6.85, -9, 6.85, F, LOFT - 0.25 - F, { t: 0.3, openings: [{ at: 8.85, w: 3, h: 3.2, frame: 'brass' }] });
  k.slab('wood', -20.7, LOFT - 0.25, -6.85, 11.85, 0.25, 13.7);
  k.box('glow_gold', 0.02, 0.08, 13.4, -8.839, LOFT - 0.13, 0, DECAL);
  railing(k, -8.95, -4.7, -8.95, 6.85, LOFT, 'bars');
  // stair up to the loft along the hall's north side
  k.stairs('wood_dark', -3.05, F, -5.8, 2.0, LOFT - F, 5.8, Math.PI);
  const sl = Math.hypot(5.8, LOFT - F), sa = Math.atan((LOFT - F) / 5.8);
  for (const z of [-4.74, -6.86]) k.box('wood', sl, 1.5, 0.12, -5.95, F + (LOFT - F) / 2 + 0.45, z, { rz: -sa });
  k.box('glow_gold', sl - 0.6, 0.05, 0.02, -5.95, F + (LOFT - F) / 2 + 0.95, -4.669, { rz: -sa, ...DECAL });

  // store room: cache against the gable wall, tall shelving, unclimbable tackle
  k.cache(-19.3, F, 0, Math.PI / 2);
  shelf(k, -20.3, F, -4.2, 2.6, Math.PI / 2, 'wood_dark');
  shelf(k, -20.3, F, 4.2, 2.6, Math.PI / 2, 'wood_dark');
  shelf(k, -11.5, F, -6.45, 2.6, 0, 'wood_dark');
  lockers(k, -11, F, 6.45, 2.4, Math.PI);
  k.box('metal_green', 1.3, 1.75, 1.3, -15.6, F + 0.875, -3.4, { ry: 0.3 });
  k.box('wood', 1.2, 1.75, 1.2, -14.1, F + 0.875, -4.6, { ry: -0.2 });
  k.cyl('fabric_green', 0.7, 0.3, -16, F + 0.15, 3.6, { seg: 12 });
  ceilingLight(k, -15, LOFT - 0.25, -2.5, 2.2, 0);
  ceilingLight(k, -15, LOFT - 0.25, 3, 2.2, 0);

  // loft: lookout lounge and chart desk
  sofa(k, -18.6, LOFT, -2.5, Math.PI / 2);
  desk(k, -11.6, LOFT, 3.6, -Math.PI / 2);
  lockers(k, -20.42, LOFT, 4.2, 2.4, Math.PI / 2);
  k.box('wood_dark', 1.4, 0.38, 0.7, -15.4, LOFT + 0.19, -2.5);
  sofa(k, -12.2, LOFT, -2.5, -Math.PI / 2);
  k.box('carpet', 5.6, 0.02, 4.2, -15.4, LOFT + 0.011, -2.5, DECAL);
  shelf(k, -15, LOFT, 6.42, 3, Math.PI, 'wood_dark');
  for (const s of [-1, 1]) k.box('glow_gold_soft', 11.4, 0.08, 0.02, -14.85, 7.0, s * 6.839, DECAL);
  k.cyl('brass', 0.05, 1.3, -10.2, LOFT + 0.65, -3.6, { seg: 6 }); // spyglass on a stand at the rail
  k.cyl('brass', 0.09, 0.9, -10.2, LOFT + 1.36, -3.6, { seg: 8, rz: Math.PI / 2 - 0.2 });
  ceilingLight(k, -17.5, 7.75, -3, 1.8, Math.PI / 2);
  ceilingLight(k, -17.5, 7.75, 3, 1.8, Math.PI / 2);
  ceilingLight(k, -10.5, 7.75, 2.5, 1.8, Math.PI / 2);

  // ------------------------------------------------------------------ hall
  boat(k, 7, F, -0.5);
  table(k, 0.2, F, -9.9, 4.4, 1.1, 0, 'wood');
  shelf(k, -6.2, F, -10.42, 2.6, 0, 'wood_dark');
  counter(k, -5.4, F, 2.6, 3.4, Math.PI / 2, 'wood', 'wood_dark');
  crateStack(k, 17.6, F, -6.5, 'pair', 0.3);
  crateStack(k, 16.8, F, 7.2, 'pair', 1.8);
  crateStack(k, 12.5, F, -8.8, 'single', 0.5);
  for (const [x, z] of [[19.6, -9.6], [19.0, -9.0], [19.8, -8.6]]) {
    k.cyl('metal_green', 0.31, 0.92, x, F + 0.46, z, { seg: 10 });
  }
  k.cyl('wood', 0.75, 0.36, 1.8, F + 0.18, 7.6, { seg: 12 });
  k.cyl('wood', 0.75, 0.36, -1.6, F + 0.18, -3.2, { seg: 12 });

  screenWall(k, -8.79, F + 1.3, -2.2, 3.4, 1.7, Math.PI / 2, 'glow_gold_soft');
  for (let i = 0; i < 5; i++) k.box(i % 2 ? 'wood' : 'wood_dark', 0.1, 3.0, 0.16, 18.2 + i * 0.32, F + 1.5, 10.6);
  k.box('brass', 1.7, 0.08, 0.2, 18.84, F + 2.2, 10.59);
  railing(k, 14.3, 14.4, 20.65, 14.4, F, 'bars');
  railing(k, -20.65, 14.4, -14.3, 14.4, F, 'bars');

  // ------------------------------------------------------------------ loot
  k.lootAt(2.4, F + 0.3, -7.6, 1);
  k.lootAt(17.4, F + 0.3, 0.5, 1);
  k.lootAt(-12.2, F + 0.3, -3.6, 1);
  k.lootAt(-17, F + 0.3, 8.8, 1);
  k.lootAt(-17.5, F + 0.3, 13, 1);
  k.lootAt(-12.4, LOFT + 0.3, -3, 1);
  k.lootAt(-17, LOFT + 0.3, 4.4, 1);

  return {
    kit: k,
    doors: [[0, F, 12.4], [7, F, 12.4], [-14, F, 12.4], [0, F, -12.6], [14, 0, -12.3], [-22.3, 0, 8.85], [-22.3, 0, -8.85]],
    signs: [{ x: 0, y: 5.7, z: 14.77, yaw: 0, width: 7.6 }, { x: 0, y: 4.35, z: -14.395, yaw: Math.PI, width: 4.4 }],
    props: [
      // quay side
      { name: 'spool', x: 17, z: 18, ry: 0.4 }, { name: 'crate', x: 20.2, z: 17.4, ry: 0.2 }, { name: 'barrel', x: 21.6, z: 18.6 },
      { name: 'bollard', x: -4, z: 19.5 }, { name: 'bollard', x: 4, z: 19.5 }, { name: 'bollard', x: 12, z: 19.5 },
      { name: 'pallets', x: -19, z: 18.2, ry: 0.3 }, { name: 'tyreStack', x: -23.5, z: 15.5 },
      // street side
      { name: 'planter', x: -9, z: -15.5 }, { name: 'planter', x: 8.5, z: -15.5 }, { name: 'bench', x: -16, z: -15.2, ry: 0 },
      { name: 'containerGold', x: 27, z: -4, ry: 0 }, { name: 'crateTall', x: 25.5, z: 4.6 }, { name: 'lowWall', x: -26, z: -2, ry: Math.PI / 2 },
    ],
    hx: 22, hz: 15, height: 12,
  };
};
