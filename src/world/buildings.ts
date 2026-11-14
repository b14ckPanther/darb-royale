import * as THREE from 'three';
import { Kit, type BuildCtx, type LightSite, type LootSpot, type Placement } from './kit';
import type { Solid } from '../physics/physics';
import type { Lot } from './layout';
import type { PropName } from './props';
import { PROJECTS, type ProjectConfig } from '../config/projects';
import { nameSign } from './brand';

export interface BuildingInfo {
  index: number;
  /** The project this building belongs to (names, colors, images). */
  project: ProjectConfig;
  name: string;
  tagline: string;
  lot: Lot;
  /** Footprint centre on the ground, the zone can close on this point. */
  center: THREE.Vector3;
  /** Rough footprint radius. */
  radius: number;
  /** Axis-aligned footprint (outer walls). */
  x0: number; x1: number; z0: number; z1: number;
  /** Optional footprint polygon for the minimap (world x,z pairs). */
  outline?: [number, number][];
  solid: Solid;
  /** Door thresholds in world space (outside side) for bot navigation hints. */
  doors: THREE.Vector3[];
  /** Sign anchor: position + facing yaw + width. */
  signs: { pos: THREE.Vector3; yaw: number; width: number }[];
  lights: LightSite[];
  loot: LootSpot[];
  /** Yard props requested by the building (placed by the district with the shared prop sets). */
  props: { name: PropName; at: Placement }[];
  height: number;
  /** Light effects (beams, radar sweeps, beacons) in world space. */
  effects: FxSpec[];
  /** Where the Toyota parks, if this building hosts it. */
  carSpawn?: { x: number; z: number; yaw: number };
}

/** Animated light effects a building can ask for. Positions are in the building's local coordinates. */
export type FxSpec =
  | { kind: 'beam'; a: [number, number, number]; b: [number, number, number]; color: number; width?: number }
  | { kind: 'sweep'; at: [number, number, number]; radius: number; color: number; speed?: number }
  | { kind: 'beacon'; at: [number, number, number]; color: number; size?: number };

export interface BuildingDraft {
  kit: Kit;
  doors: [number, number, number][];
  signs: { x: number; y: number; z: number; yaw: number; width: number }[];
  props: { name: PropName; x: number; z: number; ry?: number; y?: number }[];
  /** Footprint half sizes in local space (bounding rectangle of the outer walls). */
  hx: number;
  hz: number;
  height: number;
  /** Optional footprint polygon in local x,z for the minimap (defaults to the rectangle). */
  outline?: [number, number][];
  /** Beams of light, radar sweeps and beacons (pure light, no collider). */
  effects?: FxSpec[];
  /** Local [x, z, yaw] where the Toyota parks (yaw 0 = nose towards -Z). */
  carSpawn?: [number, number, number];
}

type Builder = (k: Kit, lot: Lot, index: number, project: ProjectConfig) => BuildingDraft;

/** Placeholder architecture used until each project gets its bespoke building. */
const genericBuilding: Builder = (k, _lot, index) => {
  const w = 26 + (index % 3) * 4, d = 20 + (index % 2) * 4, h = 4.2;
  const hx = w / 2, hz = d / 2;
  const wallMat = ['plaster_green', 'brick', 'concrete', 'metal_green', 'concrete_dark', 'wood', 'plaster_cream', 'metal_dark'][index % 8];
  k.slab('tiles', -hx, 0, -hz, w, 0.16, d);
  k.room(wallMat, -hx, -hz, hx, hz, 0.16, h, {
    s: [{ at: hx, w: 2.4, h: 2.6 }, { at: hx - 7, w: 3, sill: 1, h: 1.8, glass: true }, { at: hx + 7, w: 3, sill: 1, h: 1.8, glass: true }],
    n: [{ at: hx - 5, w: 2.2, h: 2.5 }, { at: hx + 6, w: 3, sill: 1, h: 1.8, glass: true }],
    w: [{ at: hz - 0.3, w: 3, sill: 1, h: 1.8, glass: true }],
    e: [{ at: hz - 0.3, w: 2.2, h: 2.5 }],
  }, { t: 0.35 });
  // interior partition with a doorway
  k.wall('plaster_cream', -2, -hz + 0.35, -2, hz - 0.35, 0.16, h, { t: 0.2, openings: [{ at: d / 2 - 2, w: 2.2, h: 2.5 }] });
  k.slab('concrete_dark', -hx - 0.3, h + 0.16, -hz - 0.3, w + 0.6, 0.3, d + 0.6);
  k.box('glow_warm', 1.2, 0.05, 0.3, -hx / 2 - 1, h + 0.12, 0, { solid: false });
  k.box('glow_warm', 1.2, 0.05, 0.3, hx / 2, h + 0.12, 0, { solid: false });
  k.light(-hx / 2 - 1, h - 0.3, 0, 'interior');
  k.light(hx / 2, h - 0.3, 0, 'interior');
  k.box('wood_dark', 3, 1.0, 1.0, hx / 2, 0.66, -hz / 2);
  k.box('wood_dark', 1.2, 1.2, 1.2, -hx + 2, 0.76, hz - 2);
  k.cache(hx / 2, 0.16, 3);
  k.lootAt(-hx / 2 - 1, 0.3, -2, 1);
  k.lootAt(-hx + 3, 0.3, hz - 4, 1);
  k.lootAt(hx - 3, 0.3, -hz + 3, 1);
  return {
    kit: k,
    doors: [[0, 0.16, hz + 1.2], [-5, 0.16, -hz - 1.2], [hx + 1.2, 0.16, 0]],
    signs: [{ x: 0, y: h + 1.4, z: hz + 0.2, yaw: 0, width: 9 }],
    props: [{ name: 'crate', x: hx + 3, z: hz - 2 }, { name: 'dumpster', x: -hx - 2.5, z: -2, ry: Math.PI / 2 }],
    hx, hz, height: h + 0.5,
  };
};

