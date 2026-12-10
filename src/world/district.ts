import * as THREE from 'three';
import { Kit, type BuildCtx, type LightSite, type LootSpot, type Placement, PropSet } from './kit';
import { createPropSets, type PropName } from './props';
import { buildProject, type BuildingInfo } from './buildings';
import { ISLAND, LOTS, PLAZA, PROJECT_LOTS, PROMENADE, ROADS_X, ROADS_Z, ROAD_HALF } from './layout';
import { WORLD } from '../config/tuning';
import { dressStreets, lampBanners, nearestProject } from './dressing';
import { Rng } from '../core/math';
import type { Solid } from '../physics/physics';

export interface District {
  buildings: BuildingInfo[];
  lights: LightSite[];
  loot: LootSpot[];
  props: Record<PropName, PropSet>;
  /** Open-air points suitable for landing / spawning. */
  openPoints: THREE.Vector3[];
  carSpawn: { x: number; z: number; yaw: number };
  ground: Solid;
  /** Solid cover props usable by bots. */
  coverSolids: Solid[];
}

interface Footprint { x0: number; x1: number; z0: number; z1: number }

const LOT_TOP = 0.14;
/** Parked on the south side of the middle street, facing east along the plaza. */
const CAR_SPAWN = { x: -14, z: 18 + 2.6, yaw: -Math.PI / 2 };

