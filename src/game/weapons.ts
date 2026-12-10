import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { HoldSpec } from '../entities/character';
import type { SfxName } from '../audio/audio';

export type AmmoType = 'cell' | 'shell' | 'core' | 'rocket';
export type WeaponId = 'carbine' | 'scatter' | 'lance' | 'smg' | 'launcher';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  /** Short descriptor shown in the HUD. */
  kind: string;
  ammoType: AmmoType;
  damage: number;
  headMult: number;
  /** Rounds per minute. */
  rpm: number;
  auto: boolean;
  mag: number;
  reload: number;
  pellets: number;
  /** Cone half-angles in radians. */
  spreadHip: number;
  spreadAim: number;
  spreadMove: number;
  bloom: number; // added per shot
  bloomMax: number;
  bloomRecover: number; // per second
  /** Damage falloff: full until `near`, then down to `minMult` at `far`. */
  near: number;
  far: number;
  minMult: number;
  range: number;
  recoilPitch: number;
  recoilYaw: number;
  kick: number; // camera shake / fov punch
  aimFov: number;
  scope: boolean;
  /** Seconds the trigger must be held before the shot releases (0 = instant). */
  charge: number;
  /** Projectile weapons (launcher) instead of hitscan. */
  projectile?: { speed: number; radius: number; splash: number; gravity: number };
  color: number;
  sound: SfxName;
  hold: HoldSpec;
  muzzle: THREE.Vector3;
  /** Bots: preferred engagement distance. */
  idealRange: number;
  tier: number;
}

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  carbine: {
    id: 'carbine', name: 'Pulse Carbine', kind: 'Automatic', ammoType: 'cell',
    damage: 17, headMult: 1.6, rpm: 560, auto: true, mag: 30, reload: 1.85, pellets: 1,
    spreadHip: 0.02, spreadAim: 0.0035, spreadMove: 0.016, bloom: 0.0042, bloomMax: 0.028, bloomRecover: 0.075,
    near: 38, far: 95, minMult: 0.6, range: 220,
    recoilPitch: 0.0105, recoilYaw: 0.006, kick: 0.16, aimFov: 48, scope: false, charge: 0,
    color: 0xffc45e, sound: 'carbine_fire',
    hold: { grip: v(0, -0.055, 0.015), fore: v(0, -0.02, -0.34), aimOffset: v(0.16, 0.05, -0.2), fpOffset: v(0.17, -0.2, -0.36) },
    muzzle: v(0, 0.03, -0.64), idealRange: 26, tier: 1,
  },
  scatter: {
    id: 'scatter', name: 'Arc Scatter', kind: 'Close range', ammoType: 'shell',
    damage: 11, headMult: 1.3, rpm: 72, auto: false, mag: 6, reload: 2.3, pellets: 9,
    spreadHip: 0.062, spreadAim: 0.046, spreadMove: 0.012, bloom: 0, bloomMax: 0, bloomRecover: 1,
    near: 7, far: 26, minMult: 0.22, range: 60,
    recoilPitch: 0.06, recoilYaw: 0.018, kick: 0.6, aimFov: 56, scope: false, charge: 0,
    color: 0x7fe0b4, sound: 'scatter_fire',
    hold: { grip: v(0, -0.055, 0.015), fore: v(0, -0.035, -0.3), aimOffset: v(0.16, 0.04, -0.2), fpOffset: v(0.18, -0.2, -0.34) },
    muzzle: v(0, 0.02, -0.56), idealRange: 7, tier: 1,
  },
  lance: {
    id: 'lance', name: 'Lance', kind: 'Long range', ammoType: 'core',
    damage: 88, headMult: 2.0, rpm: 38, auto: false, mag: 4, reload: 2.9, pellets: 1,
    spreadHip: 0.05, spreadAim: 0.0004, spreadMove: 0.05, bloom: 0, bloomMax: 0, bloomRecover: 1,
    near: 400, far: 500, minMult: 1, range: 420,
    recoilPitch: 0.085, recoilYaw: 0.02, kick: 0.85, aimFov: 17, scope: true, charge: 0,
    color: 0xfff1c8, sound: 'lance_fire',
    hold: { grip: v(0, -0.055, 0.015), fore: v(0, -0.03, -0.4), aimOffset: v(0.16, 0.05, -0.16), fpOffset: v(0.17, -0.2, -0.3) },
    muzzle: v(0, 0.03, -1.02), idealRange: 60, tier: 2,
  },
  smg: {
    id: 'smg', name: 'Needle SMG', kind: 'Rapid fire', ammoType: 'cell',
    damage: 11, headMult: 1.4, rpm: 900, auto: true, mag: 36, reload: 1.5, pellets: 1,
    spreadHip: 0.026, spreadAim: 0.011, spreadMove: 0.008, bloom: 0.003, bloomMax: 0.03, bloomRecover: 0.1,
    near: 16, far: 45, minMult: 0.45, range: 120,
    recoilPitch: 0.007, recoilYaw: 0.0075, kick: 0.1, aimFov: 54, scope: false, charge: 0,
    color: 0xb9ffd9, sound: 'smg_fire',
    hold: { grip: v(0, -0.055, 0.015), fore: v(0, -0.06, -0.2), aimOffset: v(0.16, 0.04, -0.24), fpOffset: v(0.17, -0.19, -0.38) },
    muzzle: v(0, 0.03, -0.42), idealRange: 12, tier: 1,
  },
  launcher: {
    id: 'launcher', name: 'Sunburst Launcher', kind: 'Explosive', ammoType: 'rocket',
    damage: 95, headMult: 1, rpm: 42, auto: false, mag: 2, reload: 3.2, pellets: 1,
    spreadHip: 0.012, spreadAim: 0.004, spreadMove: 0.01, bloom: 0, bloomMax: 0, bloomRecover: 1,
    near: 400, far: 500, minMult: 1, range: 220,
    recoilPitch: 0.07, recoilYaw: 0.01, kick: 0.9, aimFov: 52, scope: false, charge: 0,
    projectile: { speed: 46, radius: 0.16, splash: 5.2, gravity: 5 },
    color: 0xffa23a, sound: 'launcher_fire',
    hold: { grip: v(0, -0.055, 0.015), fore: v(0, -0.05, -0.34), aimOffset: v(0.17, 0.08, -0.18), fpOffset: v(0.19, -0.2, -0.34) },
    muzzle: v(0, 0.04, -0.7), idealRange: 30, tier: 2,
  },
};

