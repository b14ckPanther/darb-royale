import * as THREE from 'three';
import type { Builder } from '../buildings';
import type { Kit, PartOpts } from '../kit';
import { ceilingLight, counter, crateStack, lockers, pendant, shelf, table, wallLamp } from '../furnish';

/**
 * Project 4 — "Arcade market". A khan / souq: a crenellated brick-and-plaster wall with a row of glowing
 * lattice fanlights wraps an open courtyard; a pointed-arch arcade runs round the court under a walkable
 * roof terrace. A tall gate block (pishtaq) carries the name over the plaza entrance, two lower gates open
 * to the side streets, and a square lookout tower with a wrap-around stair and a canopied top platform
 * stands on the front corner. Stalls with gold and green awnings line the galleries and the court, lantern
 * lines zig-zag over a reflecting pool, and the cache sits in the long storeroom across the back.
 * Local +Z is the front.
 */
const F = 0.16; // ground floor top
const SP = 2.66; // arch spring line (2.5 m clear)
const CU = 4.4; // gallery ceiling underside
const RT = 4.66; // roof terrace top
const PT = 5.7; // parapet top
const MH = 0.35; // merlon height
const SILL = 1.0;
const OX = 20, OZ = 22, WT = 0.5; // outer wall faces, wall thickness
const AX = 13.4, AZF = 15.4, AZB = -15.1, AT = 0.6; // courtyard faces of the arcade, arcade thickness
const AW = 2.7; // standard arch opening
const GZ = 2.0; // side gate axis
// tower
const TX0 = -21, TX1 = -13.4, TZ0 = 15.4, TZ1 = 23, TW = 0.4;
const SW = 1.8, RUN = 3.2, RISE = 2.25;
const L1 = F + RISE, L2 = F + RISE * 2, L3 = F + RISE * 3, TP = F + RISE * 4; // 2.41, 4.66 (= RT), 6.91, 9.16
const TPAR = TP + 1.1; // tower parapet top
const TC = 11.75; // canopy underside

const DECAL: PartOpts = { solid: false };
const HP = Math.PI / 2;

// ------------------------------------------------------------------ arch geometry
/** Two-centred pointed arch over an opening `w` wide (spring line at y = 0), optionally grown outwards. */
function archPts(w: number, grow = 0, n = 7): [number, number][] {
  const off = 0.1 * w, R = 0.6 * w + grow;
  const ta = Math.acos(-off / R);
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) { const a = Math.PI + ((ta - Math.PI) * i) / n; pts.push([off + R * Math.cos(a), R * Math.sin(a)]); }
  for (let i = n - 1; i >= 0; i--) pts.push([-pts[i][0], pts[i][1]]);
  return pts;
}
const archRise = (w: number) => w * Math.sqrt(0.35);

/** Wall slab from the spring line up, notched by the arches of every bay, with optional merlons along the top. */
function headerGeo(len: number, bays: { c: number; w: number }[], h: number, t: number, merlon: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  for (const b of bays) for (const [x, y] of archPts(b.w)) s.lineTo(b.c + x, y);
  s.lineTo(len, 0);
  s.lineTo(len, h);
  if (merlon > 0) {
    const n = Math.max(1, Math.round(len / 2.5)), p = len / n;
    for (let i = n - 1; i >= 0; i--) {
      s.lineTo((i + 0.75) * p, h); s.lineTo((i + 0.75) * p, h + merlon);
      s.lineTo((i + 0.25) * p, h + merlon); s.lineTo((i + 0.25) * p, h);
    }
  }
  s.lineTo(0, h);
  s.closePath();
  return new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false });
}

const tymps = new Map<number, THREE.BufferGeometry>();
/** Fanlight panel that fills the head of an arch (convex, so its collider is a hull). */
function tympGeo(w: number): THREE.BufferGeometry {
  let g = tymps.get(w);
  if (!g) {
    const s = new THREE.Shape();
    const pts = archPts(w, 0.03);
    s.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
    s.closePath();
    g = new THREE.ExtrudeGeometry(s, { depth: 0.1, bevelEnabled: false });
    g.translate(0, 0, -0.05);
    tymps.set(w, g);
  }
  return g;
}

