import type { Builder } from '../buildings';
import type { Kit } from '../kit';
import { counter, shelf, lockers, wallLamp, plant } from '../furnish';
import { screen, plaque, poster, logoPlate, accentStrip, accentLight, paintMat, nameSign } from '../brand';

/**
 * YellowShifts — the fuel station. A yellow canopy over two pump islands (the Toyota is parked between them),
 * with the station shop behind it: the counter with the NFC clock-in tag, the schedule on the wall and the
 * staff room holding the shift locker.
 */

function pump(k: Kit, x: number, z: number, yellow: number, crimson: number) {
  k.box('metal_dark', 0.95, 1.75, 0.55, x, 0.16 + 0.875, z);
  k.box('glow_gold', 0.97, 0.22, 0.57, x, 0.16 + 1.86, z, { material: paintMat(yellow, 0.5, 0.2, 0.5) });
  for (const s of [-1, 1]) {
    k.box('screen_off', 0.6, 0.42, 0.02, x, 0.16 + 1.28, z + s * 0.285, { solid: false });
    accentStrip(k, 0xfff4cc, 0.5, 0.3, 0.01, x, 0.16 + 1.28, z + s * 0.297, 0, 1.3);
    accentStrip(k, crimson, 0.7, 0.07, 0.012, x, 0.16 + 0.82, z + s * 0.282, 0, 2.2);
  }
  // nozzle holsters
  k.box('rubber', 0.12, 0.5, 0.16, x - 0.54, 0.16 + 1.0, z);
  k.box('rubber', 0.12, 0.5, 0.16, x + 0.54, 0.16 + 1.0, z);
}

