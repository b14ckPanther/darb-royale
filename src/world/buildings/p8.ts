import type { Builder } from '../buildings';
import type { Kit, PartOpts } from '../kit';
import { PAL } from '../materials';
import { ceilingLight, counter, crateStack, desk, lockers, pendant, screenWall, serverRack, sofa, table, wallLamp } from '../furnish';

/**
 * Project 8 — "Twin data vaults". Two dark corrugated monoliths, slipped past each other front-to-back, with a
 * service passage between them and a glazed skybridge across it at +5 m. Each vault is a double-height rack
 * hall under a gallery on the passage side; the galleries meet on the bridge. Vault A carries the control room,
 * vault B the caged strongroom (cache) behind a rack row. Vertical-lift blast doors stand open above every
 * main entrance; cooling fins glow mint down the outer flanks. Local +Z is the front.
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

/**
 * Vertical-lift blast door, open: guide rails either side of the opening and the leaf parked above it.
 * (cx, cz) = centre of the opening on the outer wall face, (nx, nz) = outward normal.
 */
function blastDoor(k: Kit, cx: number, cz: number, nx: number, nz: number, w: number, h: number) {
  const ax = nz !== 0;
  const part = (m: string, along: number, hh: number, depth: number, a: number, y: number, out: number, o: PartOpts = {}) =>
    k.box(m, ax ? along : depth, hh, ax ? depth : along, cx + (ax ? a : nx * out), y, cz + (ax ? nz * out : a), o);
  const top = F0 + h, railH = top + h + 0.1 - F0;
  for (const e of [-1, 1]) {
    part('metal_dark', 0.5, railH, 0.45, e * (w / 2 + 0.25), F0 + railH / 2, 0.225);
    part('glow_gold', 0.08, h - 0.4, 0.02, e * (w / 2 + 0.25), F0 + h / 2, 0.461, DECAL);
  }
  part('metal_green', w, h - 0.3, 0.3, 0, top + 0.25 + (h - 0.3) / 2, 0.15);
  part('paint_gold', w, 0.45, 0.02, 0, top + 0.6, 0.311, DECAL);
  part('glow_gold', w, 0.1, 0.02, 0, top + 0.12, 0.011, DECAL);
}

/** Bank of rack cabinets against a wall (one solid body, continuous status lights). Runs along Z. */
function rackBank(k: Kit, x: number, y: number, z: number, len: number, face: number) {
  k.box('metal_dark', 1.0, 2.2, len, x, y + 1.1, z);
  const fx = x + face * 0.506;
  k.box('glow_mint', 0.006, 0.03, len - 0.3, fx, y + 1.7, z, DECAL);
  k.box('glow_gold', 0.006, 0.03, len - 0.3, fx, y + 1.3, z, DECAL);
  k.box('glow_mint_soft', 0.006, 0.5, len - 0.3, fx, y + 0.7, z, DECAL);
}

/** Free-standing double-sided cabinet block (one body, status lights on both long faces). Runs along Z. */
function rackBlock(k: Kit, x: number, y: number, z: number, len: number) {
  k.box('metal_dark', 2.0, 2.2, len, x, y + 1.1, z);
  for (const f of [-1, 1]) {
    k.box('glow_mint', 0.006, 0.03, len - 0.3, x + f * 1.006, y + 1.7, z, DECAL);
    k.box('glow_gold', 0.006, 0.03, len - 0.3, x + f * 1.006, y + 1.3, z, DECAL);
    k.box('glow_mint_soft', 0.006, 0.5, len - 0.3, x + f * 1.006, y + 0.7, z, DECAL);
  }
}