/** Thin glowing archivolt bands tracing every arch of a run (one paper-thin decal part). */
function bandGeo(bays: { c: number; w: number }[], width = 0.14): THREE.BufferGeometry {
  const shapes = bays.map((b) => {
    const s = new THREE.Shape();
    const o = archPts(b.w, 0.1 + width), i = archPts(b.w, 0.1).reverse();
    s.moveTo(b.c + o[0][0], o[0][1]);
    for (let n = 1; n < o.length; n++) s.lineTo(b.c + o[n][0], o[n][1]);
    for (const [x, y] of i) s.lineTo(b.c + x, y);
    s.closePath();
    return s;
  });
  return new THREE.ExtrudeGeometry(shapes, { depth: 0.02, bevelEnabled: false });
}

let _lattice: THREE.MeshStandardMaterial | null = null;
/** Back-lit mashrabiya: a gold glow behind a dark star lattice (texture coordinates are in metres). */
function latticeMat(): THREE.MeshStandardMaterial {
  if (_lattice) return _lattice;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#ffd27a');
  grad.addColorStop(1, '#ffb347');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = '#080503';
  g.lineWidth = 15;
  g.lineCap = 'square';
  // diagonal lattice + squares = eight-point star grid
  for (let i = -256; i <= 512; i += 128) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 256, 256); g.stroke();
    g.beginPath(); g.moveTo(i + 256, 0); g.lineTo(i, 256); g.stroke();
  }
  for (const x of [0, 128, 256]) for (const y of [0, 128, 256]) g.strokeRect(x - 34, y - 34, 68, 68);
  for (const x of [64, 192]) for (const y of [64, 192]) { g.fillStyle = '#080503'; g.fillRect(x - 12, y - 12, 24, 24); }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1.1, 1.1);
  tex.anisotropy = 8;
  _lattice = new THREE.MeshStandardMaterial({ color: 0x0c0804, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 1.5, roughness: 0.7 });
  _lattice.name = 'p4-lattice';
  return _lattice;
}

// ------------------------------------------------------------------ arcade / wall run
/**
 * open: arch down to the floor. gate: open below the spring, lattice fanlight in the arch head.
 * window: sill + open window + fanlight. glass: sill + gold glazing + fanlight. fan: solid wall, fanlight above.
 */
type BayType = 'open' | 'gate' | 'window' | 'glass' | 'fan';
interface Bay { c: number; type: BayType; w?: number }
interface RunOpts { t: number; lower: string; upper: string; top: number; spring?: number; merlons?: boolean; glow?: 1 | -1 }

/** One straight run of wall along `axis` from a0 to a1 (centre line at `cross`): piers/walls below the spring, one notched slab above. */
function archRun(k: Kit, axis: 'x' | 'z', a0: number, a1: number, cross: number, bays: Bay[], o: RunOpts) {
  const t = o.t, sp = o.spring ?? SP;
  const bs = bays.map((b) => ({ c: b.c, type: b.type, w: b.w ?? AW })).sort((p, q) => p.c - q.c);
  const rel = bs.map((b) => ({ c: b.c - a0, w: b.w }));
  const ry = axis === 'x' ? 0 : -HP;
  const put = (mat: string, s0: number, s1: number, y0: number, y1: number, thick = t, po: PartOpts = {}) => {
    if (s1 - s0 < 0.01 || y1 - y0 < 0.01) return;
    const m = (s0 + s1) / 2;
    if (axis === 'x') k.box(mat, s1 - s0, y1 - y0, thick, m, (y0 + y1) / 2, cross, po);
    else k.box(mat, thick, y1 - y0, s1 - s0, cross, (y0 + y1) / 2, m, po);
  };
  const geo = headerGeo(a1 - a0, rel, o.top - sp, t, o.merlons ? MH : 0);
  if (axis === 'x') k.mesh(o.upper, geo, a0, sp, cross - t / 2);
  else k.mesh(o.upper, geo, cross + t / 2, sp, a0, { ry });
  let cur = a0;
  for (const b of bs) {
    if (b.type === 'fan') continue;
    put(o.lower, cur, b.c - b.w / 2, 0, sp);
    cur = b.c + b.w / 2;
    if (b.type === 'window' || b.type === 'glass') put(o.lower, b.c - b.w / 2, b.c + b.w / 2, 0, F + SILL);
    if (b.type === 'glass') put('glass_gold', b.c - b.w / 2, b.c + b.w / 2, F + SILL, sp, 0.08, { shadow: false });
  }
  put(o.lower, cur, a1, 0, sp);
  for (const b of bs) {
    if (b.type === 'open') continue;
    const po = { hint: 'hull' as const, material: latticeMat(), keepUV: true, shadow: false, ry };
    if (axis === 'x') k.mesh('glow_gold_soft', tympGeo(b.w), b.c, sp, cross, po);
    else k.mesh('glow_gold_soft', tympGeo(b.w), cross, sp, b.c, po);
  }
  if (o.glow) {
    const face = cross + (o.glow * t) / 2;
    const po = { hint: 'box' as const, solid: false, shadow: false, ry };
    if (axis === 'x') k.mesh('glow_gold', bandGeo(rel), a0, sp, face + (o.glow > 0 ? -0.005 : -0.015), po);
    else k.mesh('glow_gold', bandGeo(rel), face + (o.glow > 0 ? 0.015 : 0.005), sp, a0, po);
  }
}