export async function buildDistrict(ctx: BuildCtx, seed = 7, only: number | null = null): Promise<District> {
  const rng = new Rng(seed);
  const lights: LightSite[] = [];
  const loot: LootSpot[] = [];
  const blocked: Footprint[] = [];
  const placed: { x: number; z: number; r: number }[] = [];

  // ------------------------------------------------------------------ ground
  const g = new Kit('island', 'ground');
  const iw = ISLAND.x1 - ISLAND.x0, id = ISLAND.z1 - ISLAND.z0;
  // Road-level base slab: its top is the street surface.
  g.slab('asphalt', ISLAND.x0, -6, ISLAND.z0, iw, 6, id);
  // Lots (raised kerb height).
  LOTS.forEach((l, i) => g.slab(i === 4 ? 'plaza' : 'paving', l.x0, 0, l.z0, l.x1 - l.x0, LOT_TOP, l.z1 - l.z0));
  g.slab('paving', PROMENADE.x0, 0, PROMENADE.z0, PROMENADE.x1 - PROMENADE.x0, LOT_TOP, PROMENADE.z1 - PROMENADE.z0);
  // Seawall faces + coping around the island edge.
  const wallT = 0.9;
  g.slab('concrete', ISLAND.x0 - wallT, -6, ISLAND.z0 - wallT, iw + wallT * 2, 6.5, wallT); // north
  g.slab('concrete', ISLAND.x0 - wallT, -6, ISLAND.z0, wallT, 6.5, id); // west
  g.slab('concrete', ISLAND.x1, -6, ISLAND.z0, wallT, 6.5, id); // east
  g.slab('concrete', ISLAND.x0 - wallT, -6, ISLAND.z1, iw + wallT * 2, 6.14, wallT); // south quay face (flush with promenade)
  g.build(ctx);

  // Lane markings & crossings: flat paint hugging the road surface (no collider of their own).
  const paint = new Kit('road-markings', 'ground');
  for (const rx of ROADS_X) {
    for (let z = ISLAND.z0 + 4; z < ISLAND.z1 - 4; z += 6) {
      if (ROADS_Z.some((rz) => Math.abs(z - rz) < ROAD_HALF + 2)) continue;
      paint.box('paint', 0.16, 0.012, 2.6, rx, 0.008, z, { solid: false, shadow: false });
    }
  }
  for (const rz of ROADS_Z) {
    for (let x = ISLAND.x0 + 4; x < ISLAND.x1 - 4; x += 6) {
      if (ROADS_X.some((rx) => Math.abs(x - rx) < ROAD_HALF + 2)) continue;
      paint.box('paint', 2.6, 0.012, 0.16, x, 0.008, rz, { solid: false, shadow: false });
    }
  }
  for (const rx of ROADS_X) for (const rz of ROADS_Z) {
    for (const side of [-1, 1]) {
      for (let i = -4; i <= 4; i++) {
        paint.box('paint', 0.5, 0.012, 2.4, rx + i * 1.0, 0.008, rz + side * (ROAD_HALF + 2.2), { solid: false, shadow: false });
        paint.box('paint', 2.4, 0.012, 0.5, rx + side * (ROAD_HALF + 2.2), 0.008, rz + i * 1.0, { solid: false, shadow: false });
      }
    }
  }
  // gold kerb accents around the plaza
  const p = PLAZA;
  // plaza dressing was authored for an 85 x 59 m lot; scale it to whichever lot is the plaza
  const kx = (p.x1 - p.x0) / 85, kz = (p.z1 - p.z0) / 59;
  for (const [x, z, sx, sz] of [[p.cx, p.z0 + 0.25, p.x1 - p.x0, 0.3], [p.cx, p.z1 - 0.25, p.x1 - p.x0, 0.3], [p.x0 + 0.25, p.cz, 0.3, p.z1 - p.z0], [p.x1 - 0.25, p.cz, 0.3, p.z1 - p.z0]] as const) {
    paint.box('paint_gold', sx, 0.012, sz, x, LOT_TOP + 0.007, z, { solid: false, shadow: false });
  }
  const ground = paint.build(ctx);

  // ------------------------------------------------------------------ sea bed, slipway, piers, railings
  const sea = new Kit('seabed', 'ground');
  sea.box('seabed', 700, 1, 700, 0, WORLD.seabed - 0.5, 0, { surface: 'water' });
  sea.build(ctx);

  const quay = new Kit('quay', 'prop');
  // Slipway: a ramp from the promenade down under the water so swimmers can get out.
  const slipX = -14, slipW = 9, slipLen = 17, slipDrop = 3.7;
  const slipAng = Math.atan2(slipDrop, slipLen);
  quay.box('concrete', slipW, 0.5, Math.hypot(slipLen, slipDrop), slipX, LOT_TOP - slipDrop / 2 - 0.25 * Math.cos(slipAng), ISLAND.z1 + wallT + slipLen / 2 - 0.2, { rx: slipAng });
  for (const sx of [-1, 1]) quay.box('concrete_dark', 0.5, 4.6, slipLen + 1, slipX + sx * (slipW / 2 + 0.25), -1.9, ISLAND.z1 + wallT + slipLen / 2);
  // Two timber piers.
  for (const px of [-78, 62]) {
    const len = 26, w = 5.5;
    quay.slab('wood', px - w / 2, LOT_TOP - 0.22, ISLAND.z1 + wallT, w, 0.22, len);
    for (let i = 0; i <= 4; i++) for (const sx of [-1, 1]) {
      quay.cyl('wood_dark', 0.2, 6.2, px + sx * (w / 2 - 0.3), -2.9, ISLAND.z1 + wallT + 1 + i * 6, { seg: 8 });
    }
    // a boarding ramp off the pier head, so swimmers can climb out here as well as at the slipway
    const rDrop = 3.1, rLen = 6, rAng = Math.atan2(rDrop, rLen);
    quay.box('wood', 2.6, 0.3, Math.hypot(rLen, rDrop), px, LOT_TOP - rDrop / 2 - 0.15 * Math.cos(rAng), ISLAND.z1 + wallT + len + rLen / 2 - 0.12, { rx: rAng });
    // pier-end hut: small cover + loot
    quay.box('wood_dark', 3.2, 1.1, 0.35, px, LOT_TOP + 0.55, ISLAND.z1 + wallT + len - 2.2);
    quay.lootAt(px, LOT_TOP + 0.3, ISLAND.z1 + wallT + len - 4, 1);
  }
  // Perimeter railing on the three non-harbour sides (posts + rails, all solid).
  const rail = (x1: number, z1: number, x2: number, z2: number) => {
    const len = Math.hypot(x2 - x1, z2 - z1);
    const n = Math.round(len / 4);
    const ry = Math.atan2(-(z2 - z1), x2 - x1);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      quay.box('metal_trim', 0.12, 1.1, 0.12, x1 + (x2 - x1) * t, 1.05, z1 + (z2 - z1) * t);
    }
    for (const y of [1.0, 1.52]) quay.box('metal_trim', len, 0.07, 0.07, (x1 + x2) / 2, y, (z1 + z2) / 2, { ry });
    quay.box('brass', len, 0.05, 0.12, (x1 + x2) / 2, 1.62, (z1 + z2) / 2, { ry, solid: false });
  };
  const e = wallT / 2;
  rail(ISLAND.x0 - e, ISLAND.z0 - e, ISLAND.x1 + e, ISLAND.z0 - e);
  rail(ISLAND.x0 - e, ISLAND.z0 - e, ISLAND.x0 - e, ISLAND.z1 + e);
  rail(ISLAND.x1 + e, ISLAND.z0 - e, ISLAND.x1 + e, ISLAND.z1 + e);
  loot.push(...quay.loot);
  quay.build(ctx);

  // Containment field: the hard edge of the playable world, out over the water.
  const bnd = new Kit('containment', 'boundary');
  const B = WORLD.boundary;
  // Invisible from afar; a gold lattice fades in only when you get close to the edge of the world.
  const fieldMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false,
    vertexShader: /* glsl */ `varying vec3 vW; void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */ `varying vec3 vW;
      void main(){ float d = distance(cameraPosition, vW); float near = smoothstep(34.0, 4.0, d);
        if (near <= 0.001) discard;
        vec2 g = abs(fract(vec2(vW.x + vW.z, vW.y) / 3.0) - 0.5);
        float line = smoothstep(0.46, 0.5, max(g.x, g.y));
        float a = (line * 0.55 + 0.05) * near;
        gl_FragColor = vec4(vec3(1.0, 0.77, 0.37) * a, a); }`,
  });
  fieldMat.name = 'containment';
  for (const [x, z, sx, sz] of [[0, -B, B * 2, 1], [0, B, B * 2, 1], [-B, 0, 1, B * 2], [B, 0, 1, B * 2]] as const) {
    bnd.box('glass', sx, 80, sz, x, 30, z, { material: fieldMat, shadow: false, surface: 'energy', keepUV: true });
  }
  bnd.build(ctx);

  // ------------------------------------------------------------------ buildings
  const buildings: BuildingInfo[] = [];
  for (let i = 0; i < PROJECT_LOTS.length; i++) {
    if (only !== null && only !== i) continue;
    const b = await buildProject(i, PROJECT_LOTS[i], ctx);
    buildings.push(b);
    lights.push(...b.lights);
    loot.push(...b.loot);
    blocked.push({ x0: b.x0 - 1.2, x1: b.x1 + 1.2, z0: b.z0 - 1.2, z1: b.z1 + 1.2 });
    // keep random yard props out of the doorways
    for (const d of b.doors) blocked.push({ x0: d.x - 2.6, x1: d.x + 2.6, z0: d.z - 2.6, z1: d.z + 2.6 });
  }

  // ------------------------------------------------------------------ plaza beacon (the island's landmark)
  if (only === null) {
    const b = new Kit('plaza-beacon', 'prop', PLAZA.cx, PLAZA.cz, 0, LOT_TOP);
    b.cyl('marble_green', 4.6, 0.28, 0, 0.14, 0, { seg: 16 });
    b.cyl('concrete_dark', 3.1, 0.62, 0, 0.59, 0, { seg: 16 });
    b.cyl('brass', 3.18, 0.06, 0, 0.93, 0, { seg: 16 });
    b.cyl('glow_mint_soft', 2.75, 0.02, 0, 0.972, 0, { seg: 16, solid: false });
    // four-sided spire, turned 45 degrees, with a gold crown and three tilted orbit rings
    b.cyl('metal_dark', 0.95, 9.2, 0, 5.2, 0, { rTop: 0.34, seg: 4, ry: Math.PI / 4 });
    b.cyl('brass', 1.15, 0.3, 0, 1.05, 0, { rTop: 0.98, seg: 4, ry: Math.PI / 4 });
    b.cyl('glow_gold', 0.36, 1.5, 0, 10.55, 0, { rTop: 0.02, seg: 4, ry: Math.PI / 4 });
    b.cyl('glow_gold', 0.5, 0.12, 0, 9.74, 0, { seg: 4, ry: Math.PI / 4 });
    [[3.4, 2.5, 0.32, 0.1], [5.6, 1.9, -0.26, 0.5], [7.6, 1.35, 0.2, -0.4]].forEach(([y, r, rx, rz]) => {
      b.mesh('brass', new THREE.TorusGeometry(r, 0.07, 6, 28), 0, y, 0, { rx: Math.PI / 2 + rx, rz, hint: 'trimesh' });
      b.mesh('glow_gold', new THREE.TorusGeometry(r - 0.1, 0.025, 4, 28), 0, y, 0, { rx: Math.PI / 2 + rx, rz, hint: 'trimesh' });
    });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      b.box('glow_gold', 0.5, 0.05, 0.03, Math.cos(a) * 3.12, 0.6, Math.sin(a) * 3.12, { ry: -a + Math.PI / 2, solid: false });
      b.light(Math.cos(a + 0.78) * 4.2, 2.4, Math.sin(a + 0.78) * 4.2, 'accent', 0xffc46a, 1.15, 17);
    }
    b.light(0, 8.5, 0, 'street', 0xffc46a, 1.3, 26);
    lights.push(...b.lights);
    b.build(ctx);
    blocked.push({ x0: PLAZA.cx - 5.4, x1: PLAZA.cx + 5.4, z0: PLAZA.cz - 5.4, z1: PLAZA.cz + 5.4 });
  }

  // ------------------------------------------------------------------ street dressing (billboards, gantries, signs)
  if (only === null) blocked.push(...dressStreets(ctx, lights));

  // ------------------------------------------------------------------ props
  const props = createPropSets();
  const queue = new Map<PropName, Placement[]>();
  const put = (name: PropName, x: number, z: number, ry = 0, r = 0.9, y?: number, force = false): boolean => {
    if (!force) {
      for (const b of blocked) if (x > b.x0 - r && x < b.x1 + r && z > b.z0 - r && z < b.z1 + r) return false;
      for (const q of placed) if (Math.hypot(q.x - x, q.z - z) < q.r + r) return false;
    }
    placed.push({ x, z, r });
    let list = queue.get(name);
    if (!list) queue.set(name, (list = []));
    list.push({ x, y: y ?? groundAt(x, z), z, ry });
    return true;
  };
  const inLot = (x: number, z: number) => LOTS.some((l) => x >= l.x0 && x <= l.x1 && z >= l.z0 && z <= l.z1)
    || (x >= PROMENADE.x0 && x <= PROMENADE.x1 && z >= PROMENADE.z0 && z <= PROMENADE.z1);
  function groundAt(x: number, z: number) {
    return inLot(x, z) ? LOT_TOP : 0;
  }

  // The Toyota parks at the building that hosts it (the YellowShifts forecourt); keep that spot free of clutter.
  const carSpawn = buildings.find((b) => b.carSpawn)?.carSpawn ?? CAR_SPAWN;
  if (carSpawn === CAR_SPAWN) for (let i = 0; i <= 3; i++) placed.push({ x: CAR_SPAWN.x + i * 4.5, z: CAR_SPAWN.z, r: 3.2 });
  else placed.push({ x: carSpawn.x, z: carSpawn.z, r: 4.2 });

  // Building yard props first (they have authored positions).
  for (const b of buildings) for (const pr of b.props) put(pr.name, pr.at.x, pr.at.z, pr.at.ry ?? 0, 1.0, pr.at.y || undefined, true);

  // Street lamps: on the kerb, alternating sides, arm reaching over the road.
  for (const rx of ROADS_X) {
    let k = 0;
    for (let z = ISLAND.z0 + 10; z < ISLAND.z1 - 6; z += 21) {
      if (ROADS_Z.some((rz) => Math.abs(z - rz) < ROAD_HALF + 3)) continue;
      const side = k++ % 2 ? 1 : -1;
      put('lamp', rx + side * (ROAD_HALF + 0.9), z, side > 0 ? -Math.PI / 2 : Math.PI / 2, 0.5);
    }
  }
  for (const rz of ROADS_Z) {
    let k = 0;
    for (let x = ISLAND.x0 + 12; x < ISLAND.x1 - 6; x += 21) {
      if (ROADS_X.some((rx) => Math.abs(x - rx) < ROAD_HALF + 3)) continue;
      const side = k++ % 2 ? 1 : -1;
      put('lamp', x, rz + side * (ROAD_HALF + 0.9), side > 0 ? Math.PI : 0, 0.5);
    }
  }
  // Promenade lamps + palms + benches along the quay.
  for (let x = -112; x <= 112; x += 16) {
    // keep the slipway mouth (x = -14) clear
    const lx = Math.abs(x + 14) < 7 ? x - 6 : x;
    put('lamp', lx, PROMENADE.z1 - 2.2, Math.PI, 0.5);
    put('palm', x + 8, PROMENADE.z0 + 3.0, rng.range(0, 6.28), 1.2);
    if (Math.abs(x + 3 + 14) > 7) put('bench', x + 3, PROMENADE.z1 - 3.4, Math.PI, 1.3);
  }
  for (let x = -116; x <= 116; x += 7.5) if (Math.abs(x + 14) > 7) put('bollard', x, PROMENADE.z1 - 0.7, 0, 0.3);
  for (const px of [-78, 62]) for (let i = 0; i < 5; i++) for (const sx of [-1, 1]) {
    put('pierPost', px + sx * 2.5, ISLAND.z1 + 1.6 + i * 6, 0, 0.25, LOT_TOP - 0.05, true);
  }

  // Plaza: palms, planters, benches, bollards ring.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    put('palm', p.cx + sx * 34 * kx, p.cz + sz * 22 * kz, rng.range(0, 6.28), 1.2);
    put('palm', p.cx + sx * 16 * kx, p.cz + sz * 24 * kz, rng.range(0, 6.28), 1.2);
    put('planter', p.cx + sx * 25 * kx, p.cz + sz * 12 * kz, 0, 1.6);
    put('planter', p.cx + sx * 10 * kx, p.cz + sz * 17 * kz, Math.PI / 2, 1.6);
    put('bench', p.cx + sx * 21 * kx, p.cz + sz * 5 * kz, sx > 0 ? -Math.PI / 2 : Math.PI / 2, 1.3);
    put('lamp', p.cx + sx * 39 * kx, p.cz + sz * 8 * kz, sx > 0 ? Math.PI / 2 : -Math.PI / 2, 0.5);
    put('lowWall', p.cx + sx * 14 * kx, p.cz + sz * 8 * kz, sx * sz > 0 ? 0.5 : -0.5, 1.8);
  }
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    put('bollard', p.cx + Math.cos(a) * 9.5, p.cz + Math.sin(a) * 9.5, 0, 0.3);
  }

  // Street cover clusters: authored anchors on the roads, random recipe, always leaving a lane open.
  const clusters: [number, number, number][] = [];
  for (const rx of ROADS_X) for (const z of [-104, -84, -30, -8, 42, 58]) clusters.push([rx, z, 0]);
  for (const rz of ROADS_Z) for (const x of [-100, -78, -22, 0, 22, 78, 100]) clusters.push([x, rz, 1]);
  for (const [cx, cz, axis] of clusters) {
    const side = rng.sign();
    const off = (d: number, l: number): [number, number] => (axis === 0 ? [cx + d, cz + l] : [cx + l, cz + d]);
    const along = axis === 0 ? 0 : Math.PI / 2;
    const recipe = rng.int(0, 5);
    if (recipe === 0) {
      const [x, z] = off(side * 2.6, 0); put('barrier', x, z, along + 0.25, 1.3);
      const [x2, z2] = off(side * 3.2, 3.2); put('barrier', x2, z2, along - 0.2, 1.3);
      const [x3, z3] = off(-side * 3.4, -5); put('barrel', x3, z3, 0, 0.4);
    } else if (recipe === 1) {
      const [x, z] = off(side * 3.0, 0); put('crateTall', x, z, rng.range(0, 1), 1.0);
      const [x2, z2] = off(side * 3.2, 1.9); put('crate', x2, z2, rng.range(0, 1), 0.85);
      const [x3, z3] = off(side * 1.6, -1.2); put('barrel', x3, z3, 0, 0.4);
      const [x4, z4] = off(-side * 3.4, 6); put('crate', x4, z4, rng.range(0, 1), 0.85);
    } else if (recipe === 2) {
      const [x, z] = off(side * 2.4, 0); put('sandbags', x, z, along + Math.PI / 2 + 0.2, 1.4);
      const [x2, z2] = off(-side * 2.8, 5); put('sandbags', x2, z2, along + Math.PI / 2 - 0.2, 1.4);
    } else if (recipe === 3) {
      const [x, z] = off(side * 3.2, 0); put(rng.pick(['container', 'containerGold', 'containerGrey'] as PropName[]), x, z, along + rng.range(-0.12, 0.12), 3.3);
      const [x2, z2] = off(-side * 3.0, -7); put('tyreStack', x2, z2, 0, 0.5);
    } else if (recipe === 4) {
      const [x, z] = off(side * 3.3, 0); put('dumpster', x, z, along, 1.4);
      const [x2, z2] = off(side * 3.4, 2.8); put('pallets', x2, z2, rng.range(0, 0.5), 0.9);
      const [x3, z3] = off(-side * 3.0, -4.5); put('barrier', x3, z3, along, 1.3);
    } else {
      const [x, z] = off(side * 2.8, 0); put('spool', x, z, rng.range(0, 3), 1.1);
      const [x2, z2] = off(side * 3.0, -2.6); put('crate', x2, z2, rng.range(0, 1), 0.85);
      const [x3, z3] = off(-side * 3.2, 4); put('lowWall', x3, z3, along + Math.PI / 2, 1.8);
    }
  }

  // Scatter cover and greenery through the lot yards.
  for (const lot of PROJECT_LOTS) {
    for (let i = 0; i < 26; i++) {
      const x = rng.range(lot.x0 + 2, lot.x1 - 2), z = rng.range(lot.z0 + 2, lot.z1 - 2);
      const r = rng.next();
      if (r < 0.2) put('crate', x, z, rng.range(0, 1.5), 0.9);
      else if (r < 0.32) put('crateTall', x, z, rng.range(0, 1.5), 1.1);
      else if (r < 0.45) put('barrel', x, z, 0, 0.5);
      else if (r < 0.56) put('shrub', x, z, rng.range(0, 6), 1.1);
      else if (r < 0.66) put('palm', x, z, rng.range(0, 6), 1.4);
      else if (r < 0.74) put('lowWall', x, z, rng.pick([0, Math.PI / 2]), 1.9);
      else if (r < 0.82) put('pallets', x, z, rng.range(0, 1), 0.9);
      else if (r < 0.9) put('planter', x, z, rng.pick([0, Math.PI / 2]), 1.6);
      else if (r < 0.95) put('acUnit', x, z, rng.pick([0, Math.PI / 2]), 1.1);
      else put('rock', x, z, rng.range(0, 6), 1.5);
    }
  }
  // Harbour yard: container stacks at the east end of the promenade.
  for (let i = 0; i < 5; i++) {
    put(rng.pick(['container', 'containerGold', 'containerGrey'] as PropName[]), 84 + (i % 3) * 9, PROMENADE.z0 + 4 + Math.floor(i / 3) * 5.5, Math.PI / 2 + rng.range(-0.05, 0.05), 3.2);
  }
  put('spool', 100, PROMENADE.z1 - 5, 0.4, 1.1);
  put('kiosk', -40, PROMENADE.z0 + 3, 0, 1.8);
  put('kiosk', 30, PROMENADE.z0 + 3, 0, 1.8);
  put('kiosk', p.cx - 30 * kx, p.cz - 24 * kz, Math.PI, 1.8);

  const coverSolids: Solid[] = [];
  for (const [name, list] of queue) {
    const solids = props[name].place(ctx, list, lights);
    for (const s of solids) if (s.tags.has('cover')) coverSolids.push(s);
  }
  if (only === null) lampBanners(ctx, queue.get('lamp') ?? []);
  // Street lamps take the colour of the project whose lot they stand by, so each block glows in its own colour.
  const gold = new THREE.Color(0xffc45e), tint = new THREE.Color();
  for (const l of lights) {
    if (l.kind !== 'street' || l.color !== 0xffc45e) continue;
    const pr = nearestProject(l.pos.x, l.pos.z);
    l.color = tint.copy(gold).lerp(new THREE.Color(pr.accent), 0.62).getHex();
  }

  // Street loot: beside cover clusters and scattered in the open.
  for (const [cx, cz] of clusters) if (rng.chance(0.6)) loot.push({ pos: new THREE.Vector3(cx + rng.range(-1.5, 1.5), 0.3, cz + rng.range(-2, 2)), tier: 0 });
  for (let i = 0; i < 26; i++) {
    const x = rng.range(-112, 112), z = rng.range(-112, 90);
    if (blocked.some((b) => x > b.x0 - 1 && x < b.x1 + 1 && z > b.z0 - 1 && z < b.z1 + 1)) continue;
    if (placed.some((q) => Math.hypot(q.x - x, q.z - z) < q.r + 0.8)) continue;
    loot.push({ pos: new THREE.Vector3(x, groundAt(x, z) + 0.3, z), tier: 0 });
  }

  // Open points for landing / spawning: road intersections, mid-blocks and plaza spots.
  const openPoints: THREE.Vector3[] = [];
  const tryOpen = (x: number, z: number) => {
    if (blocked.some((b) => x > b.x0 - 1.5 && x < b.x1 + 1.5 && z > b.z0 - 1.5 && z < b.z1 + 1.5)) return;
    if (placed.some((q) => Math.hypot(q.x - x, q.z - z) < q.r + 1.2)) return;
    openPoints.push(new THREE.Vector3(x, groundAt(x, z), z));
  };
  for (let x = -110; x <= 110; x += 11) for (let z = -110; z <= 88; z += 11) tryOpen(x + rng.range(-2, 2), z + rng.range(-2, 2));

  return { buildings, lights, loot, props, openPoints, carSpawn, ground, coverSolids };
}