export const AMMO_INFO: Record<AmmoType, { name: string; pack: number; max: number; color: number }> = {
  cell: { name: 'Pulse cells', pack: 30, max: 240, color: 0xffc45e },
  shell: { name: 'Arc shells', pack: 6, max: 36, color: 0x7fe0b4 },
  core: { name: 'Lance cores', pack: 4, max: 20, color: 0xfff1c8 },
  rocket: { name: 'Sunburst charges', pack: 2, max: 8, color: 0xffa23a },
};

export interface WeaponInst {
  def: WeaponDef;
  mag: number;
  /** Gilded variants (found in buildings) hit 15% harder. */
  gilded: boolean;
  model: THREE.Group;
}

// ------------------------------------------------------------------ procedural models

const gunMats = new Map<string, THREE.MeshStandardMaterial>();
function gunMat(key: string, color: number): THREE.MeshStandardMaterial {
  const k = `${key}_${color.toString(16)}`;
  let m = gunMats.get(k);
  if (m) return m;
  if (key === 'dark') m = new THREE.MeshStandardMaterial({ color: 0x1a2420, metalness: 0.85, roughness: 0.38 });
  else if (key === 'mid') m = new THREE.MeshStandardMaterial({ color: 0x2c4a3d, metalness: 0.55, roughness: 0.5 });
  else if (key === 'poly') m = new THREE.MeshStandardMaterial({ color: 0x0b100e, metalness: 0.1, roughness: 0.75 });
  else if (key === 'brass') m = new THREE.MeshStandardMaterial({ color: 0xd2a04a, metalness: 1, roughness: 0.28 });
  else m = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: 3.2, roughness: 0.5 });
  m.name = `gun_${k}`;
  m.envMapIntensity = 1.3;
  gunMats.set(k, m);
  return m;
}

