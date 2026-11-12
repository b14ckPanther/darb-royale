import * as THREE from 'three';
import { Kit, PropSet } from './kit';
import { PAL } from './materials';

/** Extrude a 2D profile (x = across, y = up) along local Z, centred. */
export function profileGeo(points: [number, number][], length: number, bevel = 0): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  points.forEach(([x, y], i) => (i === 0 ? shape.moveTo(x, y) : shape.lineTo(x, y)));
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, bevel > 0
    ? { depth: length - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 1, steps: 1 }
    : { depth: length, bevelEnabled: false, steps: 1 });
  g.translate(0, 0, -(bevel > 0 ? length - bevel * 2 : length) / 2);
  return g;
}

/** A palm frond: a bent, tapered double strip. */
function frondGeo(len: number, width: number, droop: number): THREE.BufferGeometry {
  const seg = 7;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    const w = width * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.1)) * (1 - t * 0.35);
    const x = len * t;
    const y = Math.sin(t * 1.2) * len * 0.22 - droop * t * t * len;
    // three verts per ring: left edge, spine (raised), right edge -> shallow V cross-section
    pos.push(x, y - 0.08 * w, -w, x, y + 0.1 * w, 0, x, y - 0.08 * w, w);
    uv.push(t, 0, t, 0.5, t, 1);
  }
  for (let i = 0; i < seg; i++) {
    const a = i * 3, b = a + 3;
    idx.push(a, a + 1, b, a + 1, b + 1, b, a + 1, a + 2, b + 1, a + 2, b + 2, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

let foliageMat: THREE.MeshStandardMaterial | null = null;
export function foliage(): THREE.MeshStandardMaterial {
  if (!foliageMat) {
    foliageMat = new THREE.MeshStandardMaterial({ color: 0x1d5a3a, roughness: 0.85, side: THREE.DoubleSide, emissive: 0x04150c, emissiveIntensity: 1 });
    foliageMat.name = 'foliage';
  }
  return foliageMat;
}
let shrubMat: THREE.MeshStandardMaterial | null = null;
function shrub(): THREE.MeshStandardMaterial {
  if (!shrubMat) {
    shrubMat = new THREE.MeshStandardMaterial({ color: 0x1a4a30, roughness: 0.95, flatShading: true });
    shrubMat.name = 'shrub';
  }
  return shrubMat;
}

function lumpGeo(seed: number, detail = 1): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = Math.sin(v.x * 3.1 + seed) * Math.cos(v.y * 2.7 + seed * 1.7) * Math.sin(v.z * 3.7 + seed * 0.3);
    v.multiplyScalar(1 + n * 0.22);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

export type PropName =
  | 'crate' | 'crateTall' | 'barrier' | 'lamp' | 'bollard' | 'bench' | 'planter' | 'container' | 'containerGold' | 'containerGrey'
  | 'dumpster' | 'barrel' | 'pallets' | 'sandbags' | 'palm' | 'shrub' | 'kiosk' | 'spool' | 'lowWall' | 'rock' | 'pierPost' | 'acUnit' | 'tyreStack';

/** Author every reusable prop once. Geometry is in local space with the origin on the ground. */
export function createPropSets(): Record<PropName, PropSet> {
  const sets = {} as Record<PropName, PropSet>;
  const def = (name: PropName, build: (k: Kit) => void, opts: { destructible?: boolean; tags?: string[] } = {}) => {
    const k = new Kit(name, 'prop');
    build(k);
    sets[name] = new PropSet(name, k, opts);
  };

  def('crate', (k) => {
    k.box('wood', 1.1, 1.1, 1.1, 0, 0.55, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box('metal_trim', 0.1, 1.14, 0.1, sx * 0.53, 0.56, sz * 0.53, { solid: false });
    k.box('metal_trim', 1.16, 0.08, 1.16, 0, 1.1, 0, { solid: false });
    k.box('metal_trim', 1.16, 0.08, 1.16, 0, 0.04, 0, { solid: false });
    k.box('glow_gold_soft', 0.3, 0.06, 0.02, 0, 0.8, 0.56, { solid: false });
  }, { destructible: true, tags: ['cover'] });

  def('crateTall', (k) => {
    k.box('metal_green', 1.3, 1.7, 1.3, 0, 0.85, 0);
    k.box('metal_trim', 1.36, 0.1, 1.36, 0, 1.68, 0, { solid: false });
    k.box('metal_trim', 1.36, 0.1, 1.36, 0, 0.05, 0, { solid: false });
    k.box('glow_gold_soft', 0.5, 0.08, 0.02, 0, 1.25, 0.66, { solid: false });
    k.box('glow_gold_soft', 0.5, 0.08, 0.02, 0, 1.25, -0.66, { solid: false });
  }, { tags: ['cover', 'tall'] });

  def('barrier', (k) => {
    const g = profileGeo([[-0.3, 0], [0.3, 0], [0.3, 0.18], [0.11, 0.5], [0.09, 0.92], [-0.09, 0.92], [-0.11, 0.5], [-0.3, 0.18]], 2.4);
    k.mesh('concrete', g, 0, 0, 0, { hint: 'hull' });
    k.box('glow_gold_soft', 0.02, 0.1, 1.6, 0.1, 0.72, 0, { solid: false });
    k.box('glow_gold_soft', 0.02, 0.1, 1.6, -0.1, 0.72, 0, { solid: false });
  }, { tags: ['cover', 'vault'] });

  def('lowWall', (k) => {
    k.box('concrete_dark', 3.2, 1.05, 0.4, 0, 0.525, 0);
    k.box('brass', 3.26, 0.05, 0.46, 0, 1.075, 0, { solid: false });
  }, { tags: ['cover', 'vault'] });

  def('lamp', (k) => {
    k.cyl('metal_trim', 0.2, 0.5, 0, 0.25, 0, { seg: 10 });
    k.cyl('metal_trim', 0.075, 6.2, 0, 3.4, 0, { seg: 8 });
    k.box('metal_trim', 0.1, 0.1, 1.5, 0, 6.45, 0.7);
    k.box('metal_trim', 0.34, 0.12, 0.8, 0, 6.42, 1.35);
    k.box('glow_warm', 0.26, 0.03, 0.66, 0, 6.35, 1.35, { solid: false });
    k.box('brass', 0.16, 0.5, 0.16, 0, 1.3, 0, { solid: false });
    k.lights.push({ pos: new THREE.Vector3(0, 6.1, 1.35), color: PAL.gold, intensity: 1, range: 17, kind: 'street' });
  }, { tags: ['tall'] });

  def('bollard', (k) => {
    k.cyl('metal_trim', 0.13, 0.95, 0, 0.475, 0, { seg: 10 });
    k.cyl('glow_gold', 0.135, 0.06, 0, 0.82, 0, { seg: 10, solid: false });
  });

  def('bench', (k) => {
    k.box('wood_dark', 2.0, 0.08, 0.5, 0, 0.46, 0);
    k.box('wood_dark', 2.0, 0.5, 0.07, 0, 0.78, -0.24, { rx: -0.16 });
    for (const sx of [-0.85, 0.85]) {
      k.box('metal_trim', 0.07, 0.46, 0.46, sx, 0.23, 0);
      k.box('metal_trim', 0.07, 0.6, 0.07, sx, 0.72, -0.25, { solid: false });
    }
  }, { tags: ['vault'] });

  def('planter', (k) => {
    k.box('concrete_dark', 2.4, 0.75, 0.95, 0, 0.375, 0);
    k.box('brass', 2.46, 0.04, 1.01, 0, 0.76, 0, { solid: false });
    k.mesh('shrub', lumpGeo(1.3), -0.6, 1.0, 0, { scale: new THREE.Vector3(0.62, 0.48, 0.42), hint: 'hull', material: shrub() });
    k.mesh('shrub', lumpGeo(4.1), 0.55, 1.05, 0.02, { scale: new THREE.Vector3(0.7, 0.55, 0.44), hint: 'hull', material: shrub() });
  }, { tags: ['cover'] });

  const container = (body: string) => (k: Kit) => {
    k.box(body, 2.44, 2.59, 6.06, 0, 1.295, 0);
    for (const sx of [-1.19, 1.19]) for (const sz of [-3.0, 3.0]) k.box('metal_trim', 0.14, 2.63, 0.14, sx, 1.3, sz, { solid: false });
    for (const sy of [0.05, 2.56]) for (const sx of [-1.19, 1.19]) k.box('metal_trim', 0.12, 0.12, 6.12, sx, sy, 0, { solid: false });
    k.box('metal_trim', 0.06, 2.3, 0.06, 0, 1.3, 3.05, { solid: false });
    for (const sx of [-0.6, 0.6]) k.box('chrome', 0.04, 2.2, 0.04, sx, 1.3, 3.06, { solid: false });
  };
  def('container', container('container_a'), { tags: ['cover', 'tall'] });
  def('containerGold', container('container_b'), { tags: ['cover', 'tall'] });
  def('containerGrey', container('container_c'), { tags: ['cover', 'tall'] });

  def('dumpster', (k) => {
    const g = profileGeo([[-0.75, 0.15], [0.75, 0.15], [0.9, 1.2], [-0.9, 1.2]], 1.9);
    k.mesh('rust', g, 0, 0, 0, { hint: 'hull', ry: Math.PI / 2 });
    k.box('metal_trim', 2.0, 0.08, 1.9, 0, 1.24, 0, { rz: 0.06 });
    for (const sx of [-0.7, 0.7]) for (const sz of [-0.6, 0.6]) k.cyl('rubber', 0.09, 0.1, sx, 0.09, sz, { rz: Math.PI / 2, seg: 8, solid: false });
  }, { tags: ['cover'] });

  def('barrel', (k) => {
    k.cyl('metal_green', 0.31, 0.92, 0, 0.46, 0, { seg: 12 });
    k.cyl('metal_trim', 0.325, 0.04, 0, 0.3, 0, { seg: 12, solid: false });
    k.cyl('metal_trim', 0.325, 0.04, 0, 0.64, 0, { seg: 12, solid: false });
    k.cyl('glow_gold_soft', 0.2, 0.01, 0, 0.925, 0, { seg: 12, solid: false });
  }, { destructible: true, tags: ['cover'] });

  def('pallets', (k) => {
    for (let i = 0; i < 4; i++) {
      const y = i * 0.16;
      k.box('wood', 1.2, 0.035, 1.0, 0, y + 0.14, 0);
      for (const sz of [-0.42, 0, 0.42]) k.box('wood_dark', 1.2, 0.1, 0.1, 0, y + 0.06, sz);
    }
  }, { destructible: true, tags: ['vault'] });

  def('sandbags', (k) => {
    for (let row = 0; row < 3; row++) {
      const n = 4 - (row % 2);
      for (let i = 0; i < n; i++) {
        const x = (i - (n - 1) / 2) * 0.62;
        k.mesh('sandbag', lumpGeo(row * 3.1 + i * 1.7, 1), x, 0.17 + row * 0.3, 0, { scale: new THREE.Vector3(0.36, 0.19, 0.28), hint: 'hull' });
      }
    }
  }, { tags: ['cover', 'vault'] });

  def('palm', (k) => {
    let y = 0, x = 0;
    const segs = 6;
    for (let i = 0; i < segs; i++) {
      const h = 1.25;
      const r0 = 0.3 - i * 0.03, r1 = r0 - 0.03;
      k.cyl('trunk', r0, h, x, y + h / 2, 0, { rTop: r1, seg: 9, rz: -0.045 * i });
      y += h * Math.cos(0.045 * i);
      x += h * Math.sin(0.045 * i);
    }
    const crown = new THREE.Vector3(x, y, 0);
    for (let i = 0; i < 11; i++) {
      const a = (i / 11) * Math.PI * 2 + (i % 2) * 0.2;
      const tiltUp = 0.25 + (i % 3) * 0.2;
      const g = frondGeo(3.3 + (i % 3) * 0.5, 0.42, 0.42 + (i % 2) * 0.12);
      k.mesh('foliage', g, crown.x, crown.y, crown.z, { ry: a, rz: tiltUp, hint: 'hull', material: foliage(), keepUV: true, surface: 'grass' });
    }
    k.mesh('trunk', lumpGeo(2.2, 0), crown.x, crown.y - 0.1, crown.z, { scale: 0.42, hint: 'hull' });
  }, { tags: ['tall'] });

  def('shrub', (k) => {
    k.mesh('shrub', lumpGeo(0.7), 0, 0.55, 0, { scale: new THREE.Vector3(0.95, 0.7, 0.85), hint: 'hull', material: shrub(), surface: 'grass' });
    k.mesh('shrub', lumpGeo(2.9), 0.55, 0.42, 0.3, { scale: new THREE.Vector3(0.6, 0.5, 0.6), hint: 'hull', material: shrub(), surface: 'grass' });
  });

  def('kiosk', (k) => {
    k.box('metal_dark', 2.6, 2.5, 1.8, 0, 1.25, 0);
    k.box('brass', 2.9, 0.1, 2.3, 0, 2.55, 0.15);
    k.box('glow_gold_soft', 2.2, 0.35, 0.03, 0, 2.2, 0.92, { solid: false });
    k.box('screen_off', 1.8, 0.9, 0.03, 0, 1.45, 0.92, { solid: false });
    k.box('wood_dark', 2.6, 0.08, 0.5, 0, 0.95, 1.1);
    k.lights.push({ pos: new THREE.Vector3(0, 2.3, 1.5), color: PAL.gold, intensity: 0.6, range: 8, kind: 'accent' });
  }, { tags: ['cover', 'tall'] });

  def('spool', (k) => {
    k.cyl('wood', 0.95, 0.1, 0, 0.95, -0.45, { rx: Math.PI / 2, seg: 14 });
    k.cyl('wood', 0.95, 0.1, 0, 0.95, 0.45, { rx: Math.PI / 2, seg: 14 });
    k.cyl('wood_dark', 0.5, 0.8, 0, 0.95, 0, { rx: Math.PI / 2, seg: 12 });
  }, { tags: ['cover'] });

  def('rock', (k) => {
    k.mesh('rock', lumpGeo(5.5, 1), 0, 0.35, 0, { scale: new THREE.Vector3(1.5, 0.9, 1.2), hint: 'hull' });
  }, { tags: ['cover'] });

  def('pierPost', (k) => {
    k.cyl('wood_dark', 0.17, 1.5, 0, 0.5, 0, { seg: 8 });
    k.cyl('brass', 0.19, 0.06, 0, 1.25, 0, { seg: 8, solid: false });
    k.cyl('glow_gold', 0.08, 0.05, 0, 1.28, 0, { seg: 8, solid: false });
  });

  def('acUnit', (k) => {
    k.box('metal_dark', 1.6, 1.1, 1.1, 0, 0.55, 0);
    k.cyl('metal_trim', 0.42, 0.06, 0, 1.12, 0, { seg: 12, solid: false });
    k.box('metal_trim', 1.64, 0.06, 1.14, 0, 0.2, 0, { solid: false });
  }, { tags: ['cover'] });

  def('tyreStack', (k) => {
    for (let i = 0; i < 4; i++) k.cyl('rubber', 0.38, 0.24, 0, 0.12 + i * 0.25, 0, { seg: 12 });
  }, { tags: ['cover'] });

  return sets;
}
