import * as THREE from 'three';
import { Kit, type BuildCtx, type LightSite, type Placement } from './kit';
import { display, imageMat, logoPlate, plaque, accentStrip, panel, textMat } from './brand';
import { glowMat } from './materials';
import { PROJECTS, STREETS, type ProjectConfig, type RoomConfig } from '../config/projects';
import { ISLAND, PLAZA, PROJECT_LOTS, PROMENADE, ROADS_X, ROADS_Z } from './layout';

/**
 * Street dressing that makes the roads between the lots part of the same world: billboards for the eight
 * projects, gantries and corner signs carrying the street names, lamp banners, the plaza's walk of projects.
 * Everything is built with Kits, so each piece gets its collider from its own geometry.
 */

const LOT_TOP = 0.14;
type Rect = { x0: number; x1: number; z0: number; z1: number };

/** The project whose lot is nearest to a point (streets take the colours of the lots they pass). */
export function nearestProject(x: number, z: number): ProjectConfig {
  let best = 0, bd = Infinity;
  PROJECT_LOTS.forEach((l, i) => {
    const dx = Math.max(l.x0 - x, 0, x - l.x1), dz = Math.max(l.z0 - z, 0, z - l.z1);
    const d = Math.hypot(dx, dz);
    if (d < bd) { bd = d; best = i; }
  });
  return PROJECTS[best];
}

/** Which named street a point is on, or null when it is not on a road. */
export function streetAt(x: number, z: number): string | null {
  if (z > ISLAND.z1 + 0.5) return x < 0 ? STREETS.pierWest : STREETS.pierEast;
  if (z > PROMENADE.z0) return STREETS.promenade;
  if (Math.abs(z - ROADS_Z[2]) <= 5.6) return STREETS.eastWestSouth;
  if (Math.abs(z - ROADS_Z[1]) <= 5.6) return STREETS.eastWestMiddle;
  if (Math.abs(z - ROADS_Z[0]) <= 5.6) return STREETS.eastWestNorth;
  if (Math.abs(x - ROADS_X[0]) <= 5.6) return STREETS.northSouthWest;
  if (Math.abs(x - ROADS_X[1]) <= 5.6) return STREETS.northSouthEast;
  return null;
}

const streetProject = (street: string) => PROJECTS.find((p) => p.street === street) ?? PROJECTS[0];

function billboard(ctx: BuildCtx, front: ProjectConfig | RoomConfig, back: ProjectConfig | RoomConfig, x: number, z: number, yaw: number, lights: LightSite[]) {
  const k = new Kit(`billboard-${front.id}`, 'prop', x, z, yaw, LOT_TOP);
  const W = 8, H = 4, Y = 6.4;
  for (const sx of [-1, 1]) {
    k.box('metal_trim', 0.34, Y - H / 2, 0.34, sx * 2.6, (Y - H / 2) / 2, 0);
    k.box('concrete_dark', 0.9, 0.3, 0.9, sx * 2.6, 0.15, 0);
  }
  k.box('metal_dark', W + 0.3, H + 0.3, 0.36, 0, Y, 0);
  display(k, front.images.billboard, 0, Y, 0.18, W, 0, { aspect: 2, frame: false, intensity: 1.15 });
  display(k, back.images.billboard, 0, Y, -0.18, W, Math.PI, { aspect: 2, frame: false, intensity: 1.15 });
  k.box('metal_trim', W + 0.5, 0.14, 0.9, 0, Y + H / 2 + 0.22, 0);
  accentStrip(k, front.accent, W, 0.08, 0.02, 0, Y - H / 2 - 0.1, 0.191);
  accentStrip(k, back.accent, W, 0.08, 0.02, 0, Y - H / 2 - 0.1, -0.191);
  k.light(0, 3.2, 3.2, 'street', front.accent, 0.85, 15);
  lights.push(...k.lights);
  k.build(ctx);
}

