import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HEALS, PACKS, type HealId } from './items';

// Procedural models for the healing items and the three backpacks. Everything is built from primitives, in the
// district's look: dark green shells, brass fittings, cream cloth, and one small emissive accent per item.

const mat = {
  cloth: new THREE.MeshStandardMaterial({ color: 0xd9d2bb, roughness: 0.95 }),
  clothDark: new THREE.MeshStandardMaterial({ color: 0xa9a48c, roughness: 0.95 }),
  shell: new THREE.MeshStandardMaterial({ color: 0x2c5a48, metalness: 0.25, roughness: 0.62 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x18221e, metalness: 0.6, roughness: 0.45 }),
  brass: new THREE.MeshStandardMaterial({ color: 0xd2a04a, metalness: 1, roughness: 0.3 }),
  canvas: new THREE.MeshStandardMaterial({ color: 0x27493a, roughness: 0.92 }),
  canvasDark: new THREE.MeshStandardMaterial({ color: 0x1a3027, roughness: 0.95 }),
  canvasWarm: new THREE.MeshStandardMaterial({ color: 0x4a4326, roughness: 0.92 }),
  strap: new THREE.MeshStandardMaterial({ color: 0x10201a, roughness: 0.9 }),
};
const glows = new Map<number, THREE.MeshStandardMaterial>();
const glow = (color: number, intensity = 2.6) => {
  const key = color * 16 + Math.round(intensity);
  let m = glows.get(key);
  if (!m) glows.set(key, (m = new THREE.MeshStandardMaterial({ color: 0, emissive: color, emissiveIntensity: intensity })));
  return m;
};

function part(geo: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.castShadow = true;
  return m;
}
const rbox = (w: number, h: number, d: number, r = 0.012) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001));
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (r: number, h: number, seg = 14, r2 = r) => new THREE.CylinderGeometry(r2, r, h, seg);

/** Roll of gauze lying on its side, a loose end trailing off it. Origin at the bottom centre. */
function bandage(): THREE.Group {
  const g = new THREE.Group();
  g.add(part(cyl(0.07, 0.105, 18), mat.cloth, 0, 0.07, 0, 0, 0, Math.PI / 2));
  g.add(part(cyl(0.026, 0.11, 10), mat.clothDark, 0, 0.07, 0, 0, 0, Math.PI / 2));
  g.add(part(cyl(0.0715, 0.022, 18), glow(HEALS.bandage.color, 1.5), 0.03, 0.07, 0, 0, 0, Math.PI / 2));
  g.add(part(box(0.1, 0.006, 0.13), mat.cloth, 0, 0.004, 0.105, 0.04, 0, 0));
  g.add(part(box(0.1, 0.006, 0.05), mat.cloth, 0, 0.02, 0.066, 0.75, 0, 0));
  return g;
}

/** Soft green case with a carry loop, brass latches and a lit plus. Origin at the bottom centre. */
function aidKit(): THREE.Group {
  const g = new THREE.Group();
  g.add(part(rbox(0.27, 0.17, 0.1, 0.022), mat.shell, 0, 0.085, 0));
  g.add(part(box(0.272, 0.012, 0.102), mat.dark, 0, 0.118, 0));
  for (const s of [-1, 1]) g.add(part(box(0.03, 0.036, 0.012), mat.brass, s * 0.075, 0.118, 0.052));
  const loop = part(new THREE.TorusGeometry(0.042, 0.009, 6, 12, Math.PI), mat.dark, 0, 0.168, 0);
  g.add(loop);
  const c = glow(HEALS.aid.color, 2.4);
  g.add(part(box(0.07, 0.02, 0.006), c, 0, 0.062, 0.052), part(box(0.02, 0.07, 0.006), c, 0, 0.062, 0.052));
  g.add(part(box(0.07, 0.02, 0.006), c, 0, 0.062, -0.052), part(box(0.02, 0.07, 0.006), c, 0, 0.062, -0.052));
  return g;
}