/** Side profile (forward, up) extruded across the weapon's width. Forward maps to -Z. */
function prof(points: [number, number][], thick: number, bevel = 0.004): THREE.BufferGeometry {
  const s = new THREE.Shape();
  points.forEach(([f, u], i) => (i === 0 ? s.moveTo(f, u) : s.lineTo(f, u)));
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.001, thick - bevel * 2), bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 1, steps: 1 });
  g.translate(0, 0, -(thick - bevel * 2) / 2);
  g.rotateY(Math.PI / 2);
  return g;
}
const box = (w: number, h: number, l: number, x: number, y: number, f: number) => {
  const g = new THREE.BoxGeometry(w, h, l);
  g.translate(x, y, -f);
  return g;
};
/** Cylinder lying along the barrel axis, centred at forward distance f. */
const tube = (r: number, l: number, y: number, f: number, x = 0, seg = 12, r2 = r) => {
  const g = new THREE.CylinderGeometry(r2, r, l, seg);
  g.rotateX(-Math.PI / 2);
  g.translate(x, y, -f);
  return g;
};
const ring = (r: number, t: number, y: number, f: number, x = 0) => {
  const g = new THREE.TorusGeometry(r, t, 6, 16);
  g.translate(x, y, -f);
  return g;
};

class GunBuilder {
  private parts = new Map<string, THREE.BufferGeometry[]>();
  constructor(private glow: number, private gilded: boolean) {}
  add(mat: 'dark' | 'mid' | 'poly' | 'brass' | 'glow', g: THREE.BufferGeometry) {
    if (this.gilded && mat === 'mid') mat = 'brass';
    let l = this.parts.get(mat);
    if (!l) this.parts.set(mat, (l = []));
    l.push(g.index ? g.toNonIndexed() : g);
    return this;
  }
  build(): THREE.Group {
    const grp = new THREE.Group();
    for (const [key, geos] of this.parts) {
      for (const g of geos) { for (const n of Object.keys(g.attributes)) if (n !== 'position' && n !== 'normal' && n !== 'uv') g.deleteAttribute(n); }
      const merged = mergeGeometries(geos, false);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, gunMat(key, this.glow));
      mesh.castShadow = key !== 'glow';
      mesh.name = `fx:weapon-${key}`;
      grp.add(mesh);
    }
    return grp;
  }
}

function buildCarbine(b: GunBuilder) {
  b.add('dark', prof([[-0.17, -0.02], [0.27, -0.02], [0.27, 0.045], [0.2, 0.075], [-0.12, 0.075], [-0.17, 0.05]], 0.052));
  b.add('mid', prof([[-0.1, -0.005], [0.2, -0.005], [0.2, 0.035], [-0.1, 0.035]], 0.058, 0.003));
  b.add('poly', prof([[-0.06, -0.02], [0.0, -0.02], [-0.035, -0.15], [-0.095, -0.15]], 0.04)); // grip
  b.add('poly', prof([[-0.4, -0.06], [-0.17, -0.005], [-0.17, 0.05], [-0.36, 0.05], [-0.4, 0.03]], 0.04)); // stock
  b.add('dark', box(0.03, 0.04, 0.17, 0, 0.0, -0.3)); // stock strut detail
  b.add('mid', prof([[0.06, -0.02], [0.14, -0.02], [0.15, -0.14], [0.085, -0.15]], 0.036)); // energy cell
  b.add('glow', box(0.04, 0.085, 0.012, 0, -0.085, 0.125));
  b.add('mid', prof([[0.27, -0.022], [0.5, -0.012], [0.5, 0.05], [0.27, 0.058]], 0.056)); // handguard
  b.add('dark', box(0.062, 0.012, 0.2, 0, 0.02, 0.385));
  b.add('dark', tube(0.014, 0.2, 0.022, 0.58));
  b.add('brass', ring(0.024, 0.006, 0.022, 0.6));
  b.add('brass', ring(0.024, 0.006, 0.022, 0.63));
  b.add('glow', tube(0.009, 0.02, 0.022, 0.675, 0, 8));
  b.add('dark', box(0.022, 0.012, 0.46, 0, 0.081, 0.06)); // top rail
  b.add('dark', prof([[0.02, 0.085], [0.12, 0.085], [0.12, 0.13], [0.1, 0.14], [0.04, 0.14], [0.02, 0.13]], 0.034)); // optic body
  b.add('glow', box(0.02, 0.022, 0.004, 0, 0.115, 0.121));
  b.add('dark', box(0.008, 0.03, 0.012, 0, 0.1, 0.46));
  for (const sx of [-1, 1]) b.add('glow', box(0.003, 0.008, 0.22, sx * 0.0285, 0.03, 0.07));
}