export const build: Builder = (k, _lot, _index, p) => {
  const yellow = p.accent, crimson = p.accent2;
  const Y = paintMat(yellow, 0.5, 0.2, 0.22), C = paintMat(crimson, 0.5, 0.2, 0.25);
  const F = 0.16; // shop floor height

  // ------------------------------------------------------------------ forecourt canopy (front, z = 3 .. 20)
  const cx0 = -13, cx1 = 13, cz0 = 3, cz1 = 20, top = 5.3;
  k.slab('metal_dark', cx0, top, cz0, cx1 - cx0, 0.5, cz1 - cz0);
  // yellow fascia with the crimson band, all four sides
  for (const [sx, sz, x, z] of [[cx1 - cx0 + 0.3, 0.16, 0, cz0 - 0.08], [cx1 - cx0 + 0.3, 0.16, 0, cz1 + 0.08], [0.16, cz1 - cz0, cx0 - 0.08, (cz0 + cz1) / 2], [0.16, cz1 - cz0, cx1 + 0.08, (cz0 + cz1) / 2]] as const) {
    k.box('glow_gold', sx, 0.9, sz, x, top + 0.25, z, { material: Y });
    k.box('glow_gold', sx + 0.02, 0.14, sz + 0.02, x, top - 0.02, z, { material: C });
  }
  // lit soffit panels
  for (const x of [-8.5, 0, 8.5]) for (const z of [7, 16]) {
    k.box('glow_warm', 3.6, 0.02, 1.2, x, top - 0.012, z, { solid: false });
    k.light(x, top - 0.9, z, 'interior', 0xfff0c0, 1.05, 13);
  }
  accentLight(k, yellow, 0, 3.6, 21.5, 1.1, 16);
  accentLight(k, crimson, -14.5, 2.4, 11.5, 0.8, 11);
  accentLight(k, crimson, 14.5, 2.4, 11.5, 0.8, 11);
  // four columns standing on the pump islands
  for (const x of [-7.4, 7.4]) for (const z of [7.6, 15.4]) {
    k.box('metal_trim', 0.5, top, 0.5, x, top / 2, z);
    k.box('glow_gold', 0.54, 1.1, 0.54, x, 1.1, z, { material: Y });
    k.box('glow_gold', 0.56, 0.12, 0.56, x, 1.72, z, { material: C });
  }
  // pump islands with two pumps each; the lane between them (z = 11.5) is where the Toyota parks
  for (const z of [7.6, 15.4]) {
    k.box('concrete', 16.2, 0.16, 1.5, 0, 0.08, z);
    accentStrip(k, yellow, 16.2, 0.03, 0.02, 0, 0.1, z - 0.752, 0, 1.6);
    accentStrip(k, yellow, 16.2, 0.03, 0.02, 0, 0.1, z + 0.752, 0, 1.6);
    pump(k, -3.6, z, yellow, crimson);
    pump(k, 3.6, z, yellow, crimson);
    k.cyl('metal_trim', 0.2, 0.9, 0, 0.16 + 0.45, z, { seg: 10 }); // bin
  }
  // lane arrows painted on the forecourt
  for (const x of [-9, 0, 9]) k.box('paint_gold', 2.2, 0.012, 0.5, x, 0.008, 11.5, { solid: false, shadow: false });

  // ------------------------------------------------------------------ station shop (back, z = -19 .. 1)
  const sx0 = -12, sx1 = 12, sz0 = -19, sz1 = 1, H = 4.2;
  k.slab('tiles', sx0, 0, sz0, sx1 - sx0, F, sz1 - sz0);
  k.room('concrete', sx0, sz0, sx1, sz1, F, H, {
    s: [{ at: 12, w: 3.2, h: 2.7 }, { at: 4.6, w: 5.2, sill: 0.7, h: 2.4, glass: true }, { at: 19.4, w: 5.2, sill: 0.7, h: 2.4, glass: true }],
    n: [{ at: 20.5, w: 2.4, h: 2.6 }],
    w: [{ at: 13.5, w: 2.4, h: 2.6 }],
    e: [{ at: 5, w: 4, sill: 1.0, h: 1.8, glass: true }],
  }, { t: 0.35 });
  k.slab('concrete_dark', sx0 - 0.5, F + H, sz0 - 0.5, sx1 - sx0 + 1, 0.35, sz1 - sz0 + 1);
  // yellow band and crimson line around the shop roof edge
  for (const [w, d, x, z] of [[sx1 - sx0 + 1.1, 0.12, 0, sz1 + 0.56], [sx1 - sx0 + 1.1, 0.12, 0, sz0 - 0.56], [0.12, sz1 - sz0 + 1, sx0 - 0.56, (sz0 + sz1) / 2], [0.12, sz1 - sz0 + 1, sx1 + 0.56, (sz0 + sz1) / 2]] as const) {
    k.box('glow_gold', w, 0.5, d, x, F + H + 0.12, z, { material: Y });
    k.box('glow_gold', w + 0.02, 0.08, d + 0.02, x, F + H - 0.16, z, { material: C });
  }
  // staff room partition at the back (x > 3), doorway on its west side
  k.wall('plaster_cream', 3, sz0 + 0.35, 3, -8, F, H, { t: 0.22, openings: [{ at: 5.2, w: 2.3, h: 2.5 }] });
  k.wall('plaster_cream', 3, -8, sx1 - 0.35, -8, F, H, { t: 0.22 });

  // shop floor: counter with the NFC tag, shelves, coolers
  counter(k, -6.2, F, -3.2, 6.4, 0, 'marble', 'metal_dark');
  k.box('metal_trim', 0.5, 0.32, 0.4, -4.4, F + 1.22, -3.2); // NFC reader on the counter
  accentStrip(k, crimson, 0.34, 0.02, 0.26, -4.4, F + 1.39, -3.2, 0, 3);
  logoPlate(k, p, -8.2, F + 0.62, -2.82, 0.62, 0, 'metal_dark');
  shelf(k, -3.2, F, -11.2, 5.2, 0);
  shelf(k, -3.2, F, -14.6, 5.2, 0);
  k.box('metal_dark', 0.7, 2.1, 6.4, sx0 + 0.72, F + 1.05, -12.6); // drinks coolers along the west wall
  for (const z of [-15, -13.4, -11.8, -10.2]) accentStrip(k, 0xfff4cc, 0.012, 1.7, 1.3, sx0 + 1.078, F + 1.1, z, 0, 1.2);
  plant(k, 10.6, F, -0.6, 0.9);
  // screens: the schedule behind the counter, the worker app by the door, hours report in the staff room
  screen(k, p, 0, -6.2, F + 2.55, sz1 - 0.36, 5.6, Math.PI);
  screen(k, p, 2, sx1 - 0.36, F + 2.0, -5.2, 3.4, -Math.PI / 2);
  plaque(k, p, 3.4, F + 1.55, sz1 - 0.36, Math.PI, 1.6);
  // staff room: lockers, table, hours report, the shift locker (cache)
  lockers(k, 7.6, F, sz0 + 0.66, 6, 0);
  k.box('wood_dark', 2.4, 0.08, 1.1, 8.6, F + 0.76, -11.2);
  for (const dx of [-1, 1]) k.box('metal_trim', 0.1, 0.72, 0.9, 8.6 + dx, F + 0.36, -11.2);
  screen(k, p, 1, sx1 - 0.36, F + 2.0, -13.4, 3.6, -Math.PI / 2);
  k.cache(5.6, F, -15.6, Math.PI / 2);
  // interior light: warm white with yellow and crimson accents
  for (const [x, z] of [[-6, -5], [-6, -13], [7.6, -4], [7.6, -13.5]] as const) {
    k.box('metal_trim', 2.2, 0.07, 0.3, x, F + H - 0.035, z);
    k.box('glow_warm', 2.0, 0.012, 0.22, x, F + H - 0.076, z, { solid: false });
    k.light(x, F + H - 0.6, z, 'interior', 0xfff8ea, 0.95, 12);
  }
  accentLight(k, yellow, -1, 2.4, -8, 0.35, 9);
  accentStrip(k, yellow, sx1 - sx0 - 0.8, 0.06, 0.02, 0, F + 3.3, sz1 - 0.36, 0, 2.2);
  accentStrip(k, crimson, 0.02, 0.06, 10, 2.88, F + 3.3, -13.5, 0, 2.2);

  // loot
  k.lootAt(-8.5, F + 0.3, -8, 1);
  k.lootAt(-0.5, F + 0.3, -16.5, 1);
  k.lootAt(9.5, F + 0.3, -5, 1);
  k.lootAt(8.6, F + 0.3, -15.8, 1);
  k.lootAt(-10, 0.3, 11.5, 1);
  k.lootAt(10.5, 0.3, 18, 1);

  // ------------------------------------------------------------------ outside: pylon, posters, wall lamps
  // price pylon by the street with the logo and name
  k.box('metal_dark', 3.4, 9.2, 0.7, -19, 4.6, 26);
  k.box('glow_gold', 3.5, 1.1, 0.74, -19, 8.9, 26, { material: Y });
  k.box('glow_gold', 3.52, 0.16, 0.76, -19, 8.26, 26, { material: C });
  logoPlate(k, p, -19, 6.9, 26.36, 2.2, 0, 'metal_dark');
  logoPlate(k, p, -19, 6.9, 25.64, 2.2, Math.PI, 'metal_dark');
  nameSign(k, p, -19, 4.6, 26.56, 3.0, 0);
  accentLight(k, yellow, -19, 3, 28.5, 0.9, 12);
  poster(k, p, sx0 - 0.36, F + 2.2, -4, -Math.PI / 2, 2.2);
  poster(k, p, sx1 + 0.36, F + 2.2, -14, Math.PI / 2, 2.2);
  wallLamp(k, 0, F + 3.4, sz0 - 0.36, 0, -1);
  wallLamp(k, sx0 - 0.36, F + 3.4, -12, -1, 0);
  // air and water post
  k.box('metal_dark', 0.7, 1.5, 0.5, 17.5, 0.75, 4.5);
  k.box('glow_gold', 0.72, 0.2, 0.52, 17.5, 1.6, 4.5, { material: Y });

  return {
    kit: k,
    doors: [[0, F, 2.2], [8.5, F, sz0 - 1.2], [sx0 - 1.2, F, -5.2], [0, 0, 22]],
    // main sign stands on the canopy's front edge; the pylon carries its own
    signs: [{ x: 0, y: top + 0.5 + 1.42, z: cz1 - 0.3, yaw: 0, width: 10 }],
    props: [
      { name: 'bollard', x: -9.2, z: 5.6 }, { name: 'bollard', x: 9.2, z: 5.6 }, { name: 'bollard', x: -9.2, z: 17.4 }, { name: 'bollard', x: 9.2, z: 17.4 },
      { name: 'lamp', x: 18, z: 24, ry: Math.PI }, { name: 'lamp', x: -8, z: 25, ry: Math.PI },
      { name: 'planter', x: 16.5, z: -6, ry: Math.PI / 2 }, { name: 'planter', x: 16.5, z: -13, ry: Math.PI / 2 },
      { name: 'tyreStack', x: -15.5, z: -15 }, { name: 'barrel', x: -15.8, z: -12.6 }, { name: 'dumpster', x: -3, z: -22.5 },
      { name: 'palm', x: 21, z: 14 }, { name: 'palm', x: -21, z: -4 }, { name: 'bench', x: 16.8, z: -1.5, ry: -Math.PI / 2 },
    ],
    hx: 13.5, hz: 21,
    height: top + 3.4,
    carSpawn: [-8.5, 11.5, -Math.PI / 2],
  };
};