/** Hard dark case with brass corners, a handle and a glowing charge vial on the lid. Origin at the bottom centre. */
function medKit(): THREE.Group {
  const g = new THREE.Group();
  g.add(part(rbox(0.3, 0.2, 0.14, 0.014), mat.dark, 0, 0.1, 0));
  g.add(part(box(0.304, 0.022, 0.144), mat.brass, 0, 0.142, 0));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(part(box(0.03, 0.2, 0.03), mat.brass, sx * 0.138, 0.1, sz * 0.058));
  g.add(part(new THREE.TorusGeometry(0.05, 0.01, 6, 12, Math.PI), mat.brass, 0, 0.2, -0.045));
  // charge vial: the part that is pressed to the body when the kit is used
  const c = glow(HEALS.med.color, 3);
  g.add(part(cyl(0.03, 0.15, 12), c, 0, 0.222, 0.03, 0, 0, Math.PI / 2));
  for (const s of [-1, 1]) g.add(part(cyl(0.034, 0.018, 12), mat.brass, s * 0.08, 0.222, 0.03, 0, 0, Math.PI / 2));
  // pulse line on both faces
  const pts: [number, number, number, number][] = [[-0.09, 0, 0.05, 0], [-0.045, 0.012, 0.05, 0.9], [-0.005, 0, 0.07, -1.05], [0.04, 0.008, 0.05, 0.8], [0.09, 0, 0.05, 0]];
  for (const z of [0.0715, -0.0715]) for (const [x, y, len, rz] of pts) g.add(part(box(len, 0.012, 0.004), c, x, 0.075 + y, z, 0, 0, rz));
  return g;
}

const HEAL_BUILDERS: Record<HealId, () => THREE.Group> = { bandage, aid: aidKit, med: medKit };
/**
 * Collapse a model built from many small parts into one mesh per material (a med kit is twenty parts, a hauler pack
 * more; with a few hundred items on the ground that is the difference between hundreds of draw calls and a few).
 */
function bake(src: THREE.Group): THREE.Group {
  src.updateMatrixWorld(true);
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  src.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    g.applyMatrix4(m.matrixWorld);
    const list = byMat.get(m.material as THREE.Material) ?? [];
    list.push(g);
    byMat.set(m.material as THREE.Material, list);
  });
  const out = new THREE.Group();
  for (const [material, list] of byMat) {
    const mesh = new THREE.Mesh(mergeGeometries(list), material);
    mesh.castShadow = true;
    out.add(mesh);
    for (const g of list) g.dispose();
  }
  return out;
}

const healProtos = new Map<HealId, THREE.Group>();

/** Ground / inventory model of a healing item (shared geometry and materials; a fresh node tree per call). */
export function healModel(id: HealId): THREE.Group {
  let p = healProtos.get(id);
  if (!p) healProtos.set(id, (p = bake(HEAL_BUILDERS[id]())));
  const g = p.clone();
  g.name = `item:${id}`;
  return g;
}

/**
 * Backpack model. Built in "back space": +Y up, the face that rests against the wearer's back is the plane z = 0 and
 * the pack extends towards -Z, so the same model can be parented to the chest bone or laid out as ground loot.
 */
