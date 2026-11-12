import * as THREE from 'three';
import { Kit, type BuildCtx, type LightSite, type LootSpot, type Placement } from './kit';
import type { Solid } from '../physics/physics';
import type { Lot } from './layout';
import type { PropName } from './props';
import { PROJECTS } from '../config/projects';

export interface BuildingInfo {
  index: number;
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
}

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
}

type Builder = (k: Kit, lot: Lot, index: number) => BuildingDraft;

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

/** Project order -> which way the entrance (local +Z) faces. Buildings face the plaza; the boathouse faces the harbour. */
export const BUILDING_ROT = [0, 0, 0, Math.PI / 2, -Math.PI / 2, 0, Math.PI, Math.PI];

// Bespoke architecture lives in ./buildings/p1.ts ... p8.ts (each exports `build`). A file that is missing or
// fails to load falls back to the placeholder so the rest of the district still works.
const MODULES = import.meta.glob<{ build: Builder }>('./buildings/p*.ts');

export async function loadBuilder(index: number): Promise<Builder> {
  const loader = MODULES[`./buildings/p${index + 1}.ts`];
  if (!loader) return genericBuilding;
  try {
    const mod = await loader();
    return typeof mod.build === 'function' ? mod.build : genericBuilding;
  } catch (err) {
    console.warn(`[buildings] p${index + 1} failed to load, using placeholder`, err);
    return genericBuilding;
  }
}

function signMaterial(name: string, tagline: string): THREE.MeshStandardMaterial {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, 1024, 256);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let size = 150;
  const font = (px: number) => `${px}px 'DIN Condensed','Avenir Next Condensed','Bahnschrift Condensed','Arial Narrow','Helvetica Neue',sans-serif`;
  const label = name.toUpperCase();
  g.font = font(size);
  while (g.measureText(label).width > 940 && size > 40) { size -= 6; g.font = font(size); }
  const grad = g.createLinearGradient(0, 40, 0, 200);
  grad.addColorStop(0, '#fff3d0');
  grad.addColorStop(1, '#ffc45e');
  g.fillStyle = grad;
  g.fillText(label, 512, tagline ? 108 : 128);
  if (tagline) {
    g.font = font(40);
    g.fillStyle = '#9fe8c0';
    const t = tagline.toUpperCase().split('').join(' ');
    g.fillText(t, 512, 208);
  }
  g.fillStyle = '#ffc45e';
  g.fillRect(60, 14, 904, 5);
  g.fillRect(60, 238, 904, 5);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const m = new THREE.MeshStandardMaterial({ color: 0x050806, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 2.4, roughness: 0.4, metalness: 0.2 });
  m.name = `sign:${name}`;
  return m;
}

/** Lit sign: a solid housing with the project name glowing on its face. */
function addSign(k: Kit, mat: THREE.Material, s: { x: number; y: number; z: number; yaw: number; width: number }) {
  const w = s.width, h = w * 0.25, d = 0.34;
  const nx = Math.sin(s.yaw), nz = Math.cos(s.yaw);
  k.box('metal_trim', w + 0.3, h + 0.3, d, s.x, s.y, s.z, { ry: s.yaw });
  k.box('brass', w + 0.42, 0.08, d + 0.08, s.x, s.y + h / 2 + 0.19, s.z, { ry: s.yaw });
  k.box('brass', w + 0.42, 0.08, d + 0.08, s.x, s.y - h / 2 - 0.19, s.z, { ry: s.yaw });
  // the glowing face: a paper-thin panel on the housing, with its own texture coordinates
  const face = new THREE.PlaneGeometry(w, h);
  k.add('glow_gold', face, new THREE.Matrix4().compose(
    new THREE.Vector3(s.x + nx * (d / 2 + 0.006), s.y, s.z + nz * (d / 2 + 0.006)),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), s.yaw), new THREE.Vector3(1, 1, 1),
  ), { solid: false, keepUV: true, material: mat, shadow: false, hint: 'box' });
  k.light(s.x + nx * 2.2, s.y - 0.4, s.z + nz * 2.2, 'sign', 0xffc46a, 0.9, 13);
}

export async function buildProject(index: number, lot: Lot, ctx: BuildCtx): Promise<BuildingInfo> {
  const cfg = PROJECTS[index] ?? { name: `Project ${index + 1}`, tagline: '' };
  const rotY = BUILDING_ROT[index] ?? 0;
  const kit = new Kit(cfg.name, 'building', lot.cx, lot.cz, rotY, 0.14);
  const builder = await loadBuilder(index);
  const draft = builder(kit, lot, index);
  const signMat = signMaterial(cfg.name, cfg.tagline);
  for (const s of draft.signs) addSign(kit, signMat, s);
  const lights = kit.lights.slice();
  const loot = kit.loot.map((l) => ({ ...l, building: index }));
  const partCount = kit.parts.length;
  const solid = kit.build(ctx);
  solid.meta.building = index;
  solid.meta.partCount = partCount;
  const cos = Math.abs(Math.cos(rotY)), sin = Math.abs(Math.sin(rotY));
  const ex = draft.hx * cos + draft.hz * sin, ez = draft.hx * sin + draft.hz * cos;
  return {
    index, name: cfg.name, tagline: cfg.tagline, lot,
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
  };
}