export type { Builder };

/**
 * Which way each project's entrance (local +Z) faces, in project order:
 * Darb City faces the harbour; the others face the central tower, except Juryoku and Scouter (north row, facing south).
 */
export const BUILDING_ROT = [0, Math.PI / 2, Math.PI, 0, -Math.PI / 2, 0, Math.PI, 0];

// Each project's architecture lives in ./buildings/<project id>.ts and exports `build`. A file that is missing or
// fails to load falls back to the placeholder so the rest of the district still works.
const MODULES = import.meta.glob<{ build: Builder }>('./buildings/*.ts');

export async function loadBuilder(index: number): Promise<Builder> {
  const id = PROJECTS[index]?.id;
  const loader = MODULES[`./buildings/${id}.ts`];
  if (!loader) return genericBuilding;
  try {
    const mod = await loader();
    return typeof mod.build === 'function' ? mod.build : genericBuilding;
  } catch (err) {
    console.warn(`[buildings] ${id} failed to load, using placeholder`, err);
    return genericBuilding;
  }
}

export async function buildProject(index: number, lot: Lot, ctx: BuildCtx): Promise<BuildingInfo> {
  const cfg = PROJECTS[index];
  const rotY = BUILDING_ROT[index] ?? 0;
  const kit = new Kit(cfg.name, 'building', lot.cx, lot.cz, rotY, 0.14);
  const builder = await loadBuilder(index);
  const draft = builder(kit, lot, index, cfg);
  // the lit name sign: the project's real logo and name
  for (const s of draft.signs) nameSign(kit, cfg, s.x, s.y, s.z, s.width, s.yaw);
  const lights = kit.lights.slice();
  const loot = kit.loot.map((l) => ({ ...l, building: index }));
  const partCount = kit.parts.length;
  const solid = kit.build(ctx);
  solid.meta.building = index;
  solid.meta.partCount = partCount;
  const cos = Math.abs(Math.cos(rotY)), sin = Math.abs(Math.sin(rotY));
  const ex = draft.hx * cos + draft.hz * sin, ez = draft.hx * sin + draft.hz * cos;
  const W = (v: [number, number, number]): [number, number, number] => { const w = kit.toWorld(v[0], v[1], v[2]); return [w.x, w.y, w.z]; };
  const info: BuildingInfo = {
    index, project: cfg, name: cfg.name, tagline: cfg.tagline, lot,
    center: new THREE.Vector3(lot.cx, 0.14, lot.cz),
    radius: Math.hypot(draft.hx, draft.hz),
    x0: lot.cx - ex, x1: lot.cx + ex, z0: lot.cz - ez, z1: lot.cz + ez,
    outline: draft.outline?.map(([x, z]) => { const w = kit.toWorld(x, 0, z); return [w.x, w.z] as [number, number]; }),
    solid,
    doors: draft.doors.map(([x, y, z]) => kit.toWorld(x, y, z)),
    signs: draft.signs.map((s) => ({ pos: kit.toWorld(s.x, s.y, s.z), yaw: s.yaw + rotY, width: s.width })),
    lights, loot,
    props: draft.props.map((p) => {
      const w = kit.toWorld(p.x, p.y ?? 0, p.z);
      return { name: p.name, at: { x: w.x, y: w.y, z: w.z, ry: (p.ry ?? 0) + rotY } };
    }),
    height: draft.height,
    effects: (draft.effects ?? []).map((e) => (e.kind === 'beam' ? { ...e, a: W(e.a), b: W(e.b) } : { ...e, at: W(e.at) })),
  };
  if (draft.carSpawn) {
    const w = kit.toWorld(draft.carSpawn[0], 0, draft.carSpawn[1]);
    info.carSpawn = { x: w.x, z: w.z, yaw: draft.carSpawn[2] + rotY };
  }
  return info;
}