function buildPack(level: number): THREE.Group {
  const outer = new THREE.Group();
  // shoulder straps: an arc from the top of the bag over each shoulder to the front of the chest
  for (const s of [-1, 1]) outer.add(part(strapGeo(), mat.strap, s * STRAP.x, STRAP.y, STRAP.z));
  const g = new THREE.Group();
  g.position.y = [0, 0, -0.03, -0.075][level]; // the bigger bags hang lower, so the top stays below the neck
  outer.add(g);
  const accent = glow(PACKS[level].color, level === 3 ? 3 : 2.2);
  if (level === 1) {
    // sling pack: one small soft bag worn high
    g.add(part(rbox(0.25, 0.27, 0.095, 0.035), mat.canvas, 0, 0.0, -0.05));
    g.add(part(rbox(0.26, 0.09, 0.105, 0.03), mat.canvasDark, 0, 0.095, -0.052));
    g.add(part(box(0.034, 0.03, 0.012), mat.brass, 0, 0.052, -0.106));
    g.add(part(box(0.11, 0.008, 0.006), accent, 0, -0.06, -0.099));
  } else if (level === 2) {
    // field pack: taller body, front pocket, two side pouches
    g.add(part(rbox(0.3, 0.37, 0.135, 0.04), mat.canvas, 0, -0.02, -0.07));
    g.add(part(rbox(0.31, 0.1, 0.145, 0.035), mat.canvasDark, 0, 0.125, -0.072));
    g.add(part(rbox(0.2, 0.15, 0.05, 0.02), mat.canvasDark, 0, -0.08, -0.152));
    for (const s of [-1, 1]) g.add(part(rbox(0.055, 0.15, 0.09, 0.02), mat.canvasDark, s * 0.17, -0.09, -0.075));
    for (const s of [-1, 1]) g.add(part(box(0.022, 0.2, 0.008), mat.strap, s * 0.085, 0.04, -0.141));
    for (const s of [-1, 1]) g.add(part(box(0.03, 0.026, 0.012), mat.brass, s * 0.085, 0.085, -0.147));
    g.add(part(box(0.14, 0.01, 0.006), accent, 0, -0.03, -0.179));
  } else {
    // hauler pack: frame pack with a bedroll across the top, big side pouches and a lit core strip
    g.add(part(rbox(0.33, 0.44, 0.17, 0.04), mat.canvasWarm, 0, -0.035, -0.088));
    g.add(part(rbox(0.34, 0.11, 0.18, 0.035), mat.canvasDark, 0, 0.14, -0.09));
    g.add(part(rbox(0.23, 0.19, 0.055, 0.02), mat.canvasDark, 0, -0.1, -0.192));
    for (const s of [-1, 1]) g.add(part(rbox(0.065, 0.2, 0.11, 0.022), mat.canvasDark, s * 0.19, -0.1, -0.09));
    // bedroll
    g.add(part(cyl(0.058, 0.36, 14), mat.canvas, 0, 0.245, -0.085, 0, 0, Math.PI / 2));
    for (const s of [-1, 1]) g.add(part(cyl(0.06, 0.02, 14), mat.strap, s * 0.11, 0.245, -0.085, 0, 0, Math.PI / 2));
    // frame rails and feet
    for (const s of [-1, 1]) g.add(part(cyl(0.009, 0.5, 6), mat.brass, s * 0.135, -0.03, -0.012));
    g.add(part(box(0.3, 0.014, 0.02), mat.brass, 0, -0.262, -0.02));
    for (const s of [-1, 1]) g.add(part(box(0.03, 0.03, 0.012), mat.brass, s * 0.07, 0.03, -0.222));
    g.add(part(box(0.012, 0.2, 0.006), accent, 0, 0.11, -0.176));
    g.add(part(box(0.16, 0.012, 0.006), accent, 0, -0.03, -0.221));
    // short aerial with a lit tip
    g.add(part(cyl(0.004, 0.22, 5), mat.dark, 0.15, 0.3, -0.12));
    g.add(part(new THREE.SphereGeometry(0.012, 8, 6), accent, 0.15, 0.415, -0.12));
  }
  return outer;
}

/**
 * Shoulder strap: a loop in back space from the top of the bag over the shoulder, down the front of the chest and back
 * under the arm (that part runs inside the torso). Half-width between the two straps, centre of the loop (mid-torso)
 * and its half-height / half-depth. Fitted to this character's torso (measured from the skinned mesh).
 */
const STRAP = { x: 0.105, y: 0.0, z: 0.145, ry: 0.205, rz: 0.15 };
let strapProto: THREE.BufferGeometry | null = null;
function strapGeo(): THREE.BufferGeometry {
  if (strapProto) return strapProto;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    pts.push(new THREE.Vector3(0, Math.sin(a) * STRAP.ry, Math.cos(a) * STRAP.rz));
  }
  const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 40, 0.009, 5, true);
  g.scale(2.6, 1, 1); // flat webbing rather than a rope
  return (strapProto = g);
}

const packProtos = new Map<number, THREE.Group>();

export function packModel(level: number): THREE.Group {
  let p = packProtos.get(level);
  if (!p) packProtos.set(level, (p = bake(buildPack(level))));
  const g = p.clone();
  g.name = `item:pack${level}`;
  return g;
}