function vault(k: Kit, s: number, zo: number, kind: 'A' | 'B') {
  const X = (u: number) => s * u, Z = (w: number) => zo + w;
  const pw = kind === 'A' ? -4.5 : 4.5; // passage door (the two are staggered along the passage)
  const M = 'corrugated_dark';
  const nf = { frame: false as const };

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
  blastDoor(k, X(12), Z(WF), 0, 1, 4.4, DH);
  blastDoor(k, X(UI), Z(pw), -s, 0, 4.4, DH);
  k.box('glow_gold', 2.6, 0.1, 0.02, X(20), F0 + 3.32, Z(WB) - 0.011, DECAL);
  k.box('metal_dark', 3.4, 0.2, 1.0, X(20), F0 + 3.6, Z(WB) - 0.5);
  wallLamp(k, X(15.4), 3.6, Z(WF), 0, 1);
  wallLamp(k, X(17.8), 3.0, Z(WB), 0, -1);
  for (const [u, w, nz] of [[UI + 0.25, WF, 1], [UO - 0.25, WF, 1], [UI + 0.25, WB, -1], [UO - 0.25, WB, -1]] as const) {
    k.box('glow_mint', 0.12, WH - 1.2, 0.02, X(u), F0 + WH / 2, Z(w) + nz * 0.011, DECAL);
  }
  for (const e of [-1, 1]) k.box('glow_gold', UO - UI, 0.1, 0.02, X((UI + UO) / 2), TOP - 0.2, Z(e > 0 ? WF : WB) + e * 0.011, DECAL);
  k.box('glow_gold', 0.02, 0.1, WF - WB, X(UO) + s * 0.011, TOP - 0.2, zo, DECAL);
  k.box('glow_gold', 0.02, 0.1, WF - WB, X(UI) - s * 0.011, TOP - 0.2, zo, DECAL);
  // cooling fins down the outer flank, lit from behind
  k.box('glow_mint_soft', 0.02, 5.4, 19.4, X(UO) + s * 0.011, 6.2, zo, DECAL);
  for (let i = 0; i < 9; i++) {
    k.box('metal_dark', 0.7, 6, 1.0, X(UO + 0.35), 6.2, Z(-8.8 + i * 2.2));
    k.box('glow_mint', 0.02, 5.6, 0.07, X(UO + 0.711), 6.2, Z(-8.8 + i * 2.2), DECAL);
  }
  // parapet cap lines + roof light slots (the roofs read from the air)
  for (const e of [-1, 1]) {
    k.box('glow_gold', UO - UI - 0.6, 0.02, 0.12, X((UI + UO) / 2), TOP + 0.011, Z(e * (WF - T / 2)), DECAL);
    k.box('glow_gold', 0.12, 0.02, WF - WB - 0.6, X(e > 0 ? UO - T / 2 : UI + T / 2), TOP + 0.011, zo, DECAL);
    k.box('glow_mint_soft', 0.7, 0.02, 14, X(13.4 + e * 0.8), RT + 0.011, Z(3.5), DECAL);
    k.box('glow_mint_soft', 0.3, 0.02, 18, X(16.6 + e * 2.6), RC - 0.011, Z(1), DECAL);
  }
  k.box('glow_gold_soft', 0.02, 0.12, 22, X(UO - T) - s * 0.011, 4.2, zo, DECAL);
  k.box('glow_mint_soft', 0.02, 0.5, 22, X(UO - T) - s * 0.011, 7.4, zo, DECAL);
  // exhaust louvre on the back
  k.box('metal_trim', 4.4, 2.6, 0.2, X(10), 5.6, Z(WB) - 0.1);
  for (const dy of [-0.8, 0, 0.8]) k.box('glow_mint_soft', 4, 0.14, 0.02, X(10), 5.6 + dy, Z(WB) - 0.211, DECAL);

  // ---------------------------------------------------------------- gallery edge, columns, stair
  const cr = kind === 'A' ? 3.6 : WF - T; // control room starts here on vault A's gallery
  k.box('metal_dark', 0.2, 1.1, WF - T + 9.3, X(ME - 0.1), U + 0.55, Z((WF - T - 9.3) / 2));
  k.box('glow_gold', 0.02, 0.12, WF - T + 9.3, X(ME + 0.011), (MC + U) / 2, Z((WF - T - 9.3) / 2), DECAL);
  for (const w of kind === 'A' ? [-5, 1, 7] : [1, 7]) k.box('concrete_dark', 0.5, MC - F0, 0.5, X(ME - 0.25), (MC + F0) / 2, Z(w));
  const run = 17.9 - ME, rise = U - F0;
  k.stairs('metal_dark', X(17.9), F0, Z(-10.4), 2.2, rise, run, s > 0 ? Math.PI : 0);
  k.box('glow_gold', Math.hypot(run, rise) - 1.8, 0.07, 0.02, X((17.9 + ME) / 2 + 0.2), (F0 + U) / 2 - 0.3, Z(-9.3) + 0.011, { rz: -s * Math.atan(rise / run), ...DECAL });

  // ---------------------------------------------------------------- rack hall (double height)
  rackBank(k, X(UO - T - 0.5), F0, Z(2), 14, -s);
  const island = (w0: number) => {
    for (let i = 0; i < 4; i++) {
      serverRack(k, X(17.7), F0, Z(w0 + i * 0.8), s * Math.PI / 2);
      serverRack(k, X(16.68), F0, Z(w0 + i * 0.8), -s * Math.PI / 2);
    }
  };
  island(kind === 'A' ? 3.2 : 4.4);
  rackBlock(k, X(17.2), F0, Z(kind === 'A' ? -3.4 : -2.2), 3.6);
  pendant(k, X(14.4), RC, Z(-4.5), 3.8, PAL.mint, 1.1);
  pendant(k, X(14.4), RC, Z(5.5), 3.8, PAL.mint, 1.1);
  k.box('glow_mint_soft', 0.14, 0.012, 20, X(14.2), F0 + 0.007, Z(1), DECAL);
  k.box('glow_mint_soft', 0.14, 0.012, 14, X(19.45), F0 + 0.007, Z(2), DECAL);
  // under the gallery
  ceilingLight(k, X(8.3), MC, Z(pw), 2.4, Math.PI / 2);
  ceilingLight(k, X(8.6), MC, Z(kind === 'A' ? 5.5 : -1.6), 2.4, Math.PI / 2);
  // gallery
  pendant(k, X(8.3), RC, Z(-5), 1.3);
  pendant(k, X(8.3), RC, Z(kind === 'A' ? 7.5 : 6), 1.3);

  if (kind === 'A') {
    // ground: power room under the gallery
    lockers(k, X(UI + T + 0.27), F0, Z(7), 3.6, s * Math.PI / 2);
    counter(k, X(8.1), F0, Z(1.2), 3.4, 0, 'marble_green', 'metal_dark');
    for (let i = 0; i < 4; i++) serverRack(k, X(8 + i * 0.8), F0, Z(WB + T + 0.5), 0);
    // gallery: control room behind glass
    k.wall('metal_dark', X(UI + T), Z(cr), X(ME), Z(cr), U, RC - U, { t: 0.2, openings: [{ at: 3.4, w: 2.4, h: 3.2, ...nf }] });
    k.box('glass', 0.1, RC - U - 1.1, WF - T - cr - 0.1, X(ME - 0.1), U + 1.1 + (RC - U - 1.1) / 2, Z((WF - T + cr + 0.1) / 2), { shadow: false });
    k.box('glow_mint', 2.4, 0.1, 0.02, X(UI + T + 3.4), U + 3.32, Z(cr) - 0.111, DECAL);
    desk(k, X(ME - 0.6), U, Z(6), -s * Math.PI / 2);
    desk(k, X(ME - 0.6), U, Z(9), -s * Math.PI / 2);
    table(k, X(8), U, Z(7.6), 3, 1.1, Math.PI / 2, 'metal_dark');
    screenWall(k, X(UI + T + 0.07), U + 0.9, Z(7.6), 5, 2.2, s * Math.PI / 2, 'glow_mint_soft');
    rackBank(k, X(UI + T + 0.5), U, Z(-7.5), 6, s);
    crateStack(k, X(9.6), U, Z(-2.4), 'single', 0.2);
  } else {
    // ground: strongroom under the gallery, behind a rack row
    k.wall('metal_dark', X(UI + T), Z(-5.5), X(ME - 0.3), Z(-5.5), F0, MC - F0, { t: 0.3, openings: [{ at: 7 - UI - T, w: 2.4, h: 3.2, ...nf }] });
    k.wall('metal_dark', X(ME - 0.15), Z(WB + T), X(ME - 0.15), Z(-5.35), F0, MC - F0, { t: 0.3 });
    k.box('glow_gold', 2.4, 0.1, 0.02, X(7), F0 + 3.32, Z(-5.5) + 0.161, DECAL);
    for (const e of [-1, 1]) k.box('paint_gold', 0.3, 3.2, 0.02, X(7 + e * 1.5), F0 + 1.6, Z(-5.5) + 0.161, DECAL);
    k.cache(X(8.2), F0, Z(-9.6), 0);
    for (const e of [-1, 1]) {
      k.box('glow_gold', 0.08, 0.012, 2.2, X(8.2 + e * 1.3), F0 + 0.007, Z(-9.6), DECAL);
      k.box('glow_gold', 2.68, 0.012, 0.08, X(8.2), F0 + 0.007, Z(-9.6 + e * 1.1), DECAL);
    }
    lockers(k, X(UI + T + 0.27), F0, Z(-8.6), 3, s * Math.PI / 2);
    ceilingLight(k, X(8.2), MC, Z(-8.2), 2, 0);
    for (let i = 0; i < 4; i++) serverRack(k, X(UI + T + 0.4 + i * 0.8), F0, Z(-3), 0);
    for (let i = 0; i < 4; i++) serverRack(k, X(UI + T + 0.5), F0, Z(WF - T - 0.4 - i * 0.8), s * Math.PI / 2);
    screenWall(k, X(8), F0 + 0.9, Z(WF - T - 0.07), 3, 2, Math.PI, 'glow_mint_soft');
    // gallery: operators' lounge + cold storage
    sofa(k, X(UI + T + 0.47), U, Z(6.5), s * Math.PI / 2);
    lockers(k, X(8.5), U, Z(WF - T - 0.27), 3, Math.PI);
    rackBank(k, X(UI + T + 0.5), U, Z(-7.5), 6, s);
    crateStack(k, X(9.6), U, Z(-8), 'single', 0.5);
    desk(k, X(ME - 0.6), U, Z(4.6), -s * Math.PI / 2);
    table(k, X(8.2), U, Z(2.4), 2.6, 1.1, Math.PI / 2, 'metal_dark');
  }
}