/** n evenly spaced bay centres between a and b. */
const even = (a: number, b: number, n: number) => Array.from({ length: n }, (_, i) => a + ((i + 0.5) * (b - a)) / n);
const bay = (cs: number[], types: BayType[]): Bay[] => cs.map((c, i) => ({ c, type: types[i % types.length] }));

// ------------------------------------------------------------------ market pieces
/** Lean-to stall against a wall: counter, sloping fabric awning on two poles, valance, a few goods. (nx,nz) points into the room. */
function wallStall(k: Kit, x: number, z: number, nx: number, nz: number, fabric: string, w = 3.2) {
  const ry = Math.atan2(nx, nz);
  const tx = nz, tz = -nx; // along the wall
  counter(k, x + nx * 1.6, F, z + nz * 1.6, w, ry, 'wood', 'wood_dark');
  const drop = 0.8, out = 2.25, a = Math.atan(drop / out);
  k.box(fabric, w + 0.5, 0.06, Math.hypot(drop, out), x + nx * (out / 2 + 0.02), 3.2, z + nz * (out / 2 + 0.02), { ry, rx: a });
  k.box(fabric, w + 0.5, 0.32, 0.05, x + nx * (out + 0.02), 3.2 - drop / 2 - 0.15, z + nz * (out + 0.02), { ry });
  for (const s of [-1, 1]) {
    const px = x + nx * 1.85 + tx * s * (w / 2 - 0.12), pz = z + nz * 1.85 + tz * s * (w / 2 - 0.12);
    k.cyl('wood_dark', 0.045, 1.72, px, F + 1.05 + 0.86, pz, { seg: 6 });
  }
  k.cyl('fabric_gold', 0.26, 0.22, x + nx * 1.6 + tx * 0.8, F + 1.17, z + nz * 1.6 + tz * 0.8, { seg: 8, rTop: 0.3 });
  k.box('wood', 0.6, 0.3, 0.45, x + nx * 1.6 - tx * 0.7, F + 1.21, z + nz * 1.6 - tz * 0.7, { ry: ry + 0.2 });
}

/** Free-standing court stall: counter under a pitched fabric roof on four poles. Front faces ry. */
function courtStall(k: Kit, x: number, z: number, ry: number, fabric: string) {
  const c = Math.cos(ry), s = Math.sin(ry);
  const at = (lx: number, lz: number): [number, number] => [x + lx * c + lz * s, z - lx * s + lz * c];
  counter(k, x, F, z, 3.4, ry, 'wood', 'wood_dark');
  const a = Math.atan(0.5 / 2.6);
  const [rx0, rz0] = at(0, -0.5);
  k.box(fabric, 4.0, 0.06, Math.hypot(0.5, 2.6), rx0, 3.05, rz0, { ry, rx: a });
  const [vx, vz] = at(0, 0.8);
  k.box(fabric, 4.0, 0.3, 0.05, vx, 2.66, vz, { ry });
  for (const sx of [-1.85, 1.85]) {
    const [bx, bz] = at(sx, -1.7), [fx, fz] = at(sx, 0.7);
    k.cyl('wood_dark', 0.05, 3.2 - F, bx, (3.2 + F) / 2, bz, { seg: 6 });
    k.cyl('wood_dark', 0.05, 2.76 - F, fx, (2.76 + F) / 2, fz, { seg: 6 });
  }
  const [g1x, g1z] = at(-0.9, 0), [g2x, g2z] = at(0.8, 0.02);
  k.cyl('fabric_green', 0.28, 0.22, g1x, F + 1.17, g1z, { seg: 8, rTop: 0.32 });
  k.box('wood', 0.7, 0.28, 0.45, g2x, F + 1.2, g2z, { ry: ry - 0.15 });
}

