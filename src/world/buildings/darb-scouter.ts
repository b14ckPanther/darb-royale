import * as THREE from 'three';
import type { Builder } from '../buildings';
import { desk, wallLamp } from '../furnish';
import { screen, plaque, poster, logoPlate, accentStrip, accentLight, mural } from '../brand';
import { glowMat } from '../materials';

/**
 * Darb Scouter — the radar tower. A tall shaft with an observation ring and a radar dish that sweeps the island,
 * over an operations hall where the morning's scan is on the wall: the radar, the job log and the match score.
 */
export const build: Builder = (k, _lot, _index, p) => {
  const A = p.accent, A2 = p.accent2;
  const F = 0.16;
  const glowA = glowMat(A, 2.4), glowA2 = glowMat(A2, 2.4);

  // ------------------------------------------------------------------ operations hall (front)
  const x0 = -11, x1 = 11, z0 = -6, z1 = 10, H = 6.4;
  k.slab('tiles_dark', x0, 0, z0, x1 - x0, F, z1 - z0);
  k.room('metal_dark', x0, z0, x1, z1, F, H, {
    s: [{ at: 11, w: 3.2, h: 2.8 }, { at: 4, w: 4, sill: 1.1, h: 2.6, glass: true }, { at: 18, w: 4, sill: 1.1, h: 2.6, glass: true }],
    n: [{ at: 11, w: 2.6, h: 2.7, frame: false }],
    w: [{ at: 11.5, w: 2.4, h: 2.6 }],
    e: [{ at: 4, w: 2.4, h: 2.6 }, { at: 11, w: 4, sill: 1.1, h: 2.2, glass: true }],
  }, { t: 0.35 });
  k.slab('concrete_dark', x0 - 0.4, F + H, z0 - 0.0, x1 - x0 + 0.8, 0.35, z1 - z0 + 0.4);
  // phosphor lines around the hall: base and roof edge
  for (const [w, d, x, z] of [[x1 - x0 + 0.8, 0.02, 0, z1 + 0.41], [0.02, z1 - z0, x0 - 0.41, (z0 + z1) / 2 + 0.2], [0.02, z1 - z0, x1 + 0.41, (z0 + z1) / 2 + 0.2]] as const) {
    accentStrip(k, A, w, 0.1, d, x, F + H + 0.17, z);
  }
  for (const sx of [-1, 1]) accentStrip(k, A, 9.2, 0.06, 0.02, sx * 6.4, F + 0.4, z1 + 0.011);

  // radar table in the middle: a round console with a glowing sweep
  k.cyl('metal_dark', 1.9, 0.9, 0, F + 0.45, 3.2, { seg: 16 });
  k.cyl('brass', 1.98, 0.06, 0, F + 0.9, 3.2, { seg: 16 });
  k.cyl('glow_gold', 1.7, 0.02, 0, F + 0.945, 3.2, { seg: 16, solid: false, material: glowMat(A, 0.55) });
  for (const r of [0.6, 1.15]) k.mesh('glow_gold', new THREE.TorusGeometry(r, 0.02, 4, 28), 0, F + 0.97, 3.2, { rx: Math.PI / 2, hint: 'trimesh', material: glowA, shadow: false });
  accentLight(k, A, 0, F + 2.4, 3.2, 1.0, 11);

  // analyst desks facing the wall of screens
  desk(k, -6.5, F, 1.2, 0);
  desk(k, 6.5, F, 1.2, 0);
  desk(k, -6.5, F, 6.2, Math.PI);
  desk(k, 6.5, F, 6.2, Math.PI);
  // the wall of screens (back wall, either side of the door into the tower)
  screen(k, p, 0, -6, F + 3.1, z0 + 0.36, 6.2, 0, { lightColor: A2 });
  screen(k, p, 1, 6, F + 3.1, z0 + 0.36, 6.2, 0, { lightColor: A2 });
  screen(k, p, 2, x0 + 0.36, F + 2.4, 3.4, 4.2, Math.PI / 2, { lightColor: 0xb9c0dd });
  plaque(k, p, 8.4, F + 1.55, z1 - 0.36, Math.PI, 1.6);
  logoPlate(k, p, -8.4, F + 1.9, z1 - 0.36, 1.2, Math.PI);

  // mezzanine along the east wall with stairs (upper loot, a firing position over the hall)
  const MZ = F + 3.3;
  k.slab('metal_dark', 6.6, MZ - 0.25, -5.65, 4.05, 0.25, 9.2);
  k.box('glass', 0.06, 1.0, 9.2, 6.6, MZ + 0.5, -1.05, { shadow: false });
  k.box('brass', 0.1, 0.06, 9.2, 6.6, MZ + 1.03, -1.05);
  k.stairs('metal_dark', 8.6, F, 9.2, 1.9, 3.3, 5.5, Math.PI / 2);
  k.slab('metal_dark', 6.6, MZ - 0.25, 3.55, 4.05, 0.25, 0.3);
  accentStrip(k, A, 0.02, 0.06, 9.2, 6.588, MZ - 0.12, -1.05);

  // interior light
  for (const [x, z] of [[-5.5, 6], [-5.5, -1.5], [3, 6.5]] as const) {
    k.box('metal_trim', 2.2, 0.07, 0.3, x, F + H - 0.035, z);
    k.box('glow_gold', 2.0, 0.012, 0.22, x, F + H - 0.076, z, { solid: false, material: glowMat(0xfff1dd, 2.2) });
    k.light(x, F + H - 0.7, z, 'interior', 0xffe9c8, 0.9, 12);
  }
  accentLight(k, A2, 8.6, MZ + 1.6, -2, 0.7, 9);

  // ------------------------------------------------------------------ the tower shaft (back): a room at its foot holds the cache
  const tx0 = -3.5, tx1 = 3.5, tz0 = -13, tz1 = -6, TH = 20;
  k.slab('tiles_dark', tx0, 0, tz0, 7, F, 7);
  k.room('concrete_dark', tx0, tz0, tx1, tz1, F, TH, { s: [{ at: 3.5, w: 2.6, h: 2.7 }] }, { t: 0.5 });
  k.slab('concrete_dark', tx0 + 0.5, F + 3.6, tz0 + 0.5, 6, 0.3, 6);
  k.cache(0, F, -10.6, 0);
  accentLight(k, A, 0, F + 2.6, -9.2, 0.8, 7);
  accentStrip(k, A, 5.6, 0.05, 0.02, 0, F + 3.3, tz0 + 0.511);
  // vertical light lines up the four corners of the shaft
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    k.box('glow_gold', 0.12, TH - 7, 0.12, sx * 3.52, F + 7 + (TH - 7) / 2, -9.5 + sz * 3.52, { material: glowA, shadow: false });
  }
  for (const y of [9, 13, 17]) k.box('metal_trim', 7.3, 0.3, 7.3, 0, F + y, -9.5);

  // observation ring: an octagonal deck with a glowing rim
  const DY = F + TH;
  k.cyl('metal_dark', 8, 0.6, 0, DY + 0.3, -9.5, { seg: 8, ry: Math.PI / 8 });
  k.cyl('concrete_dark', 5.2, 1.2, 0, DY - 0.6, -9.5, { seg: 8, ry: Math.PI / 8, rTop: 8 });
  const ap = 8 * Math.cos(Math.PI / 8);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const px = Math.sin(a) * (ap + 0.011), pz = -9.5 + Math.cos(a) * (ap + 0.011);
    accentStrip(k, A, 5.9, 0.16, 0.02, px, DY + 0.3, pz, a);
    // parapet posts and rail on top of the deck
    k.box('metal_trim', 6.3, 0.9, 0.12, Math.sin(a) * (ap - 0.2), DY + 1.05, -9.5 + Math.cos(a) * (ap - 0.2), { ry: a });
  }
  // upper shaft, yoke and the dish
  k.cyl('concrete_dark', 2.4, 5.4, 0, DY + 3.3, -9.5, { seg: 12, rTop: 1.7 });
  for (const y of [1.6, 3.2, 4.8]) k.cyl('glow_gold', 2.3 - y * 0.12, 0.12, 0, DY + 0.6 + y, -9.5, { seg: 12, material: glowA, shadow: false });
  k.box('metal_trim', 5.2, 0.5, 0.7, 0, DY + 6.25, -9.5);
  for (const sx of [-1, 1]) k.box('metal_trim', 0.5, 2.6, 0.7, sx * 2.35, DY + 7.5, -9.5);
  const dish = new THREE.CylinderGeometry(3.4, 0.5, 1.3, 18);
  k.mesh('metal_green', dish, 0, DY + 8.2, -8.9, { rx: 1.05, hint: 'hull' });
  k.cyl('metal_trim', 0.09, 2.6, 0, DY + 9.2, -7.5, { rx: 1.05, seg: 6 });
  k.mesh('glow_gold', new THREE.SphereGeometry(0.26, 10, 8), 0, DY + 9.85, -6.4, { hint: 'hull', material: glowA2, shadow: false });
  // mast and beacon
  k.cyl('metal_trim', 0.14, 4.4, 0, DY + 11.0, -10.6, { seg: 6 });
  k.mesh('glow_gold', new THREE.SphereGeometry(0.22, 8, 6), 0, DY + 13.3, -10.6, { hint: 'hull', material: glowMat(0xff5a3c, 3), shadow: false });

  // ------------------------------------------------------------------ outside
  mural(k, p.images.billboard, x0 - 0.012, F + 3.1, -0.8, 8, -Math.PI / 2, 2, 0.8);
  poster(k, p, x1 + 0.06, F + 2.3, 1.45, Math.PI / 2, 2.4);
  wallLamp(k, 0, F + 3.6, z1 + 0.36, 0, 1, A2);
  wallLamp(k, x0 - 0.36, F + 3.6, 5.5, -1, 0, A2);
  accentLight(k, A2, 0, 3, 13, 1.0, 14);
  accentLight(k, A, 0, 12, -18, 1.0, 22);

  k.lootAt(-8, F + 0.3, 8, 1);
  k.lootAt(-3.2, F + 0.3, -2.8, 1);
  k.lootAt(4, F + 0.3, 8, 1);
  k.lootAt(-8.6, F + 0.3, -3.5, 1);
  k.lootAt(8.6, MZ + 0.3, -3.6, 1);
  k.lootAt(8.6, MZ + 0.3, 1.6, 1);

  return {
    kit: k,
    doors: [[0, F, z1 + 1.2], [x0 - 1.2, F, 5.5], [x1 + 1.2, F, -2]],
    signs: [{ x: 0, y: F + H + 0.35 + 1.25, z: z1 + 0.2, yaw: 0, width: 9 }],
    props: [
      { name: 'lamp', x: -15, z: 15, ry: Math.PI }, { name: 'lamp', x: 15, z: 15, ry: Math.PI },
      { name: 'crateTall', x: 14.5, z: -4 }, { name: 'crate', x: 15.8, z: -5.6, ry: 0.3 }, { name: 'acUnit', x: -14.5, z: -9, ry: Math.PI / 2 },
      { name: 'lowWall', x: -6, z: 15.5 }, { name: 'lowWall', x: 6, z: 15.5 }, { name: 'bollard', x: -2.6, z: 13 }, { name: 'bollard', x: 2.6, z: 13 },
      { name: 'palm', x: -17, z: 2 }, { name: 'palm', x: 18, z: 8 }, { name: 'spool', x: 9, z: -15 }, { name: 'barrel', x: -8, z: -15.5 },
    ],
    hx: 11.4, hz: 13,
    height: TH + 14,
    effects: [
      { kind: 'sweep', at: [0, DY + 0.75, -9.5], radius: 19, color: A, speed: 0.9 },
      { kind: 'sweep', at: [0, F + 1.0, 3.2], radius: 1.7, color: A, speed: 2.2 },
      { kind: 'beacon', at: [0, DY + 13.3, -10.6], color: 0xff5a3c, size: 2.6 },
      { kind: 'beacon', at: [0, DY + 9.85, -6.4], color: A2, size: 2.0 },
    ],
  };
};