/** Gantry across a street carrying its name in neon, in the colours of the project the street is named after. */
function gantry(ctx: BuildCtx, street: string, x: number, z: number, alongX: boolean, lights: LightSite[]) {
  const p = streetProject(street);
  const k = new Kit(`gantry-${p.id}`, 'prop', x, z, alongX ? Math.PI / 2 : 0, 0);
  const span = 13.2, Y = 6.6;
  for (const sx of [-1, 1]) {
    k.box('metal_trim', 0.42, Y, 0.42, sx * (span / 2), Y / 2, 0);
    k.box('concrete_dark', 1.0, 0.5, 1.0, sx * (span / 2), 0.25, 0);
    logoPlate(k, p, sx * (span / 2 - 1.3), Y, 0.36, 1.1, 0, 'metal_dark');
    logoPlate(k, p, sx * (span / 2 - 1.3), Y, -0.36, 1.1, Math.PI, 'metal_dark');
  }
  k.box('metal_dark', span + 0.6, 1.0, 0.6, 0, Y, 0);
  const name = textMat(street, p.accent, 8.6, 0.8, 0x040806, 2.6);
  panel(k, name, 8.6, 0.8, 0, Y, 0.3, 0);
  panel(k, name, 8.6, 0.8, 0, Y, -0.3, Math.PI);
  accentStrip(k, p.accent, span + 0.6, 0.07, 0.62, 0, Y - 0.535, 0, 0, 2.8);
  k.light(0, Y - 1.4, 0, 'street', p.accent, 0.9, 16);
  lights.push(...k.lights);
  k.build(ctx);
}

/** Corner signpost with two street-name blades. */
function signpost(ctx: BuildCtx, x: number, z: number, nsStreet: string, ewStreet: string) {
  const k = new Kit('street-sign', 'prop', x, z, 0, LOT_TOP);
  k.cyl('metal_trim', 0.07, 3.9, 0, 1.95, 0, { seg: 8 });
  k.cyl('concrete_dark', 0.24, 0.2, 0, 0.1, 0, { seg: 8 });
  const blade = (street: string, y: number, ry: number) => {
    const p = streetProject(street);
    k.box('metal_dark', 2.5, 0.44, 0.07, 0, y, 0, { ry });
    const m = textMat(street, p.accent, 2.4, 0.38, 0x06100c, 2.2);
    panel(k, m, 2.4, 0.38, Math.sin(ry) * 0.035, y, Math.cos(ry) * 0.035, ry);
    panel(k, m, 2.4, 0.38, -Math.sin(ry) * 0.035, y, -Math.cos(ry) * 0.035, ry + Math.PI);
  };
  blade(nsStreet, 3.55, Math.PI / 2); // reads along the north-south street
  blade(ewStreet, 3.05, 0);
  k.build(ctx);
}

/** The plaza's walk of projects: a ring of totems, one per project, with its mark and plaque. */
function walkOfProjects(ctx: BuildCtx, lights: LightSite[]) {
  const all: (ProjectConfig | RoomConfig)[] = PROJECTS.flatMap((p) => [p, ...(p.rooms ?? [])]);
  const k = new Kit('walk-of-projects', 'prop', PLAZA.cx, PLAZA.cz, 0, LOT_TOP);
  const R = 14.5;
  all.forEach((p, i) => {
    const a = (i / all.length) * Math.PI * 2;
    const x = Math.sin(a) * R, z = Math.cos(a) * R;
    const ry = a + Math.PI; // facing the beacon
    const fx = Math.sin(ry), fz = Math.cos(ry);
    k.box('metal_dark', 1.9, 3.0, 0.4, x, 1.5, z, { ry });
    k.box('brass', 2.0, 0.08, 0.5, x, 3.04, z, { ry });
    logoPlate(k, p, x + fx * 0.25, 2.25, z + fz * 0.25, 1.1, ry, 'metal_trim');
    plaque(k, p, x + fx * 0.26, 0.98, z + fz * 0.26, ry, 1.7);
    display(k, p.images.poster, x - fx * 0.2, 1.62, z - fz * 0.2, 1.7, ry + Math.PI, { aspect: 2 / 3, frame: false, intensity: 0.9 });
    accentStrip(k, p.accent, 1.9, 0.06, 0.02, x + fx * 0.211, 0.2, z + fz * 0.211, ry, 2.6);
    k.light(x + fx * 1.6, 1.6, z + fz * 1.6, 'accent', p.accent, 0.7, 8);
  });
  lights.push(...k.lights);
  k.build(ctx);
}