/** Hanging lantern under a cable at height y. */
function lantern(k: Kit, x: number, y: number, z: number, lit: boolean) {
  k.cyl('brass', 0.2, 0.16, x, y - 0.1, z, { rTop: 0.05, seg: 8 });
  k.cyl('glow_warm', 0.14, 0.34, x, y - 0.35, z, { seg: 8 });
  if (lit) k.light(x, y - 0.8, z, 'interior', 0xffc46a, 0.8, 11);
}

export const build: Builder = (k) => {
  const E = 0.02;
  // ------------------------------------------------------------------ floors
  k.slab('paving', -AX, 0, AZB, AX * 2, F, AZF - AZB); // open courtyard
  k.slab('tiles_dark', -OX + E, 0, -OZ + E, OX - AX - E, F, OZ + AZF - E); // west gallery
  k.slab('tiles_dark', AX, 0, -OZ + E, OX - AX - E, F, 2 * OZ - 2 * E); // east gallery
  k.slab('tiles_dark', -AX, 0, AZF, 2 * AX, F, OZ - AZF - E); // front gallery
  k.slab('concrete', -AX, 0, -OZ + E, 2 * AX, F, OZ + AZB - E); // storeroom
  k.slab('tiles_dark', TX0 + E, 0, TZ0, TX1 - TX0 - E, F, TZ1 - TZ0 - E); // tower
  k.slab('marble_green', -2, 0, OZ - E, 4, F, 0.8); // gate thresholds
  for (const s of [-1, 1]) k.slab('marble_green', s > 0 ? OX - E : -OX - 0.6 + E, 0, GZ - 1.7, 0.6, F, 3.4);

  // ------------------------------------------------------------------ roof terrace over the galleries
  k.slab('concrete', -AX, CU, AZF - 0.1, OX - WT + AX, RT - CU, OZ - WT - AZF + 0.1); // front
  k.slab('concrete', AX - 0.1, CU, AZB + 0.1, OX - WT - AX + 0.1, RT - CU, AZF - AZB - 0.2); // east
  k.slab('concrete', -OX + WT, CU, AZB + 0.1, OX - WT - AX + 0.1, RT - CU, AZF - AZB - 0.1); // west
  k.slab('concrete', -OX + WT, CU, -OZ + WT, 2 * (OX - WT), RT - CU, OZ - WT + AZB + 0.1); // back
  // courtyard-side parapets
  const pz0 = AZB + 0.1, pz1 = AZF - 0.1, px = AX - 0.1;
  k.slab('plaster_cream', -AX, RT, pz1, AX + px + 0.3, PT - RT, 0.3);
  k.slab('plaster_cream', -px - 0.3, RT, pz0 - 0.3, 2 * px + 0.6, PT - RT, 0.3);
  k.slab('plaster_cream', px, RT, pz0, 0.3, PT - RT, pz1 - pz0);
  k.slab('plaster_cream', -px - 0.3, RT, pz0, 0.3, PT - RT, AZF - pz0);
  k.box('glow_gold', AX + px, 0.07, 0.02, (px - AX) / 2, PT - 0.14, pz1 - 0.011, DECAL);
  k.box('glow_gold', 2 * px, 0.07, 0.02, 0, PT - 0.14, pz0 + 0.011, DECAL);
  for (const s of [-1, 1]) k.box('glow_gold', 0.02, 0.07, pz1 - pz0, s * (px - 0.011), PT - 0.14, (pz0 + pz1) / 2, DECAL);

  // ------------------------------------------------------------------ courtyard arcades
  const arc: RunOpts = { t: AT, lower: 'plaster_cream', upper: 'plaster_cream', top: CU };
  const fx = [-11.1, -7.4, -3.7, 0, 3.7, 7.4, 11.1];
  const sz = Array.from({ length: 8 }, (_, i) => AZB + 2.3 + i * 3.7);
  archRun(k, 'x', -AX, AX + AT, AZF + AT / 2, bay(fx, ['open']), { ...arc, glow: -1 });
  archRun(k, 'z', AZB, AZF, AX + AT / 2, bay(sz, ['open']), { ...arc, glow: -1 });
  archRun(k, 'z', AZB, AZF, -AX - AT / 2, bay(sz, ['open']), { ...arc, glow: 1 });
  // storeroom front: doors, blind bays with fanlights, a gold-glazed bay in front of the cache
  archRun(k, 'x', -OX + WT, OX - WT, AZB - AT / 2, [
    { c: -16.75, type: 'open' }, { c: -11.1, type: 'fan' }, { c: -7.4, type: 'open' }, { c: -3.7, type: 'fan' }, { c: 0, type: 'glass' },
    { c: 3.7, type: 'fan' }, { c: 7.4, type: 'open' }, { c: 11.1, type: 'fan' }, { c: 16.75, type: 'open' },
  ], { ...arc, lower: 'brick', glow: 1 });

  // ------------------------------------------------------------------ outer walls
  const wall: RunOpts = { t: WT, lower: 'brick', upper: 'plaster_cream', top: PT, merlons: true };
  const xo = OX - WT / 2, zo = OZ - WT / 2;
  const sideN = even(-OZ + 1.2, GZ - 3.3, 4), sideS = even(GZ + 3.3, OZ - 1.2, 3);
  archRun(k, 'z', -OZ, GZ - 3.3, xo, bay(sideN, ['fan', 'window', 'fan', 'window']), { ...wall, glow: 1 });
  archRun(k, 'z', GZ + 3.3, OZ, xo, bay(sideS, ['window', 'fan', 'window']), { ...wall, glow: 1 });
  archRun(k, 'z', -OZ, GZ - 3.3, -xo, bay(sideN, ['fan', 'window', 'fan', 'window']), { ...wall, glow: -1 });
  archRun(k, 'z', GZ + 3.3, TZ0, -xo, bay(even(GZ + 3.3, TZ0, 2), ['fan', 'window']), { ...wall, glow: -1 });
  archRun(k, 'x', TX1, -4.5, zo, bay(even(TX1, -4.5, 2), ['window', 'fan']), { ...wall, glow: 1 });
  archRun(k, 'x', 4.5, OX - WT, zo, bay(even(4.5, OX - 1.2, 3), ['window', 'fan', 'window']), { ...wall, glow: 1 });
  const bk = even(-OX + 1.2, OX - 1.2, 8);
  archRun(k, 'x', -OX + WT, OX - WT, -zo, bay(bk, ['window', 'fan', 'fan', 'fan', 'fan', 'fan', 'open', 'fan']), { ...wall, glow: -1 });
  const backDoor = bk[6];
  // corner bastions
  for (const [sx, szn] of [[1, 1], [1, -1], [-1, -1]]) {
    k.box('brick', 1.5, 6.5, 1.5, sx * (OX - 0.55), 3.25, szn * (OZ - 0.55));
    k.box('brass', 1.66, 0.12, 1.66, sx * (OX - 0.55), 6.56, szn * (OZ - 0.55));
    k.box('glow_gold', 1.1, 0.02, 1.1, sx * (OX - 0.55), 6.631, szn * (OZ - 0.55), DECAL);
  }
  // roofline glow under the merlons
  k.box('glow_gold', 0.02, 0.07, 2 * OZ - 3, OX + 0.011, PT - 0.25, 0, DECAL);
  k.box('glow_gold', 0.02, 0.07, OZ + TZ0 - 1.5, -OX - 0.011, PT - 0.25, (TZ0 - OZ + 1.5) / 2, DECAL);
  k.box('glow_gold', 2 * OX - 3, 0.07, 0.02, 0, PT - 0.25, -OZ - 0.011, DECAL);
  k.box('glow_gold', OX - 1.5 - 4.5, 0.07, 0.02, (OX - 1.5 + 4.5) / 2, PT - 0.25, OZ + 0.011, DECAL);
  k.box('glow_gold', -4.5 - TX1, 0.07, 0.02, (TX1 - 4.5) / 2, PT - 0.25, OZ + 0.011, DECAL);

  // ------------------------------------------------------------------ gates
  const GT = 8.6, SGT = 7.2;
  archRun(k, 'x', -4.5, 4.5, OZ + 0.15, [{ c: 0, type: 'gate', w: 4 }], { t: 1.3, lower: 'brick', upper: 'plaster_green', top: GT, spring: 3.3, glow: 1 });
  k.box('brass', 9.3, 0.16, 1.6, 0, GT + 0.08, OZ + 0.15);
  k.box('glow_gold', 9.3, 0.06, 0.02, 0, GT + 0.08, OZ + 0.961, DECAL);
  for (const s of [-1, 1]) {
    k.box('glow_gold', 0.1, 2.5, 0.02, s * 3.25, 1.75, OZ + 0.811, DECAL);
    wallLamp(k, s * 3.25, 3.5, OZ + 0.8, 0, 1);
    // side gates
    archRun(k, 'z', GZ - 3.3, GZ + 3.3, s * (OX + 0.05), [{ c: GZ, type: 'gate', w: 3.4 }], { t: 1.1, lower: 'brick', upper: 'plaster_green', top: SGT, spring: 3.0, glow: s as 1 | -1 });
    k.box('brass', 1.4, 0.16, 6.9, s * (OX + 0.05), SGT + 0.08, GZ);
    k.box('glow_gold', 0.02, 0.06, 6.9, s * (OX + 0.761), SGT + 0.08, GZ, DECAL);
    wallLamp(k, s * (OX + 0.6), 3.3, GZ - 2.5, s, 0);
  }
  wallLamp(k, backDoor + 2.4, 3.3, -OZ, 0, -1);

  // ------------------------------------------------------------------ lookout tower
  const ix0 = TX0 + TW, ix1 = TX1 - TW, iz0 = TZ0 + TW, iz1 = TZ1 - TW;
  const NF = { frame: false as const };
  const stage = (mat: string, y0: number, h: number, low: boolean) => {
    const up = low ? { sill: RT, h: 2.5 } : { sill: 0, h: RT + 2.5 - y0 };
    k.wall(mat, TX0, TZ1 - TW / 2, TX1, TZ1 - TW / 2, y0, h, { t: TW });
    k.wall(mat, TX0, TZ0 + TW / 2, TX1, TZ0 + TW / 2, y0, h, { t: TW, openings: [...(low ? [{ at: 3.8, w: 2.4, h: F + 2.6, ...NF }] : []), { at: ix1 - SW / 2 - TX0, w: SW, ...up, ...NF }] });
    k.wall(mat, TX1 - TW / 2, iz0, TX1 - TW / 2, iz1, y0, h, { t: TW, openings: [{ at: SW / 2, w: SW, ...up, ...NF }] });
    k.wall(mat, TX0 + TW / 2, iz0, TX0 + TW / 2, iz1, y0, h, { t: TW, openings: low ? [{ at: 3.4, w: 2.4, h: F + 2.6, ...NF }] : [] });
  };
  stage('brick', 0, PT, true);
  stage('plaster_cream', PT, TPAR - PT, false);
  // wrap-around stair: four flights round a solid core
  const cx0 = ix0 + SW, cx1 = ix1 - SW, cz0 = iz0 + SW, cz1 = iz1 - SW;
  k.slab('plaster_cream', cx0, F, cz0, cx1 - cx0, TP - 0.25 - F, cz1 - cz0);
  k.stairs('wood_dark', cx0, F, iz1 - SW / 2, SW, RISE, RUN, 0);
  k.stairs('wood_dark', ix1 - SW / 2, L1, cz1, SW, RISE, RUN, HP);
  k.stairs('wood_dark', cx1, L2, iz0 + SW / 2, SW, RISE, RUN, Math.PI);
  k.stairs('wood_dark', ix0 + SW / 2, L3, cz0, SW, RISE, RUN, -HP);
  k.slab('wood', cx1, L1 - 0.25, cz1, SW, 0.25, SW);
  k.slab('wood', cx1, L2 - 0.25, iz0, SW, 0.25, SW);
  k.slab('wood', ix0, L3 - 0.25, iz0, SW, 0.25, SW);
  // top platform (open over the last flight) and its guard wall
  k.slab('wood', cx0, TP - 0.25, iz0, ix1 - cx0, 0.25, iz1 - iz0);
  k.slab('wood', ix0, TP - 0.25, cz1, SW, 0.25, SW);
  k.slab('plaster_cream', cx0, TP, iz0, 0.2, 1.0, cz1 - iz0);
  // canopy
  for (const x of [TX0 + 0.3, TX1 - 0.3]) for (const z of [TZ0 + 0.3, TZ1 - 0.3]) k.box('plaster_cream', 0.6, TC - TPAR, 0.6, x, (TC + TPAR) / 2, z);
  const tcx = (TX0 + TX1) / 2, tcz = (TZ0 + TZ1) / 2;
  k.box('plaster_green', 8.1, 0.25, 8.1, tcx, TC + 0.125, tcz);
  k.cyl('metal_green', 8.1 / Math.SQRT2, 1.0, tcx, TC + 0.75, tcz, { rTop: 0.25, seg: 4, ry: Math.PI / 4 });
  k.cyl('brass', 0.12, 0.5, tcx, TC + 1.5, tcz, { seg: 6 });
  k.cyl('glow_gold', 0.2, 0.2, tcx, TC + 1.85, tcz, { seg: 8 });
  k.light(tcx, TC + 1.2, tcz, 'accent', 0xffc46a, 1.4, 20);
  for (const s of [-1, 1]) {
    k.box('glow_gold', 8.1, 0.08, 0.02, tcx, TC + 0.125, tcz + s * 4.061, DECAL);
    k.box('glow_gold', 0.02, 0.08, 8.1, tcx + s * 4.061, TC + 0.125, tcz, DECAL);
  }
  k.box('glow_gold', TX1 - TX0, 0.08, 0.02, tcx, PT + 0.1, TZ1 + 0.011, DECAL);
  k.box('glow_gold', 0.02, 0.08, TZ1 - TZ0, TX0 - 0.011, PT + 0.1, tcz, DECAL);
  pendant(k, tcx + 1, TC, tcz, 0.7);
  k.light(ix0 + 0.9, L3 + 1.6, cz0 - 0.9, 'interior', 0xffc46a, 0.7, 9);
  k.light(ix1 - 0.9, L1 + 1.8, cz1 + 0.9, 'interior', 0xffc46a, 0.7, 9);

  // ------------------------------------------------------------------ courtyard: pool, stalls, lantern lines
  k.cyl('marble', 3.0, 0.5, 0, F + 0.25, 0, { seg: 16 });
  k.cyl('glow_mint_soft', 2.6, 0.02, 0, F + 0.511, 0, { seg: 16, solid: false });
  k.mesh('brass', new THREE.TorusGeometry(2.8, 0.14, 6, 24), 0, F + 0.5, 0, { rx: HP });
  k.cyl('marble', 1.1, 0.45, 0, F + 0.725, 0, { seg: 12 });
  k.cyl('glow_gold_soft', 0.9, 0.02, 0, F + 0.961, 0, { seg: 12, solid: false });
  k.cyl('brass', 0.14, 0.5, 0, F + 1.2, 0, { seg: 8 });
  k.cyl('glow_gold', 0.22, 0.1, 0, F + 1.5, 0, { seg: 8 });
  k.light(0, 2.4, 0, 'accent', 0x8fe8c0, 0.9, 12);
  courtStall(k, -7.6, 8.2, HP, 'fabric_gold');
  courtStall(k, 7.6, 8.2, -HP, 'fabric_green');
  courtStall(k, -7.6, -8.4, HP, 'fabric_green');
  courtStall(k, 7.6, -8.4, -HP, 'fabric_gold');
  const zig: [number, number][] = [[-px, 12.4], [px, 6.2], [-px, 0], [px, -6.2], [-px, -12.4]];
  const cy = PT + 0.06;
  for (let i = 0; i < zig.length - 1; i++) {
    const [x0, z0] = zig[i], [x1, z1] = zig[i + 1];
    const len = Math.hypot(x1 - x0, z1 - z0);
    k.box('metal_trim', len, 0.04, 0.04, (x0 + x1) / 2, cy, (z0 + z1) / 2, { ry: Math.atan2(-(z1 - z0), x1 - x0) });
    for (let n = 1; n <= 4; n++) { const t = n / 5; lantern(k, x0 + (x1 - x0) * t, cy, z0 + (z1 - z0) * t, n % 2 === i % 2); }
  }

  // ------------------------------------------------------------------ galleries
  const wi = OX - WT; // inner face of the side walls
  wallStall(k, wi, sideN[2], -1, 0, 'fabric_gold');
  wallStall(k, wi, sideS[1], -1, 0, 'fabric_green');
  wallStall(k, -wi, sideN[2], 1, 0, 'fabric_green');
  wallStall(k, -wi, sideN[0] + 9.6, 1, 0, 'fabric_gold');
  wallStall(k, 11.65, OZ - WT, 0, -1, 'fabric_gold');
  for (const s of [-1, 1]) {
    for (const z of [-10, -1.5, 10]) pendant(k, s * 16.75, CU, z, 1.1);
  }
  for (const x of [-9, 5.5, 14.5]) pendant(k, x, CU, 18.75, 1.1);
  crateStack(k, -8.2, F, 20.3, 'pair', 0.2);
  shelf(k, 17.2, F, 21.2, 2.6, Math.PI, 'wood_dark');

  // ------------------------------------------------------------------ storeroom
  const sr = (-OZ + WT + AZB - AT) / 2; // storeroom centre line
  k.cache(0, F, -OZ + WT + 1.2, 0);
  k.box('glow_gold_soft', 3.2, 1.8, 0.02, 0, F + 1.5, -OZ + WT + 0.011, DECAL);
  shelf(k, -3.4, F, -20.1, 2.6, HP, 'wood_dark');
  shelf(k, 3.4, F, -20.1, 2.6, -HP, 'wood_dark');
  shelf(k, -7, F, -OZ + WT + 0.3, 3, 0, 'wood_dark');
  shelf(k, 6.6, F, -OZ + WT + 0.3, 3, 0, 'wood_dark');
  crateStack(k, -13.2, F, -20.2, 'pair', 0.15);
  crateStack(k, 17.4, F, -20.3, 'pair', 0.1);
  lockers(k, -OX + WT + 0.28, F, sr, 2.4, HP);
  table(k, -11.5, F, -17.2, 2.4, 1.0, 0, 'wood_dark');
  ceilingLight(k, -12, CU, sr, 2.4, 0);
  ceilingLight(k, 0, CU, sr + 0.6, 2.4, 0);
  ceilingLight(k, 12, CU, sr, 2.4, 0);

  // ------------------------------------------------------------------ loot
  k.lootAt(-9.5, F + 0.3, -18.6, 1);
  k.lootAt(9.5, F + 0.3, -18.6, 1);
  k.lootAt(16.7, F + 0.3, -4.5, 1);
  k.lootAt(-16.7, F + 0.3, 8, 1);
  k.lootAt(7.5, F + 0.3, 18.7, 1);
  k.lootAt(4.6, F + 0.3, 3.6, 1);
  k.lootAt(16.5, RT + 0.3, -9, 1);
  k.lootAt(-15.6, TP + 0.3, 19.2, 1);

  return {
    kit: k,
    doors: [[0, 0, OZ + 2.1], [OX + 1.9, 0, GZ], [-OX - 1.9, 0, GZ], [backDoor, 0, -OZ - 1.3], [TX0 - 1.3, 0, iz0 + 3.4]],
    signs: [{ x: 0, y: 7.3, z: OZ + 0.97, yaw: 0, width: 8 }, { x: OX + 0.77, y: 6.15, z: GZ, yaw: HP, width: 4.8 }],
    props: [
      // forecourt
      { name: 'planter', x: -6.2, z: 25 }, { name: 'planter', x: 6.2, z: 25 },
      { name: 'lamp', x: -10, z: 28, ry: Math.PI }, { name: 'lamp', x: 12, z: 28, ry: Math.PI },
      { name: 'bench', x: 11.5, z: 24, ry: Math.PI }, { name: 'palm', x: 17.5, z: 26.5 }, { name: 'kiosk', x: -9, z: 25.5, ry: 0 },
      // street sides
      { name: 'crate', x: 23.6, z: -6.5, ry: 0.3 }, { name: 'barrel', x: 23.2, z: -8 }, { name: 'palm', x: 24.5, z: 13 },
      { name: 'pallets', x: -23.6, z: -8, ry: 0.2 }, { name: 'shrub', x: -24, z: 9 },
      // rear loading yard
      { name: 'containerGold', x: -7, z: -27, ry: 0 }, { name: 'crateTall', x: 17, z: -24.6, ry: 0.2 },
    ],
    hx: 21, hz: 23, height: 13,
  };
};