function buildScatter(b: GunBuilder) {
  b.add('dark', prof([[-0.16, -0.025], [0.24, -0.025], [0.24, 0.07], [-0.1, 0.07], [-0.16, 0.04]], 0.07));
  b.add('poly', prof([[-0.06, -0.025], [0.0, -0.025], [-0.035, -0.15], [-0.095, -0.15]], 0.042));
  b.add('poly', prof([[-0.36, -0.07], [-0.16, -0.01], [-0.16, 0.04], [-0.3, 0.045], [-0.36, 0.02]], 0.05));
  b.add('mid', prof([[0.2, -0.05], [0.42, -0.045], [0.42, -0.012], [0.2, -0.012]], 0.066)); // pump
  for (let i = 0; i < 5; i++) b.add('dark', box(0.07, 0.006, 0.01, 0, -0.03, 0.23 + i * 0.04));
  // three stubby emitters in a triangle
  const pts: [number, number][] = [[0, 0.056], [-0.024, 0.016], [0.024, 0.016]];
  for (const [x, y] of pts) {
    b.add('dark', tube(0.019, 0.34, y, 0.4, x, 10));
    b.add('brass', ring(0.021, 0.005, y, 0.565, x));
    b.add('glow', tube(0.012, 0.012, y, 0.572, x, 8));
  }
  b.add('mid', box(0.085, 0.09, 0.03, 0, 0.03, 0.5));
  b.add('glow', box(0.074, 0.006, 0.12, 0, 0.073, 0.08));
  b.add('dark', box(0.016, 0.014, 0.3, 0, 0.078, 0.05));
}

function buildLance(b: GunBuilder) {
  b.add('dark', prof([[-0.18, -0.02], [0.3, -0.02], [0.3, 0.05], [0.24, 0.07], [-0.14, 0.07], [-0.18, 0.045]], 0.048));
  b.add('poly', prof([[-0.06, -0.02], [0.0, -0.02], [-0.03, -0.15], [-0.09, -0.15]], 0.04));
  // skeletal stock with cheek rest
  b.add('poly', prof([[-0.46, -0.08], [-0.42, -0.08], [-0.18, 0.0], [-0.18, 0.03], [-0.44, -0.04]], 0.034));
  b.add('poly', prof([[-0.46, -0.08], [-0.42, -0.08], [-0.42, 0.06], [-0.46, 0.05]], 0.04));
  b.add('mid', prof([[-0.42, 0.045], [-0.2, 0.06], [-0.2, 0.085], [-0.4, 0.085]], 0.036));
  b.add('mid', prof([[0.07, -0.02], [0.13, -0.02], [0.13, -0.1], [0.07, -0.1]], 0.034));
  b.add('glow', box(0.036, 0.05, 0.01, 0, -0.06, 0.1));
  // long barrel with accelerator coils
  b.add('dark', tube(0.017, 0.72, 0.026, 0.66));
  b.add('mid', prof([[0.3, -0.018], [0.56, -0.005], [0.56, 0.05], [0.3, 0.058]], 0.046));
  for (let i = 0; i < 5; i++) {
    b.add('brass', ring(0.03, 0.006, 0.026, 0.62 + i * 0.085));
    b.add('glow', ring(0.024, 0.003, 0.026, 0.645 + i * 0.085));
  }
  b.add('dark', tube(0.026, 0.07, 0.026, 1.02, 0, 10, 0.03));
  b.add('glow', tube(0.012, 0.01, 0.026, 1.058, 0, 8));
  // scope
  b.add('dark', tube(0.027, 0.3, 0.125, 0.06, 0, 12));
  b.add('dark', tube(0.034, 0.06, 0.125, 0.23, 0, 12, 0.03));
  b.add('dark', tube(0.03, 0.05, 0.125, -0.1, 0, 12));
  b.add('glow', tube(0.024, 0.004, 0.125, 0.262, 0, 12));
  b.add('dark', box(0.016, 0.04, 0.03, 0, 0.09, 0.0));
  b.add('dark', box(0.016, 0.04, 0.03, 0, 0.09, 0.13));
  // folded bipod fins
  for (const sx of [-1, 1]) b.add('dark', box(0.008, 0.012, 0.24, sx * 0.03, -0.012, 0.44));
}

