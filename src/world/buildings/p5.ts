import type { Builder } from '../buildings';
import type { Kit, PartOpts } from '../kit';
import { PAL } from '../materials';
import { ceilingLight, counter, crateStack, desk, lockers, plant, screenWall, serverRack, shelf, sofa, table, wallLamp } from '../furnish';

/**
 * Project 5 — "Concrete lab". Brutalist research block: a dark ground plinth of labs around a containment
 * core, and a heavier upper block that slides forward over the entry undercroft on four thick piers.
 * Ribbon windows behind deep concrete fins, an external stair up the back to a terrace, a second flight to
 * the parapeted roof. Local +Z is the front.
 */
const F0 = 0.16; // ground floor top
const C0 = 4.6; // ground ceiling underside
const F1 = 4.9; // upper floor / terrace top
const C1 = 9.2; // upper ceiling underside
const R1 = 9.5; // roof top
const DOOR = 3.2; // door head: high enough that a jumping player never meets the lintel

const DECAL: PartOpts = { solid: false };
const off = (cx: number, cz: number, ry: number, lx: number, lz: number): [number, number] =>
  [cx + lx * Math.cos(ry) + lz * Math.sin(ry), cz - lx * Math.sin(ry) + lz * Math.cos(ry)];

/** Frameless glass block filling a wall opening through (almost) the whole wall depth: no sill ledge to stand on. */
function pane(k: Kit, axis: 'x' | 'z', along: number, across: number, w: number, y: number, h: number, t: number) {
  if (axis === 'x') k.box('glass', w, h, t - 0.06, along, y + h / 2, across, { shadow: false });
  else k.box('glass', t - 0.06, h, w, across, y + h / 2, along, { shadow: false });
}

