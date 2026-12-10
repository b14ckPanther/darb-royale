import * as THREE from 'three';
import type { Builder } from '../buildings';
import { screen, plaque, poster, logoPlate, accentStrip, accentLight, liveMap, nameSign, display } from '../brand';
import { PAL } from '../materials';
import { ceilingLight, wallLamp, counter, sofa, plant, table, lockers, crateStack, shelf } from '../furnish';

/**
 * Project 1 — "Glass atrium HQ".
 * T-shaped plan: a three-storey glass atrium (steel portal frames, gold-lit fins) pushed out in front of a
 * wide two-storey office bar with a roof terrace and a sky-bar pavilion as the top step.
 * Local frame: +Z = front (main entrance), y = 0 lot surface.
 */
type K = Parameters<Builder>[0];
type Door = { at: number; w: number; h: number };

const F0 = 0.16; // ground floor
const F1 = 4.2; // mezzanine ring / office floor
const F2 = 8.2; // roof terrace
const AT = 12.4; // top of the atrium glazing

/** Box along a plan line, between two heights. */
function seg(k: K, mat: string, x1: number, z1: number, x2: number, z2: number, y0: number, y1: number, t: number, shadow?: boolean) {
  const dx = x2 - x1, dz = z2 - z1;
  k.box(mat, Math.hypot(dx, dz), y1 - y0, t, (x1 + x2) / 2, (y0 + y1) / 2, (z1 + z2) / 2, { ry: Math.atan2(-dz, dx), shadow });
}

/** Ribbon-window wall: continuous sill band, glass ribbon and head band; doors cut the sill and ribbon. */
function ribbon(k: K, mat: string, x1: number, z1: number, x2: number, z2: number, y0: number, sill: number, head: number, top: number, doors: Door[] = []) {
  const len = Math.hypot(x2 - x1, z2 - z1), ux = (x2 - x1) / len, uz = (z2 - z1) / len;
  const part = (m: string, a: number, b: number, yb: number, yt: number, t = 0.3) => {
    if (b - a < 0.02) return;
    seg(k, m, x1 + ux * a, z1 + uz * a, x1 + ux * b, z1 + uz * b, y0 + yb, y0 + yt, t, m === 'glass' ? false : undefined);
  };
  let cur = 0;
  for (const d of [...doors].sort((p, q) => p.at - q.at)) {
    const a = d.at - d.w / 2, b = d.at + d.w / 2;
    part(mat, cur, a, 0, sill);
    part('glass', cur, a, sill, head, 0.08);
    part(mat, a, b, d.h, head);
    // jamb posts frame the opening and hide the glass edges
    part('metal_trim', a - 0.2, a, 0, head, 0.4);
    part('metal_trim', b, b + 0.2, 0, head, 0.4);
    cur = b;
  }
  part(mat, cur, len, 0, sill);
  part('glass', cur, len, sill, head, 0.08);
  part(mat, 0, len, head, top);
}

/** Glass balustrade with a brass cap. */
function rail(k: K, x1: number, z1: number, x2: number, z2: number, y: number) {
  seg(k, 'glass', x1, z1, x2, z2, y, y + 1.0, 0.06, false);
  seg(k, 'brass', x1, z1, x2, z2, y + 1.0, y + 1.06, 0.1);
}

/** Paper-thin emissive strip lying on a solid part. */
function glow(k: K, mat: string, sx: number, sy: number, sz: number, x: number, y: number, z: number, opts: { ry?: number; rz?: number } = {}) {
  k.box(mat, sx, sy, sz, x, y, z, { ...opts, solid: false });
}

/** Shared bench desk: slab top on a spine, with a lit screen bar. */
function benchDesk(k: K, x: number, y: number, z: number, len: number) {
  k.box('wood_dark', len, 0.06, 1.0, x, y + 0.74, z);
  k.box('metal_trim', len - 0.6, 0.71, 0.3, x, y + 0.355, z);
  k.box('screen_off', len - 0.8, 0.42, 0.05, x, y + 0.98, z);
  glow(k, 'glow_mint_soft', len - 1, 0.32, 0.008, x, y + 0.99, z + 0.03);
  glow(k, 'glow_gold_soft', len - 1, 0.32, 0.008, x, y + 0.99, z - 0.03);
}