export const build: Builder = (k) => {
  const ZA = -1.5, ZB = 1.5;
  // common plinth (also the passage floor)
  k.slab('tiles_dark', -UO, 0, ZA + WB, UO * 2, F0, ZB + WF - ZA - WB);
  vault(k, -1, ZA, 'A');
  vault(k, 1, ZB, 'B');

  // ------------------------------------------------------------------ skybridge
  k.box('metal_dark', UI * 2, U - MC, 3.4, 0, (MC + U) / 2, 0);
  k.box('metal_dark', UI * 2, 0.25, 3.6, 0, U + BH + 0.125, 0);
  for (const e of [-1, 1]) {
    k.box('glass', UI * 2, BH, 0.08, 0, U + BH / 2, e * 1.6, { shadow: false });
    for (const x of [-1.55, 1.55]) k.box('metal_trim', 0.14, BH, 0.14, x, U + BH / 2, e * 1.6);
    k.box('glow_gold', UI * 2, 0.08, 0.02, 0, U + BH + 0.125, e * 1.811, DECAL);
    k.box('glow_gold', UI * 2, 0.1, 0.02, 0, (MC + U) / 2, e * 1.711, DECAL);
    k.box('glow_mint_soft', UI * 2 - 0.4, 0.012, 0.1, 0, U + 0.007, e * 1.3, DECAL);
    k.box('glow_mint_soft', 0.3, 0.012, ZB + WF - ZA - WB - 1, e * (UI - 0.3), F0 + 0.007, 0, DECAL);
  }
  k.box('glow_mint', UI * 2 - 0.6, 0.02, 0.3, 0, MC - 0.011, 0, DECAL);
  k.box('glow_gold', UI * 2, 0.02, 0.16, 0, U + BH + 0.261, 0, DECAL);
  ceilingLight(k, 0, U + BH, 0, 3, 0);
  k.light(0, 3.6, 0, 'accent', 0x8fe8c0, 0.9, 12);
  k.box('paint_gold', 0.2, 0.012, ZB + WF - ZA - WB - 1, 0, F0 + 0.007, 0, DECAL);

  // ------------------------------------------------------------------ roof plant
  for (const z of [-7, -1]) {
    k.cyl('metal_dark', 1.4, 2.4, -9.5, RT + 1.2, ZA + z, { seg: 14 });
    k.cyl('glow_mint_soft', 1.1, 0.02, -9.5, RT + 2.411, ZA + z, { seg: 14, solid: false });
  }
  k.box('corrugated_dark', 5, 2.2, 9, 9.5, RT + 1.1, ZB - 2);
  for (const e of [-1, 1]) k.box('glow_gold', 0.02, 0.1, 9, 9.5 + e * 2.511, RT + 2.0, ZB - 2, DECAL);

  // ------------------------------------------------------------------ loot
  k.lootAt(-14, F0 + 0.3, ZA - 7, 1);
  k.lootAt(-8.5, F0 + 0.3, ZA + 4.5, 1);
  k.lootAt(14.4, F0 + 0.3, ZB + 8, 1);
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
      { name: 'acUnit', x: -17, y: RT, z: -8 }, { name: 'acUnit', x: -17, y: RT, z: -4.5 }, { name: 'acUnit', x: -16.5, y: RT, z: 4 },
      { name: 'acUnit', x: 17, y: RT, z: -3 }, { name: 'acUnit', x: 17, y: RT, z: 0.5 }, { name: 'acUnit', x: 16.5, y: RT, z: 9 },
      // passage ends
      { name: 'bollard', x: -2.2, z: 15.5 }, { name: 'bollard', x: 2.2, z: 15.5 }, { name: 'bollard', x: -2.2, z: -15.5 }, { name: 'bollard', x: 2.2, z: -15.5 },
      // loading court behind vault B, forecourt in front of vault A
      { name: 'containerGrey', x: 12, z: -17, ry: Math.PI / 2 }, { name: 'crateTall', x: 24.5, z: -14, ry: 0.3 },
      { name: 'barrier', x: -18, z: 15.5, ry: Math.PI / 2 }, { name: 'lamp', x: -26.5, z: 14, ry: Math.PI / 2 },
    ],
    hx: 23, hz: 15, height: 12.4,
  };
};