/** Glazed lab partition: concrete kerb + header, glass between steel jamb posts, glowing heads over the door gaps. */
function glassWall(k: Kit, x1: number, z1: number, x2: number, z2: number, y0: number, h: number, gaps: [number, number][], accent = 'glow_gold') {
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
    for (const s of [-1, 1]) put(accent, at - w / 2, at + w / 2, gh + 0.12, gh + 0.22, 0.02, s * 0.131, DECAL);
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

/** Island lab bench: waist-high cover with a low glowing instrument and mint toe-kick lines. */
function labBench(k: Kit, x: number, y: number, z: number, len: number, ry = 0, top = 'marble', glowMat = 'glow_mint_soft') {
  k.box('metal_dark', len, 0.86, 0.9, x, y + 0.43, z, { ry });
  k.box(top, len + 0.1, 0.06, 1.0, x, y + 0.89, z, { ry });
  for (const s of [-1, 1]) {
    const [px, pz] = off(x, z, ry, 0, s * 0.457);
    k.box(glowMat, len - 0.3, 0.06, 0.012, px, y + 0.14, pz, { ry, ...DECAL });
  }
  const [ix, iz] = off(x, z, ry, -len * 0.24, 0);
  k.box('glow_mint_soft', 0.9, 0.24, 0.5, ix, y + 1.04, iz, { ry });
}

/** Specimen tube: glowing mint column in a glass sleeve. */
function tube(k: Kit, x: number, y: number, z: number) {
  k.cyl('metal_dark', 0.5, 0.3, x, y + 0.15, z, { seg: 12 });
  k.cyl('glow_mint_soft', 0.26, 2.1, x, y + 1.35, z, { seg: 10 });
  k.cyl('glass', 0.42, 2.1, x, y + 1.35, z, { seg: 12, shadow: false });
  k.cyl('metal_dark', 0.5, 0.26, x, y + 2.53, z, { seg: 12 });
}

export const build: Builder = (k) => {
  const H0 = C0 - F0;
  const H1 = C1 - F1;
  const NF = { frame: false as const };

  // ------------------------------------------------------------------ slabs
  k.slab('tiles_dark', -17, 0, -20, 24, F0, 32);
  k.slab('tiles_dark', 7, 0, -20, 10, F0, 20);
  k.slab('tiles', 7, 0, 0, 10, F0, 12); // clean room
  k.slab('concrete', -19.5, 0, 12, 39, F0, 9.5); // undercroft plinth
  k.slab('concrete', -17, C0, -20, 34, 0.3, 8); // terrace
  k.slab('concrete', -19, C0, -12, 38, 0.3, 33); // upper floor
  k.slab('concrete', -19.3, C1, -12, 38.6, 0.3, 33.3); // roof

  // ------------------------------------------------------------------ ground block shell
  k.room('concrete_dark', -17, -20, 17, 12, F0, H0, {
    s: [{ at: 17, w: 4.4, h: DOOR, frame: 'brass' }, { at: 5.5, w: 8, sill: 0.9, h: 2.5, ...NF }, { at: 28.5, w: 8, sill: 0.9, h: 2.5, ...NF }],
    n: [{ at: 7, w: 2.8, h: DOOR, ...NF }],
    w: [{ at: 15.6, w: 2.8, h: DOOR, ...NF }, { at: 24.6, w: 8, sill: 1.4, h: 1.5, ...NF }, { at: 4.6, w: 5, sill: 1.4, h: 1.5, ...NF }],
    e: [{ at: 13.6, w: 2.8, h: DOOR, ...NF }, { at: 25.6, w: 8, sill: 1.4, h: 1.5, ...NF }, { at: 4.6, w: 5, sill: 1.4, h: 1.5, ...NF }],
  }, { t: 0.4 });
  pane(k, 'x', -11.5, 11.8, 8, F0 + 0.9, 2.5, 0.4);
  pane(k, 'x', 11.5, 11.8, 8, F0 + 0.9, 2.5, 0.4);
  for (const s of [-1, 1]) {
    pane(k, 'z', s < 0 ? 5 : 6, s * 16.8, 8, F0 + 1.4, 1.5, 0.4);
    pane(k, 'z', -15, s * 16.8, 5, F0 + 1.4, 1.5, 0.4);
  }
  // gold heads over the four doors
  k.box('glow_gold', 4.4, 0.1, 0.02, 0, F0 + DOOR + 0.3, 12.011, DECAL);
  k.box('glow_gold', 2.8, 0.1, 0.02, -10, F0 + DOOR + 0.2, -20.011, DECAL);
  k.box('glow_gold', 0.02, 0.1, 2.8, -17.011, F0 + DOOR + 0.2, -4, DECAL);
  k.box('glow_gold', 0.02, 0.1, 2.8, 17.011, F0 + DOOR + 0.2, -6, DECAL);
  wallLamp(k, -3.6, 3.9, 12, 0, 1);
  wallLamp(k, 3.6, 3.9, 12, 0, 1);
  wallLamp(k, -12.4, 3.9, -20, 0, -1);
  wallLamp(k, -17, 3.9, -1.6, -1, 0);
  wallLamp(k, 17, 3.9, -3.6, 1, 0);

  // ------------------------------------------------------------------ undercroft: piers, edge beam, soffit lines
  for (const x of [-16.5, -5.5, 5.5, 16.5]) {
    k.box('concrete', 1.8, H0, 1.8, x, F0 + H0 / 2, 19.6);
    k.box('glow_gold', 1.0, 0.08, 0.02, x, 1.3, 20.511, DECAL);
  }
  k.box('concrete', 38, 0.8, 0.6, 0, C0 - 0.4, 20.7);
  k.box('glow_gold', 37, 0.02, 0.14, 0, C0 - 0.811, 20.7, DECAL);
  for (const x of [-11, 0, 11]) k.box('glow_warm', 0.16, 0.02, 7, x, C0 - 0.011, 16.2, DECAL);
  for (const s of [-1, 1]) k.box('glow_gold_soft', 0.3, 0.02, 22, s * 18, C0 - 0.011, 0, DECAL);

  // ------------------------------------------------------------------ upper block shell: ribbons + fins
  k.room('concrete', -19, -12, 19, 21, F1, H1, {
    s: [{ at: 6.75, w: 11.5, sill: 1.3, h: 1.8, ...NF }, { at: 31.25, w: 11.5, sill: 1.3, h: 1.8, ...NF }],
    n: [{ at: 19, w: 3, h: DOOR, frame: 'brass' }, { at: 29, w: 2.6, h: DOOR, ...NF }, { at: 34.5, w: 4, sill: 1.3, h: 1.8, ...NF }],
    w: [{ at: 16.6, w: 28, sill: 1.3, h: 1.8, ...NF }],
    e: [{ at: 16.6, w: 28, sill: 1.3, h: 1.8, ...NF }],
  }, { t: 0.4 });
  pane(k, 'x', -12.25, 20.8, 11.5, F1 + 1.3, 1.8, 0.4);
  pane(k, 'x', 12.25, 20.8, 11.5, F1 + 1.3, 1.8, 0.4);
  pane(k, 'x', 15.5, -11.8, 4, F1 + 1.3, 1.8, 0.4);
  pane(k, 'z', 5, -18.8, 28, F1 + 1.3, 1.8, 0.4);
  pane(k, 'z', 5, 18.8, 28, F1 + 1.3, 1.8, 0.4);
  for (const s of [-1, 1]) {
    for (const x of [6.8, 9.6, 12.4, 15.2, 18.0]) k.box('concrete_dark', 0.35, 5.2, 1.2, s * x, F1 + 2.3, 21.6);
    for (let z = -9; z <= 19.1; z += 5.6) k.box('concrete_dark', 1.0, 5.2, 0.35, s * 19.5, F1 + 2.3, z);
  }
  // sign monolith between the two front ribbons
  k.box('concrete', 12.6, 4.9, 0.5, 0, F1 + 2.35, 21.25);
  k.box('glow_gold', 12.0, 0.08, 0.02, 0, F1 + 0.15, 21.511, DECAL);
  // lit coves behind the ribbon heads (read from the street through the glazing)
  k.box('glow_warm', 11, 0.02, 0.4, -12.25, C1 - 0.011, 19.4, DECAL);
  k.box('glow_warm', 11, 0.02, 0.4, 12.25, C1 - 0.011, 19.4, DECAL);
  for (const s of [-1, 1]) k.box('glow_warm', 0.4, 0.02, 27, s * 17.4, C1 - 0.011, 5, DECAL);
  // terrace doors
  k.box('glow_gold', 3, 0.1, 0.02, 0, F1 + DOOR + 0.3, -12.011, DECAL);
  k.box('glow_gold', 2.6, 0.1, 0.02, 10, F1 + DOOR + 0.2, -12.011, DECAL);
  wallLamp(k, 5, F1 + 3.8, -12, 0, -1);

  // ------------------------------------------------------------------ roof: parapet, service core, monitors
  k.room('concrete', -19.3, -12, 19.3, 21.3, R1, 0.9, { n: [{ at: 10.5, w: 2.4, h: 0.9, frame: false }] }, { t: 0.4 });
  k.box('glow_gold', 38.6, 0.08, 0.02, 0, R1 + 0.62, 21.311, DECAL);
  k.box('glow_gold', 0.02, 0.08, 33.3, -19.311, R1 + 0.62, 4.65, DECAL);
  k.box('glow_gold', 0.02, 0.08, 33.3, 19.311, R1 + 0.62, 4.65, DECAL);
  k.box('glow_gold', 26, 0.08, 0.02, 6.3, R1 + 0.62, -12.011, DECAL);
  k.box('concrete', 7, 3.2, 5, 11, R1 + 1.6, -6.5);
  k.box('concrete_dark', 7.4, 0.3, 5.4, 11, R1 + 3.35, -6.5);
  k.box('glow_gold', 0.14, 2.4, 0.02, 9, R1 + 1.5, -3.989, DECAL);
  k.box('glow_gold', 0.14, 2.4, 0.02, 13, R1 + 1.5, -3.989, DECAL);
  k.box('glow_gold', 0.02, 2.4, 0.14, 7.489, R1 + 1.5, -6.5, DECAL);
  k.box('glow_gold', 5, 0.1, 0.02, 11, R1 + 2.9, -9.011, DECAL);
  k.box('concrete_dark', 6, 1.3, 3.4, -11, R1 + 0.65, 12);
  k.box('glow_mint_soft', 5.2, 0.02, 2.6, -11, R1 + 1.311, 12, DECAL);
  // long skylight spine + gold gutter lines inside the parapet (the roof reads from the air)
  k.box('concrete_dark', 3, 1.0, 22, 2, R1 + 0.5, 8);
  k.box('glow_warm', 1.6, 0.02, 20.6, 2, R1 + 1.011, 8, DECAL);
  k.box('glow_gold', 37, 0.02, 0.12, 0, R1 + 0.011, 20.7, DECAL);
  k.box('glow_gold', 0.12, 0.02, 31.6, -18.7, R1 + 0.011, 4.65, DECAL);
  k.box('glow_gold', 0.12, 0.02, 31.6, 18.7, R1 + 0.011, 4.65, DECAL);

  // ------------------------------------------------------------------ external stairs
  // flight 1: yard -> terrace, along the back wall
  k.stairs('concrete', 10.2, 0, -21.1, 2.2, F1, 7.5, Math.PI);
  k.slab('concrete', 0.5, C0, -22.2, 2.2, 0.3, 2.2);
  k.box('concrete', 0.4, C0, 2.2, 0.7, C0 / 2, -21.1);
  const l1 = Math.hypot(7.5, F1), a1 = Math.atan(F1 / 7.5);
  k.box('concrete_dark', l1, 1.5, 0.2, 6.45, F1 / 2 + 0.45, -22.3, { rz: -a1 });
  k.box('glow_gold', l1 - 0.8, 0.05, 0.02, 6.45, F1 / 2 + 0.95, -22.189, { rz: -a1, ...DECAL });
  k.box('concrete_dark', 2.6, 1.1, 0.2, 1.5, F1 + 0.55, -22.3);
  k.box('concrete_dark', 0.2, 1.1, 2.4, 0.4, F1 + 0.55, -21.2);
  // terrace parapet
  k.box('concrete_dark', 0.3, 1.1, 8, -16.85, F1 + 0.55, -16);
  k.box('concrete_dark', 0.3, 1.1, 8, 16.85, F1 + 0.55, -16);
  k.box('concrete_dark', 17.2, 1.1, 0.3, -8.1, F1 + 0.55, -19.85);
  k.box('concrete_dark', 14.0, 1.1, 0.3, 9.7, F1 + 0.55, -19.85);
  k.box('glow_gold_soft', 17, 0.06, 0.02, -8.1, F1 + 0.8, -19.689, DECAL);
  k.box('glow_gold_soft', 13.8, 0.06, 0.02, 9.7, F1 + 0.8, -19.689, DECAL);
  // flight 2: terrace -> roof, against the upper block
  const rise2 = R1 - F1;
  k.stairs('concrete', -16.5, F1, -13.1, 2.2, rise2, 6.5, 0);
  k.slab('concrete', -10, C1, -14.2, 2.4, 0.3, 2.2);
  k.box('concrete', 0.4, C1 - F1, 2.2, -7.8, (C1 + F1) / 2, -13.1);
  const l2 = Math.hypot(6.5, rise2), a2 = Math.atan(rise2 / 6.5);
  k.box('concrete_dark', l2, 1.5, 0.2, -13.25, F1 + rise2 / 2 + 0.45, -14.3, { rz: a2 });
  k.box('glow_gold', l2 - 0.8, 0.05, 0.02, -13.25, F1 + rise2 / 2 + 0.95, -14.189, { rz: a2, ...DECAL });
  k.box('concrete_dark', 2.8, 1.1, 0.2, -8.8, R1 + 0.55, -14.3);
  k.box('concrete_dark', 0.2, 1.1, 2.4, -7.5, R1 + 0.55, -13.2);

  // ------------------------------------------------------------------ ground floor partitions
  glassWall(k, -7, -10, -7, 11.6, F0, H0, [[4, 2.6], [17, 2.6]]);
  glassWall(k, 7, -10, 7, 11.6, F0, H0, [[5, 2.6], [16, 2.6]], 'glow_mint');
  k.wall('concrete', 7.03, 0, 16.6, 0, F0, H0, { t: 0.3 });
  k.wall('concrete', -16.6, -10, -7, -10, F0, H0, { t: 0.3, openings: [{ at: 4.6, w: 2.6, h: DOOR, ...NF }] });
  k.wall('concrete', 7, -10, 16.6, -10, F0, H0, { t: 0.3, openings: [{ at: 4, w: 2.6, h: DOOR, ...NF }] });
  // gold runway lines along the central hall
  for (const s of [-1, 1]) k.box('glow_gold_soft', 0.1, 0.012, 13, s * 6.6, F0 + 0.007, 5, DECAL);

  // containment core: thick shell, airlock doors front and back, slit windows on the flanks
  k.room('concrete', -4.5, -10, 4.5, -2, F0, H0, {
    s: [{ at: 4.5, w: 2.8, h: DOOR, frame: 'brass' }],
    n: [{ at: 4.5, w: 2.6, h: DOOR, frame: 'brass' }],
    w: [{ at: 3.4, w: 3.4, sill: 1.5, h: 1.0, ...NF }],
    e: [{ at: 3.4, w: 3.4, sill: 1.5, h: 1.0, ...NF }],
  }, { t: 0.6 });
  pane(k, 'z', -6, -4.2, 3.4, F0 + 1.5, 1.0, 0.6);
  pane(k, 'z', -6, 4.2, 3.4, F0 + 1.5, 1.0, 0.6);
  k.box('glow_mint', 3.4, 0.1, 0.02, 0, F0 + DOOR + 0.3, -1.989, DECAL);
  for (const s of [-1, 1]) k.box('glow_mint', 0.1, DOOR, 0.02, s * 1.68, F0 + DOOR / 2, -1.989, DECAL);
  k.box('glow_mint', 3.2, 0.1, 0.02, 0, F0 + DOOR + 0.3, -10.011, DECAL);
  k.box('paint_gold', 3.4, 0.012, 0.3, 0, F0 + 0.007, -1.5, DECAL);
  k.box('paint_gold', 3.4, 0.012, 0.3, 0, F0 + 0.007, -10.5, DECAL);
  k.cache(0, F0, -6, 0);
  k.box('glow_mint_soft', 2.2, 0.012, 1.8, 0, F0 + 0.007, -6, DECAL);
  tube(k, -2.9, F0, -8.5);
  tube(k, 2.9, F0, -8.5);
  ceilingLight(k, 0, C0, -6, 2.2, 0, PAL.mint, 1);
  k.box('glow_mint', 0.1, 0.02, 5.4, -3.2, C0 - 0.011, -6, DECAL);
  k.box('glow_mint', 0.1, 0.02, 5.4, 3.2, C0 - 0.011, -6, DECAL);

  // lobby
  counter(k, 0, F0, 6.2, 4.2, 0, 'marble', 'concrete_dark');
  sofa(k, -6.3, F0, 10, Math.PI / 2);
  plant(k, 6.1, F0, 10.6, 1.2);
  plant(k, -6.1, F0, 3.6, 1.1);
  ceilingLight(k, 0, C0, 8.6, 2.6, 0, PAL.gold, 1.2);
  ceilingLight(k, 0, C0, 1.4, 2.6, 0, PAL.gold, 1.2);

  // lab A (west)
  labBench(k, -12, F0, 5, 6.5, Math.PI / 2);
  labBench(k, -12, F0, -6.8, 3.6, Math.PI / 2);
  counter(k, -16.1, F0, 5.4, 7, Math.PI / 2, 'marble', 'metal_dark');
  desk(k, -9.4, F0, 10.6, Math.PI);
  shelf(k, -15, F0, -9.55, 2.4, 0);
  ceilingLight(k, -12, C0, 5, 2.4, Math.PI / 2);
  ceilingLight(k, -12, C0, -5.5, 2.0, Math.PI / 2);

  // clean room (east, front): pale floor, mint wash
  labBench(k, 11.8, F0, 3.6, 5.5, 0, 'chrome', 'glow_mint');
  labBench(k, 11.8, F0, 8.4, 5.5, 0, 'chrome', 'glow_mint');
  k.box('glow_mint_soft', 9.2, 2.6, 0.02, 11.8, F0 + 1.7, 0.161, DECAL);
  k.box('glow_mint_soft', 0.02, 0.9, 10.5, 16.589, F0 + 0.7, 5.8, DECAL);
  ceilingLight(k, 11.8, C0, 3.6, 2.6, 0, PAL.mint, 1.1);
  ceilingLight(k, 11.8, C0, 8.4, 2.6, 0, PAL.mint, 1.1);
  for (const x of [8.6, 15]) k.box('glow_mint', 0.12, 0.02, 10.5, x, C0 - 0.011, 6, DECAL);

  // analysis lab (east, rear)
  screenWall(k, 12, F0 + 1.0, -0.22, 6, 2.0, Math.PI, 'glow_mint_soft');
  desk(k, 9.8, F0, -3.4, Math.PI);
  desk(k, 12.6, F0, -3.4, Math.PI);
  for (const x of [14.3, 15.15, 16.0]) serverRack(k, x, F0, -9.3, 0);
  ceilingLight(k, 11.5, C0, -5.6, 2.2, 0);

  // rear service hall
  shelf(k, -3.2, F0, -19.3, 2.4, 0);
  shelf(k, 6, F0, -19.3, 2.4, 0);
  shelf(k, 8.6, F0, -19.3, 2.4, 0);
  lockers(k, -15.2, F0, -10.42, 2.4, Math.PI);
  crateStack(k, -3.2, F0, -14.2, 'pair', 0.2);
  crateStack(k, 13.2, F0, -15.2, 'pair', 1.4);
  for (let i = 0; i < 4; i++) k.cyl('metal_green', 0.22, 1.5, -16.0 + i * 0.5, F0 + 0.75, -19.2, { seg: 10 });
  ceilingLight(k, -9, C0, -15, 2.2, 0);
  ceilingLight(k, 9, C0, -15, 2.2, 0);

  // ------------------------------------------------------------------ upper lab
  glassWall(k, -18.6, 6, 18.6, 6, F1, H1, [[8.6, 2.8], [28.6, 2.8]]);
  labBench(k, -9, F1, -3.5, 6, 0);
  labBench(k, 9, F1, -3.5, 6, 0);
  labBench(k, 0, F1, 1.5, 5, 0, 'chrome');
  for (const x of [-13, 13]) desk(k, x, F1, 19.9, Math.PI);
  table(k, 0, F1, 13, 5, 1.6, 0, 'wood_dark');
  shelf(k, -3.4, F1, 20.3, 2.6, Math.PI);
  shelf(k, 3.4, F1, 20.3, 2.6, Math.PI);
  sofa(k, 15.5, F1, 8.2, 0);
  screenWall(k, -11, F1 + 1.1, -11.53, 6, 2.0, 0, 'glow_gold_soft');
  for (const x of [-6.5, 6.5]) for (const z of [-3.5 + 4.2, 13 + 3.5]) k.box('concrete_dark', 0.8, H1, 0.8, x, F1 + H1 / 2, z);
  plant(k, -17.6, F1, 7.2, 1.2);
  ceilingLight(k, -9, C1, -3.5, 2.4, 0);
  ceilingLight(k, 9, C1, -3.5, 2.4, 0);
  ceilingLight(k, -9, C1, 13, 2.4, 0);
  ceilingLight(k, 9, C1, 13, 2.4, 0);

  // ------------------------------------------------------------------ loot
  k.lootAt(-14.2, F0 + 0.3, 0.5, 1);
  k.lootAt(9.2, F0 + 0.3, 6, 1);
  k.lootAt(9, F0 + 0.3, -7.5, 1);
  k.lootAt(1, F0 + 0.3, -16.5, 1);
  k.lootAt(4.2, F0 + 0.3, 9.6, 1);
  k.lootAt(0, F1 + 0.3, 9.5, 1);
  k.lootAt(-14, F1 + 0.3, -8, 1);
  k.lootAt(-6, R1 + 0.3, 2, 1);

  return {
    kit: k,
    doors: [[0, F0, 13.4], [-10, 0, -21.4], [-18.4, 0, -4], [18.4, 0, -6]],
    signs: [{ x: 0, y: F1 + 2.5, z: 21.67, yaw: 0, width: 10 }],
    props: [
      // forecourt
      { name: 'planter', x: -11, z: 25.5 }, { name: 'planter', x: 11, z: 25.5 },
      { name: 'bollard', x: -4.5, z: 26 }, { name: 'bollard', x: -1.5, z: 26 }, { name: 'bollard', x: 1.5, z: 26 }, { name: 'bollard', x: 4.5, z: 26 },
      { name: 'bench', x: -20, z: 27, ry: 0.3 }, { name: 'palm', x: 23.5, z: 27 },
      // service yard behind
      { name: 'containerGrey', x: -19, z: -27, ry: Math.PI / 2 }, { name: 'pallets', x: -3, z: -25.5, ry: 0.2 },
      { name: 'crateTall', x: 15, z: -26 }, { name: 'dumpster', x: 23.5, z: -15, ry: Math.PI / 2 }, { name: 'barrel', x: 22.6, z: -10.5 },
      // roof plant
      { name: 'acUnit', x: -4, y: R1, z: -7 }, { name: 'acUnit', x: -1.5, y: R1, z: -7 },
    ],
    hx: 20, hz: 22.6, height: 13,
  };
};