function buildSmg(b: GunBuilder) {
  b.add('dark', prof([[-0.13, -0.02], [0.2, -0.02], [0.2, 0.06], [0.13, 0.08], [-0.09, 0.08], [-0.13, 0.05]], 0.05));
  b.add('poly', prof([[-0.06, -0.02], [0.0, -0.02], [-0.03, -0.14], [-0.085, -0.14]], 0.04));
  b.add('mid', prof([[0.05, -0.02], [0.1, -0.02], [0.115, -0.2], [0.065, -0.2]], 0.032)); // long stick cell
  b.add('glow', box(0.036, 0.12, 0.008, 0, -0.11, 0.094));
  b.add('poly', prof([[0.13, -0.02], [0.17, -0.02], [0.16, -0.11], [0.13, -0.11]], 0.034)); // fore grip
  b.add('dark', tube(0.013, 0.2, 0.03, 0.3));
  b.add('mid', tube(0.022, 0.13, 0.03, 0.3, 0, 8));
  for (let i = 0; i < 4; i++) b.add('glow', ring(0.0225, 0.0025, 0.03, 0.25 + i * 0.033));
  b.add('glow', tube(0.008, 0.012, 0.03, 0.405, 0, 8));
  b.add('poly', box(0.012, 0.012, 0.22, 0.02, 0.03, -0.22)); // wire stock
  b.add('poly', box(0.012, 0.012, 0.22, -0.02, 0.03, -0.22));
  b.add('poly', box(0.056, 0.09, 0.014, 0, 0.005, -0.33));
  b.add('dark', box(0.02, 0.012, 0.26, 0, 0.086, 0.04));
}

function buildLauncher(b: GunBuilder) {
  b.add('dark', tube(0.058, 0.72, 0.04, 0.3, 0, 14));
  b.add('mid', tube(0.066, 0.16, 0.04, 0.56, 0, 14));
  b.add('mid', tube(0.066, 0.1, 0.04, -0.02, 0, 14));
  b.add('brass', ring(0.064, 0.007, 0.04, 0.655));
  b.add('glow', tube(0.044, 0.01, 0.04, 0.66, 0, 14));
  b.add('glow', ring(0.062, 0.004, 0.04, 0.2));
  b.add('glow', ring(0.062, 0.004, 0.04, 0.26));
  b.add('poly', prof([[-0.06, -0.02], [0.0, -0.02], [-0.03, -0.15], [-0.09, -0.15]], 0.04));
  b.add('poly', prof([[0.3, -0.02], [0.35, -0.02], [0.34, -0.13], [0.3, -0.13]], 0.036));
  b.add('dark', box(0.03, 0.03, 0.4, 0, -0.022, 0.16));
  b.add('poly', prof([[-0.3, -0.07], [-0.07, -0.005], [-0.07, 0.03], [-0.26, 0.03], [-0.3, 0.0]], 0.05));
  b.add('dark', prof([[0.05, 0.1], [0.16, 0.1], [0.16, 0.15], [0.05, 0.15]], 0.03));
  b.add('glow', box(0.018, 0.02, 0.004, 0, 0.127, 0.162));
}

const BUILDERS: Record<WeaponId, (b: GunBuilder) => void> = {
  carbine: buildCarbine, scatter: buildScatter, lance: buildLance, smg: buildSmg, launcher: buildLauncher,
};

/** Build (or clone) the model for a weapon. Weapon space: -Z forward, +Y up, origin at the top of the grip. */
const modelCache = new Map<string, THREE.Group>();
export function weaponModel(id: WeaponId, gilded = false): THREE.Group {
  const key = `${id}_${gilded ? 1 : 0}`;
  let proto = modelCache.get(key);
  if (!proto) {
    const b = new GunBuilder(WEAPONS[id].color, gilded);
    BUILDERS[id](b);
    proto = b.build();
    modelCache.set(key, proto);
  }
  const g = proto.clone();
  g.name = `fx:weapon-${id}`;
  return g;
}

export function makeWeapon(id: WeaponId, gilded = false, mag?: number): WeaponInst {
  const def = WEAPONS[id];
  return { def, mag: mag ?? def.mag, gilded, model: weaponModel(id, gilded) };
}

/** Damage after range falloff. */
export function damageAt(w: WeaponInst, dist: number): number {
  const d = w.def;
  let mult = 1;
  if (dist > d.near) mult = dist >= d.far ? d.minMult : 1 - ((dist - d.near) / (d.far - d.near)) * (1 - d.minMult);
  return d.damage * mult * (w.gilded ? 1.15 : 1);
}