/** Painted street names on the road surface (flush paint, no collider). */
function roadNames(ctx: BuildCtx) {
  const k = new Kit('road-names', 'ground');
  const put = (street: string, x: number, z: number, alongX: boolean) => {
    const p = streetProject(street);
    const m = textMat(street, 0xd8d0b4, 9, 1.5, null, 0.5);
    const g = new THREE.PlaneGeometry(9, 1.5);
    g.rotateX(-Math.PI / 2);
    if (!alongX) g.rotateY(Math.PI / 2);
    k.mesh('paint', g, x + (alongX ? 0 : 2.6), 0.012, z + (alongX ? 2.6 : 0), { solid: false, keepUV: true, material: m, shadow: false, hint: 'box' });
    // an accent bar under the name
    k.box('paint', alongX ? 9 : 0.18, 0.012, alongX ? 0.18 : 9, x + (alongX ? 0 : 1.4), 0.008, z + (alongX ? 1.4 : 0), { solid: false, shadow: false, material: glowMat(p.accent, 0.9) });
  };
  for (const z of [-86, -16, 46]) { put(STREETS.northSouthWest, ROADS_X[0], z, false); put(STREETS.northSouthEast, ROADS_X[1], z, false); }
  for (const x of [-84, 0, 84]) { put(STREETS.eastWestNorth, x, ROADS_Z[0], true); put(STREETS.eastWestMiddle, x, ROADS_Z[1], true); put(STREETS.eastWestSouth, x, ROADS_Z[2], true); }
  return k.build(ctx);
}

/**
 * Build the fixed street dressing. Returns the ground areas it occupies so that randomly scattered props keep clear.
 */
export function dressStreets(ctx: BuildCtx, lights: LightSite[]): Rect[] {
  const occupied: Rect[] = [];
  const keep = (x: number, z: number, r: number) => occupied.push({ x0: x - r, x1: x + r, z0: z - r, z1: z + r });

  // billboards on the lot corners, turned towards the crossings
  const P = PROJECTS;
  const rooms = P.flatMap((p) => p.rooms ?? []);
  const sites: [number, number, number, ProjectConfig | RoomConfig, ProjectConfig | RoomConfig][] = [
    [-57.5, -61.5, Math.PI / 4, P[5], P[0]], //   NW crossing, on Juryoku's corner: Budokai / Darb City
    [57.5, -61.5, -Math.PI / 4, P[4], P[7]], //   NE crossing, on Scouter's corner: Ki / Scouter
    [-38.5, -42.5, (-3 * Math.PI) / 4, P[3], P[1]], // Darb City's NW corner: Juryoku / YellowShifts
    [38.5, -42.5, (3 * Math.PI) / 4, P[7], P[5]], //   Darb City's NE corner: Scouter / Budokai
    [-38.5, 8.5, -Math.PI / 4, P[1], P[6]], //    Darb City's SW corner: YellowShifts / Sennin
    [38.5, 8.5, Math.PI / 4, P[2], P[4]], //      Darb City's SE corner: Kinton / Ki
    [-38.5, 27.5, (-3 * Math.PI) / 4, P[0], rooms[0] ?? P[5]], // Sennin's NW corner: Darb City / Capsule
    [38.5, 27.5, (3 * Math.PI) / 4, P[6], rooms[1] ?? P[5]], //  Sennin's NE corner: Sennin / Genki
    [-57.5, 65.5, (3 * Math.PI) / 4, P[2], P[3]], // plaza's SE corner: Kinton / Juryoku
    [57.5, 65.5, (-3 * Math.PI) / 4, P[0], P[2]], //  Kinton's SW corner: Darb City / Kinton
  ];
  for (const [x, z, yaw, a, b] of sites) { billboard(ctx, a, b, x, z, yaw, lights); keep(x, z, 4.6); }

  // gantries: one or two per street, mid-block
  gantry(ctx, STREETS.northSouthWest, ROADS_X[0], -100, false, lights);
  gantry(ctx, STREETS.northSouthWest, ROADS_X[0], 48, false, lights);
  gantry(ctx, STREETS.northSouthEast, ROADS_X[1], -100, false, lights);
  gantry(ctx, STREETS.northSouthEast, ROADS_X[1], 48, false, lights);
  gantry(ctx, STREETS.eastWestNorth, -84, ROADS_Z[0], true, lights);
  gantry(ctx, STREETS.eastWestNorth, 84, ROADS_Z[0], true, lights);
  gantry(ctx, STREETS.eastWestMiddle, -84, ROADS_Z[1], true, lights);
  gantry(ctx, STREETS.eastWestMiddle, 84, ROADS_Z[1], true, lights);
  gantry(ctx, STREETS.eastWestSouth, -20, ROADS_Z[2], true, lights);
  gantry(ctx, STREETS.eastWestSouth, 84, ROADS_Z[2], true, lights);
  for (const x of ROADS_X) for (const z of [-100, 48]) { keep(x - 6.6, z, 1.2); keep(x + 6.6, z, 1.2); }
  for (const [x, z] of [[-84, ROADS_Z[0]], [84, ROADS_Z[0]], [-84, ROADS_Z[1]], [84, ROADS_Z[1]], [-20, ROADS_Z[2]], [84, ROADS_Z[2]]]) { keep(x, z - 6.6, 1.2); keep(x, z + 6.6, 1.2); }

  // corner signposts at every crossing
  const NS = [STREETS.northSouthWest, STREETS.northSouthEast], EW = [STREETS.eastWestNorth, STREETS.eastWestMiddle, STREETS.eastWestSouth];
  ROADS_X.forEach((rx, i) => ROADS_Z.forEach((rz, j) => {
    for (const [sx, sz] of [[1, 1], [-1, -1]] as const) {
      const x = rx + sx * 6.9, z = rz + sz * 6.9;
      signpost(ctx, x, z, NS[i], EW[j]);
      keep(x, z, 0.9);
    }
  }));
  // the promenade and the piers carry their names too
  for (const x of [-100, -30, 40, 104]) {
    const k = new Kit('promenade-sign', 'prop', x, PROMENADE.z0 + 1.4, 0, LOT_TOP);
    const p = streetProject(STREETS.promenade);
    k.box('metal_dark', 5.2, 0.9, 0.3, 0, 2.6, 0);
    for (const sx of [-1, 1]) k.box('metal_trim', 0.22, 2.2, 0.22, sx * 2.2, 1.1, 0);
    const m = textMat(STREETS.promenade, p.accent, 5, 0.7, 0x040806, 2.4);
    panel(k, m, 5, 0.7, 0, 2.6, 0.15, 0);
    panel(k, m, 5, 0.7, 0, 2.6, -0.15, Math.PI);
    k.build(ctx);
    keep(x, PROMENADE.z0 + 1.4, 3);
  }
  for (const [px, street] of [[-78, STREETS.pierWest], [62, STREETS.pierEast]] as const) {
    const p = streetProject(street);
    const k = new Kit('pier-sign', 'prop', px, ISLAND.z1 - 1.6, 0, LOT_TOP);
    for (const sx of [-1, 1]) k.box('wood_dark', 0.3, 4.2, 0.3, sx * 3.2, 2.1, 0);
    k.box('wood_dark', 7.2, 0.9, 0.34, 0, 4.0, 0);
    const m = textMat(street, p.accent, 6.6, 0.7, 0x040806, 2.4);
    panel(k, m, 6.6, 0.7, 0, 4.0, 0.17, 0);
    panel(k, m, 6.6, 0.7, 0, 4.0, -0.17, Math.PI);
    k.light(0, 3, 1.5, 'accent', p.accent, 0.8, 10);
    lights.push(...k.lights);
    k.build(ctx);
    keep(px - 3.2, ISLAND.z1 - 1.6, 0.8);
    keep(px + 3.2, ISLAND.z1 - 1.6, 0.8);
  }

  walkOfProjects(ctx, lights);
  for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; keep(PLAZA.cx + Math.sin(a) * 14.5, PLAZA.cz + Math.cos(a) * 14.5, 1.8); }
  roadNames(ctx);
  return occupied;
}