/** Row of server racks as one block with status light lines on both faces. */
function rackRow(k: K, x: number, y: number, z: number, len: number) {
  k.box('metal_dark', len, 2.2, 1.0, x, y + 1.1, z);
  for (const s of [-1, 1]) {
    glow(k, 'glow_mint', len - 0.4, 0.04, 0.012, x, y + 1.7, z + s * 0.507);
    glow(k, 'glow_gold', len - 0.4, 0.04, 0.012, x, y + 1.3, z + s * 0.507);
  }
}

/** Places on the live map (same points as CITY_PLACES in scripts/build-project-art.mjs), as UVs on the image. */
const CITY_PINS: [number, number][] = [[318, 122], [306, 226], [276, 338], [402, 292], [474, 236], [700, 172], [742, 338], [524, 432]].map(([x, y]) => [x / 1024, 1 - y / 640]);

export const build: Builder = (k, _lot, _index, p) => {
  const WM = 'metal_green';
  const STEEL = 'metal_dark';

  // ------------------------------------------------------------------ floors
  k.slab('marble', -13.25, 0, -5, 26.5, F0, 24.25);
  k.slab('tiles_dark', -21, 0, -19, 42, F0, 14.3);
  k.slab('wood', -20.7, F1 - 0.3, -18.7, 41.4, 0.3, 13.7); // office floor
  // roof terrace with the stair well cut out (x 9..15, z -18.7..-16.7)
  k.slab('concrete_dark', -20.7, F2 - 0.3, -16.7, 41.4, 0.3, 11.7);
  k.slab('concrete_dark', -20.7, F2 - 0.3, -18.7, 29.7, 0.3, 2);
  k.slab('concrete_dark', 15, F2 - 0.3, -18.7, 5.7, 0.3, 2);

  // ------------------------------------------------------------------ office bar envelope (two storeys of ribbon windows)
  const bar = (y0: number, sill: number, head: number, top: number, ground: boolean) => {
    ribbon(k, WM, -21, -18.85, 21, -18.85, y0, sill, head, top, ground ? [{ at: 31.5, w: 2.6, h: 2.7 }] : []);
    for (const s of [-1, 1]) {
      ribbon(k, WM, s * 20.85, -18.7, s * 20.85, -4.7, y0, sill, head, top, ground ? [{ at: 6.7, w: 2.6, h: 2.7 }] : []);
      ribbon(k, WM, s * 13.25, -4.85, s * 20.7, -4.85, y0, sill, head, top);
    }
  };
  bar(F0, 0.95, 3.0, F1 - F0, true);
  bar(F1, 0.9, 3.1, 4.9, false);
  // piers give the bar its rhythm (stand 5 cm proud of the bands)
  const PH = 9.06, PY = F0 + PH / 2;
  for (const x of [-14, -7, 0, 7, 14]) k.box('metal_trim', 0.5, PH, 0.4, x, PY, -18.85);
  for (const s of [-1, 1]) {
    k.box('metal_trim', 0.52, PH, 0.52, s * 20.8, PY, -18.8);
    k.box('metal_trim', 0.52, PH, 0.52, s * 20.8, PY, -4.9);
    for (const z of [-15.5, -8.5]) k.box('metal_trim', 0.4, PH, 0.5, s * 20.85, PY, z);
    k.box('metal_trim', 0.5, PH, 0.4, s * 17, PY, -4.85);
  }
  // parapet cap + gold roofline
  k.box('brass', 42.1, 0.06, 0.4, 0, 9.13, -18.85);
  glow(k, 'glow_gold', 41.4, 0.1, 0.02, 0, 8.92, -19.011);
  for (const s of [-1, 1]) {
    k.box('brass', 0.4, 0.06, 13.9, s * 20.85, 9.13, -11.75);
    glow(k, 'glow_gold', 0.02, 0.1, 13.6, s * 21.011, 8.92, -11.75);
    k.box('brass', 7.5, 0.06, 0.4, s * 17, 9.13, -4.85);
    glow(k, 'glow_gold', 7.2, 0.1, 0.02, s * 17, 8.92, -4.689);
  }
  // gold line at the ground-floor window heads
  glow(k, 'glow_gold_soft', 41.4, 0.07, 0.02, 0, F0 + 3.1, -19.011);
  for (const s of [-1, 1]) {
    glow(k, 'glow_gold_soft', 0.02, 0.07, 13.6, s * 21.011, F0 + 3.1, -11.75);
    glow(k, 'glow_gold_soft', 7.2, 0.07, 0.02, s * 17, F0 + 3.1, -4.689);
  }
  // lit coves behind the ribbon windows (make the windows read as lit from the street)
  glow(k, 'glow_warm', 40.6, 0.02, 0.5, 0, F1 - 0.311, -18.3);
  glow(k, 'glow_warm', 28.6, 0.02, 0.5, -5.9, F2 - 0.311, -18.3);
  for (const s of [-1, 1]) for (const y of [F1, F2]) {
    glow(k, 'glow_warm', 0.5, 0.02, 12.6, s * 20.3, y - 0.311, -11.6);
    glow(k, 'glow_warm', 6.6, 0.02, 0.5, s * 17, y - 0.311, -5.4);
  }

  // ------------------------------------------------------------------ atrium: portal frames, curtain wall, fins
  for (const z of [19, 13, 7, 1, -5]) {
    for (const s of [-1, 1]) k.box(STEEL, 0.5, 12.94, 0.5, s * 13, F0 + 6.47, z);
    k.box(STEEL, 25.5, 0.5, 0.5, 0, 12.85, z);
  }
  const gy = (AT + F0) / 2, gh = AT - F0;
  for (const s of [-1, 1]) {
    for (const z0 of [-4.75, 1.25, 7.25]) k.box('glass', 0.08, gh, 5.5, s * 13, gy, z0 + 2.75, { shadow: false });
    // side entrance bay (door z 14.7..17.3, 2.8 high)
    k.box('glass', 0.08, gh, 1.45, s * 13, gy, 13.975, { shadow: false });
    k.box('glass', 0.08, gh, 1.45, s * 13, gy, 18.025, { shadow: false });
    k.box('glass', 0.08, AT - F0 - 2.8, 2.6, s * 13, (AT + F0 + 2.8) / 2, 16, { shadow: false });
    k.box('metal_trim', 0.3, 0.2, 2.9, s * 13, F0 + 2.9, 16);
    for (const z of [14.625, 17.375]) k.box('metal_trim', 0.3, 2.8, 0.15, s * 13, F0 + 1.4, z);
    glow(k, 'glow_gold', 0.02, 0.1, 2.6, s * 13.161, F0 + 2.9, 16);
    // front panes either side of the main door
    k.box('glass', 10.55, gh, 0.08, s * 7.475, gy, 19, { shadow: false });
    k.box('metal_trim', 0.2, 3.0, 0.3, s * 2.3, F0 + 1.5, 19);
    glow(k, 'glow_gold', 0.1, 2.8, 0.02, s * 2.3, F0 + 1.5, 19.161);
  }
  k.box('glass', 4.4, AT - 3.16, 0.08, 0, (AT + 3.16) / 2, 19, { shadow: false });
  k.box('metal_trim', 4.8, 0.2, 0.3, 0, 3.26, 19);
  // glazed gable over the office roof, carried on a transfer beam
  k.box('glass', 25.5, AT - 8.4, 0.08, 0, (AT + 8.4) / 2, -5, { shadow: false });
  k.box(STEEL, 25.5, 0.6, 0.4, 0, 8.1, -5);
  // spandrel bands at the floor lines
  for (const y of [F1 - 0.15, F2 - 0.15]) {
    k.box(STEEL, 25.5, 0.3, 0.12, 0, y, 19.1);
    for (const s of [-1, 1]) k.box(STEEL, 0.12, 0.3, 23.5, s * 13.1, y, 7);
  }
  // gold-lit vertical fins
  for (const x of [-10.7, -8.6, -6.5, 6.5, 8.6, 10.7]) {
    k.box('metal_trim', 0.14, AT, 0.6, x, AT / 2, 19.34);
    glow(k, 'glow_gold', 0.07, AT - 0.5, 0.02, x, AT / 2 + 0.1, 19.651);
  }
  for (const s of [-1, 1]) for (const z of [-2, 4, 10]) {
    k.box('metal_trim', 0.6, AT, 0.14, s * 13.34, AT / 2, z);
    glow(k, 'glow_gold', 0.02, AT - 0.5, 0.07, s * 13.651, AT / 2 + 0.1, z);
  }
  // roof: steel ring + glass lantern, light lines under the portal beams, gold fascia
  k.slab(STEEL, -13.3, AT, 18, 26.6, 0.2, 1.3);
  k.slab(STEEL, -13.3, AT, -5.3, 26.6, 0.2, 1.3);
  for (const s of [-1, 1]) k.box(STEEL, 1.3, 0.2, 22, s * 12.65, AT + 0.1, 7);
  k.box('glass', 24, 0.1, 22, 0, AT + 0.1, 7, { shadow: false });
  for (const z of [13, 7, 1]) glow(k, 'glow_warm', 23.6, 0.02, 0.16, 0, AT + 0.039, z);
  glow(k, 'glow_warm', 23.6, 0.02, 0.16, 0, AT - 0.011, 18.5);
  glow(k, 'glow_warm', 23.6, 0.02, 0.16, 0, AT - 0.011, -4.5);
  glow(k, 'glow_gold', 26.6, 0.1, 0.02, 0, AT + 0.1, 19.311);
  for (const s of [-1, 1]) glow(k, 'glow_gold', 0.02, 0.1, 24.6, s * 13.311, AT + 0.1, 7);

  // entrance canopy (carries the sign)
  k.slab(STEEL, -5.8, 3.4, 19.04, 11.6, 0.2, 2.6);
  glow(k, 'glow_warm', 9, 0.02, 1.2, 0, 3.389, 20.4);
  glow(k, 'glow_gold', 11.6, 0.1, 0.02, 0, 3.5, 21.651);
  for (const s of [-1, 1]) k.cyl('brass', 0.09, 3.4, s * 5.5, 1.7, 21.3, { seg: 8 });
  for (const s of [-1, 1]) glow(k, 'glow_gold_soft', 0.12, 0.012, 7, s * 2.6, F0 + 0.007, 15);

  // ------------------------------------------------------------------ mezzanine ring + grand stairs
  k.slab('wood', -12.96, F1 - 0.3, -5, 25.92, 0.3, 3);
  k.slab('wood', -12.96, F1 - 0.3, 16, 25.92, 0.3, 2.96);
  for (const s of [-1, 1]) k.box('wood', 2.96, 0.3, 18, s * 11.48, F1 - 0.15, 7);
  glow(k, 'glow_gold_soft', 14, 0.1, 0.02, 0, F1 - 0.15, -1.989);
  glow(k, 'glow_gold_soft', 20, 0.1, 0.02, 0, F1 - 0.15, 15.989);
  rail(k, -7, -2.05, 7, -2.05, F1);
  rail(k, -10, 16.05, 10, 16.05, F1);
  const sa = Math.atan2(F1 - F0, 6.4), sl = Math.hypot(6.4, F1 - F0);
  for (const s of [-1, 1]) {
    glow(k, 'glow_gold_soft', 0.02, 0.1, 18, s * 9.989, F1 - 0.15, 7);
    rail(k, s * 10.05, -2, s * 10.05, 16, F1);
    k.stairs('marble', s * 8.5, F0, 4.4, 3, F1 - F0, 6.4, Math.PI / 2);
    k.box('glass', sl, 1.0, 0.06, s * 7.05, (F0 + F1) / 2 + 0.55, 1.2, { ry: Math.PI / 2, rz: sa, shadow: false });
    k.box('brass', sl, 0.06, 0.1, s * 7.05, (F0 + F1) / 2 + 1.14, 1.2, { ry: Math.PI / 2, rz: sa });
    glow(k, 'glow_gold', sl - 0.4, 0.07, 0.02, s * 6.989, (F0 + F1) / 2 - 0.22, 1.2, { ry: Math.PI / 2, rz: sa });
    for (const x of [3.6, 10.2]) k.cyl(STEEL, 0.2, F1 - 0.3 - F0, s * x, (F1 - 0.3 + F0) / 2, 16.2, { seg: 10 });
    k.box(STEEL, 0.4, 3.6, 0.4, s * 6.5, F1 + 1.8, -5); // office edge columns
  }

  // ------------------------------------------------------------------ ground floor partitions
  const GH = F1 - 0.3 - F0;
  k.wall('marble_green', -12.75, -5, 12.75, -5, F0, GH, { t: 0.3, openings: [
    { at: 3.25, w: 2.4, h: 2.7, frame: false }, { at: 12.75, w: 5, h: 3.0, frame: false }, { at: 22.25, w: 2.4, h: 2.7, frame: false }] });
  glow(k, 'glow_gold', 4.8, 0.1, 0.02, 0, F0 + 3.2, -4.839);
  for (const s of [-1, 1]) {
    glow(k, 'glow_gold', 2.2, 0.08, 0.02, s * 9.5, F0 + 2.85, -4.839);
    screen(k, p, s < 0 ? 1 : 2, s * 5.4, F0 + 1.95, -4.84, 3.5, 0);
  }
  k.wall('plaster_deep', -7, -18.7, -7, -5.15, F0, GH, { t: 0.3, openings: [{ at: 10.7, w: 2.4, h: 2.7, frame: false }] });
  k.wall('plaster_deep', 7, -18.7, 7, -5.15, F0, GH, { t: 0.3, openings: [{ at: 3.7, w: 2.4, h: 2.7, frame: false }, { at: 10.7, w: 2.4, h: 2.7, frame: false }] });
  // boardroom / vault front
  k.wall(STEEL, -6.85, -11, 6.85, -11, F0, GH, { t: 0.3, openings: [{ at: 6.85, w: 2.6, h: 2.7, frame: false }] });
  for (const s of [-1, 1]) k.box('brass', 0.2, 2.8, 0.42, s * 1.4, F0 + 1.4, -11);
  k.box('brass', 3.0, 0.2, 0.42, 0, F0 + 2.8, -11);
  glow(k, 'glow_gold', 2.6, 0.08, 0.02, 0, F0 + 2.8, -10.779);
  for (const s of [-1, 1]) glow(k, 'glow_gold_soft', 0.08, 3.0, 0.02, s * 4.2, F0 + 1.8, -10.839);

  // ------------------------------------------------------------------ atrium furniture
  counter(k, 0, F0, 5.2, 5, 0);
  sofa(k, 8, F0, 8.3, 0);
  sofa(k, 8, F0, 12.7, Math.PI);
  k.box('wood_dark', 1.6, 0.4, 0.8, 8, F0 + 0.2, 10.5);
  plant(k, 5.2, F0, 14.6, 1.3);
  plant(k, -5.2, F0, 14.6, 1.3);
  table(k, -8, F0, 10.5, 3.2, 1.6, 0, 'marble_green');
  k.box('glow_gold_soft', 1.4, 0.5, 0.7, -8, F0 + 1.03, 10.5);
  // the live map of the region hangs over reception
  liveMap(k, p.images.screens[0], CITY_PINS, 0, 6.7, 3.2, 6, 0, 0xfbe7bd);
  for (const sx of [-1, 1]) k.cyl('metal_trim', 0.04, AT - 8.6, sx * 2.6, (AT + 8.6) / 2, 3.12, { seg: 6 });
  // plaque on a stand by the entrance
  k.box('metal_dark', 1.8, 2.0, 0.24, -3.1, F0 + 1.0, 15.2);
  plaque(k, p, -3.1, F0 + 1.42, 15.38, 0, 1.6);
  poster(k, p, -20.91, 2.6, -8, -Math.PI / 2, 2.2);
  poster(k, p, 20.91, 2.6, -15.6, Math.PI / 2, 2.2);
  // chandelier: two brass rings on rods under the glass roof
  for (const [r, y, cz] of [[2.6, 8.8, 7], [1.5, 7.9, 7]] as const) {
    k.mesh('brass', new THREE.TorusGeometry(r, 0.08, 6, 24), 0, y, cz, { rx: Math.PI / 2 });
    k.mesh('glow_gold', new THREE.TorusGeometry(r, 0.05, 6, 24), 0, y - 0.1, cz, { rx: Math.PI / 2 });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + r;
      k.cyl('metal_trim', 0.02, AT + 0.05 - y, Math.cos(a) * r, (AT + 0.05 + y) / 2, cz + Math.sin(a) * r, { seg: 6 });
    }
  }
  k.light(0, 7.2, 7, 'interior', 0xffc46a, 1.6, 22);
  k.light(0, 6.5, 14, 'interior', 0xffc46a, 1.2, 18);
  // lights under the ring
  for (const s of [-1, 1]) {
    ceilingLight(k, s * 4.5, F1 - 0.3, -3.5, 2);
    ceilingLight(k, s * 11.5, F1 - 0.3, 6, 2, Math.PI / 2);
    ceilingLight(k, s * 11.5, F1 - 0.3, 12.5, 2, Math.PI / 2);
    ceilingLight(k, s * 6.5, F1 - 0.3, 17.5, 2);
  }

  // ------------------------------------------------------------------ office bar, ground floor
  // boardroom with the project cache
  table(k, 0, F0, -14.2, 5, 1.4, 0, 'wood_dark');
  k.cache(0, F0, -18.2, 0);
  screen(k, p, 0, -6.84, F0 + 1.9, -15, 3.6, Math.PI / 2);
  plant(k, -6.1, F0, -18.0);
  ceilingLight(k, 0, F1 - 0.3, -14.2, 3);
  // lobby behind reception
  ceilingLight(k, 0, F1 - 0.3, -8, 2);
  plant(k, -6.1, F0, -5.9);
  plant(k, 6.1, F0, -5.9);
  // west wing: data room
  rackRow(k, -14, F0, -9, 6);
  rackRow(k, -14, F0, -14.5, 6);
  lockers(k, -12, F0, -18.43, 3.6, 0);
  crateStack(k, -18.6, F0, -18.15, 'pair');
  ceilingLight(k, -14, F1 - 0.3, -11.75, 2.4, 0, PAL.mint);
  ceilingLight(k, -14, F1 - 0.3, -6.8, 2, 0, PAL.mint);
  // east wing: workshop office
  benchDesk(k, 15, F0, -8.5, 5);
  benchDesk(k, 16.5, F0, -15.5, 4);
  shelf(k, 20.43, F0, -7.5, 3, -Math.PI / 2);
  ceilingLight(k, 14, F1 - 0.3, -12, 2.4);
  ceilingLight(k, 14, F1 - 0.3, -6.8, 2);

  // ------------------------------------------------------------------ office floor (F1)
  benchDesk(k, -14, F1, -9, 6);
  benchDesk(k, -14, F1, -14.5, 6);
  benchDesk(k, 15, F1, -9.5, 6);
  sofa(k, 0, F1, -7.6, 0);
  // glass meeting pod
  k.box('glass', 3.7, 2.6, 0.08, -3.15, F1 + 1.3, -13.5, { shadow: false });
  k.box('glass', 3.7, 2.6, 0.08, 3.15, F1 + 1.3, -13.5, { shadow: false });
  k.box('glass', 0.08, 2.6, 2.7, -5, F1 + 1.3, -14.85, { shadow: false });
  k.box('glass', 0.08, 2.6, 5.2, 5, F1 + 1.3, -16.1, { shadow: false });
  k.box('metal_trim', 10.2, 0.16, 0.16, 0, F1 + 2.68, -13.5);
  for (const s of [-1, 1]) k.box('metal_trim', 0.16, 0.16, 5.2, s * 5, F1 + 2.68, -16.1);
  table(k, 0, F1, -16.2, 4, 1.3, 0, 'marble_green');
  ceilingLight(k, 0, F2 - 0.3, -16.2, 2.4);
  ceilingLight(k, 0, F2 - 0.3, -9, 2.4);
  ceilingLight(k, -14, F2 - 0.3, -11.75, 2.4);
  ceilingLight(k, 15, F2 - 0.3, -12, 2.4);
  // stair to the roof terrace
  k.stairs(STEEL, 9, F1, -17.7, 2, F2 - F1, 6, 0);
  glow(k, 'glow_gold', 6.8, 0.07, 0.02, 12, (F1 + F2) / 2 - 0.2, -16.689, { rz: Math.atan2(F2 - F1, 6) });

  // ------------------------------------------------------------------ roof terrace + sky bar pavilion
  rail(k, 9, -16.65, 15, -16.65, F2);
  rail(k, 8.95, -18.7, 8.95, -16.7, F2);
  // ------------------------------------------------------------------ the Darb City tower (tallest on the island)
  // A dark glass shaft rising from the roof terrace, carrying the live map of the region on its harbour face.
  const TZ0 = -17.6, TZ1 = -8.2, TX = 6, TT = 44, TM = (TZ0 + TZ1) / 2, TH = TT - F2;
  k.box('glass_dark', TX * 2, TH, TZ1 - TZ0, 0, F2 + TH / 2, TM);
  for (const sx of [-1, 1]) for (const z of [TZ0, TZ1]) k.box(STEEL, 1.1, TH + 0.6, 1.1, sx * TX, F2 + TH / 2, z);
  // lit floors: thin ivory bands on the sides and back, gold fins up the faces
  for (let y = F2 + 3; y < TT - 8; y += 4) {
    for (const sx of [-1, 1]) accentStrip(k, 0xfbe7bd, 0.02, 0.55, TZ1 - TZ0 - 1.6, sx * (TX + 0.011), y, TM, 0, 1.1);
    accentStrip(k, 0xfbe7bd, TX * 2 - 1.6, 0.55, 0.02, 0, y, TZ0 - 0.011, 0, 1.1);
  }
  for (const sx of [-1, 1]) {
    accentStrip(k, p.accent, 0.14, TH - 3, 0.02, sx * 4.9, F2 + TH / 2, TZ1 + 0.011);
    accentStrip(k, p.accent, 0.14, TH - 3, 0.02, sx * 4.9, F2 + TH / 2, TZ0 - 0.011);
    for (const z of [TM - 2.6, TM + 2.6]) accentStrip(k, p.accent, 0.02, TH - 3, 0.14, sx * (TX + 0.012), F2 + TH / 2, z);
    logoPlate(k, p, sx * (TX + 0.1), 36.6, TM, 5.2, sx * Math.PI / 2, 'metal_dark');
  }
  // the tower's harbour face carries Darb's identity: the mark, the name in three scripts, the promise
  display(k, p.images.art!, 0, 27.2, TZ1 + 0.17, 10.6, 0, { aspect: 1.6, depth: 0.16, intensity: 1.25, light: 0.9, lightColor: p.accent });
  display(k, p.images.art!, 0, 27.2, TZ0 - 0.17, 10.6, Math.PI, { aspect: 1.6, depth: 0.16, intensity: 1.25 });
  nameSign(k, p, 0, 36.9, TZ1 + 0.2, 9.4, 0);
  nameSign(k, p, 0, 36.9, TZ0 - 0.2, 9.4, Math.PI);
  // crown, spire and beacon
  k.box(STEEL, TX * 2 + 1.6, 1.0, TZ1 - TZ0 + 1.6, 0, TT + 0.5, TM);
  for (const [w, d, x, z] of [[TX * 2 + 1.6, 0.02, 0, TZ1 + 0.811], [TX * 2 + 1.6, 0.02, 0, TZ0 - 0.811], [0.02, TZ1 - TZ0 + 1.6, TX + 0.811, TM], [0.02, TZ1 - TZ0 + 1.6, -TX - 0.811, TM]] as const) {
    accentStrip(k, p.accent, w, 0.3, d, x, TT + 0.5, z);
  }
  k.cyl(STEEL, 1.6, 2.4, 0, TT + 2.2, TM, { seg: 8, rTop: 0.5 });
  k.cyl('brass', 0.32, 7, 0, TT + 6.9, TM, { seg: 8, rTop: 0.06 });
  accentLight(k, p, 0, 24, TZ1 + 6, 1.3, 26);
  accentLight(k, p, 0, 12, TZ0 - 5, 1.0, 20);
  // terrace seating at the foot of the tower
  sofa(k, -15, F2, -8, Math.PI / 2);
  sofa(k, 15, F2, -8, -Math.PI / 2);

  // ------------------------------------------------------------------ exterior lamps, loot
  wallLamp(k, 10.5, 3.35, -19.0, 0, -1);
  wallLamp(k, -21.0, 3.35, -12, -1, 0);
  wallLamp(k, 21.0, 3.35, -12, 1, 0);

  k.lootAt(8, F0 + 0.3, 14.6, 1);
  k.lootAt(-11.5, F0 + 0.3, 9, 1);
  k.lootAt(0, F0 + 0.3, -8.5, 1);
  k.lootAt(-18, F0 + 0.3, -11.7, 1);
  k.lootAt(17, F0 + 0.3, -12, 1);
  k.lootAt(-17, F1 + 0.3, -11.7, 1);
  k.lootAt(0, F1 + 0.3, 17.4, 1);
  k.lootAt(-14, F2 + 0.3, -13, 1);

  return {
    kit: k,
    doors: [[0, F0, 20.4], [-14.3, F0, 16], [14.3, F0, 16], [10.5, F0, -20.3], [-22.3, F0, -12], [22.3, F0, -12]],
    signs: [{ x: 0, y: 5.0, z: 19.21, yaw: 0, width: 10 }],
    props: [
      { name: 'planter', x: -8.5, z: 24.5 }, { name: 'planter', x: 8.5, z: 24.5 },
      { name: 'palm', x: -15.5, z: 25.5 }, { name: 'palm', x: 15.5, z: 25.5 },
      { name: 'bench', x: -17, z: 12, ry: Math.PI / 2 }, { name: 'bench', x: 17, z: 12, ry: -Math.PI / 2 },
      { name: 'bollard', x: -4.5, z: 27.5 }, { name: 'bollard', x: -1.5, z: 27.5 }, { name: 'bollard', x: 1.5, z: 27.5 }, { name: 'bollard', x: 4.5, z: 27.5 },
      { name: 'lamp', x: -19, z: 22, ry: Math.PI / 2 }, { name: 'lamp', x: 19, z: 22, ry: -Math.PI / 2 },
      { name: 'dumpster', x: 17, z: -22.5 }, { name: 'pallets', x: 4, z: -22 },
      { name: 'acUnit', x: -16, z: -15, y: F2 }, { name: 'acUnit', x: -13.5, z: -15, y: F2 },
    ],
    hx: 21.1, hz: 20, height: 53,
    effects: [{ kind: 'beacon', at: [0, 54.6, -12.9], color: 0xff5a3c, size: 3 }, { kind: 'beacon', at: [-6.8, 45.1, -8.2], color: p.accent, size: 1.6 }, { kind: 'beacon', at: [6.8, 45.1, -8.2], color: p.accent, size: 1.6 }],
    outline: [[-21, -19], [21, -19], [21, -4.7], [13.25, -4.7], [13.25, 19.25], [-13.25, 19.25], [-13.25, -4.7], [-21, -4.7]],
  };
};