/** Banners on the street lamps, each in the colours of the project whose lot it stands by. */
export function lampBanners(ctx: BuildCtx, lamps: Placement[]) {
  const k = new Kit('lamp-banners', 'prop');
  lamps.forEach((l) => {
    const p = nearestProject(l.x, l.z);
    const ry = l.ry ?? 0;
    const y0 = l.y ?? 0;
    // lamp-local: the arm reaches along +Z over the road; the banner hangs behind the pole, edge-on to the road
    const at = (lx: number, lz: number): [number, number] => [l.x + lx * Math.cos(ry) + lz * Math.sin(ry), l.z - lx * Math.sin(ry) + lz * Math.cos(ry)];
    const [ax, az] = at(0, -0.5);
    k.box('metal_trim', 0.05, 0.05, 1.0, ax, y0 + 5.5, az, { ry });
    const [bx, bz] = at(0, -0.6);
    k.box('fabric_green', 0.05, 2.2, 0.88, bx, y0 + 4.36, bz, { ry });
    const img = imageMat(p.images.banner, 0.85);
    const h = 2.2, w = 0.88;
    for (const s of [-1, 1]) {
      const [fx, fz] = at(s * 0.031, -0.6);
      const g = new THREE.PlaneGeometry(w, h);
      k.add('glow_gold', g, new THREE.Matrix4().compose(new THREE.Vector3(fx, y0 + 4.36, fz), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry + s * Math.PI / 2), new THREE.Vector3(1, 1, 1)),
        { solid: false, keepUV: true, material: img, shadow: false, hint: 'box' });
    }
  });
  k.build(ctx);
}
