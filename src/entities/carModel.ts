import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { CarLook } from './carMaterials';

/**
 * The Skoda Octavia RS as the game uses it. Three files built by `node scripts/build-car.mjs` from the owner's model:
 * octavia-lod0.glb (close-up, ~90k triangles, one node per part), -lod1 (~21k), -lod2 (~3.7k, plus the collider
 * hulls). All three are already in car space: metres, +Y up, nose towards -Z, left = -X, tyres on y = 0, origin
 * under the middle of the car. Each wheel is a pivot at its hub centre with a part that spins and a part that
 * does not (the brake caliper).
 */

export interface CarWheelModel {
  /** Tyre, rim, brake disc: rolls with the wheel. Centred on the hub. */
  spin: THREE.Object3D;
  /** Brake caliper: steers and rides the suspension but does not roll. Close-up and middle level only. */
  brake: THREE.Object3D | null;
}

export interface CarLevel {
  /** Everything except the wheels. Carries the lowered ride height as its own transform. */
  body: THREE.Object3D;
  wheels: CarWheelModel[];
  triangles: number;
}

export interface CarAssets {
  /** Levels of detail, nearest first. */
  levels: CarLevel[];
  /** Hub centres in car space: front-left, front-right, rear-left, rear-right. */
  wheelCenters: THREE.Vector3[];
  wheelRadius: number;
  tyreWidth: number;
  /** Convex hull point sets for the chassis collider, from the model: [body up to the window line, cabin]. */
  hulls: Float32Array[];
  /** Box round the body without mirrors: width, height, length. */
  size: THREE.Vector3;
  look: CarLook;
  /** Named parts of the close-up model (hood, roof, sunroof_glass, door_fl, mirror_l, grille, headlight_l, ...). */
  parts: Record<string, THREE.Object3D>;
  /** Pivot of the steering wheel; its local +Y is the steering column, pointing back at the driver. */
  steeringWheel: THREE.Object3D | null;
  /** Points measured on the model, in car space. */
  points: {
    /** Projector lenses (left, right): where the beams and their glare come from. */
    headlamps: THREE.Vector3[];
    /** Where the driver's hips go: on the left seat's cushion, against its backrest. */
    hip: THREE.Vector3;
    /** The driver's eyes. */
    eye: THREE.Vector3;
    /** Where the driver's left and right foot rest (footwell, towards the pedals). */
    pedals: THREE.Vector3[];
    /** Rim of the steering wheel: centre, radius. */
    wheelRim: { centre: THREE.Vector3; radius: number };
    /** Middle of the hood's front edge (damage smoke). */
    engine: THREE.Vector3;
    /** Exhaust tips. */
    exhaust: THREE.Vector3[];
  };
}

/** How far the driver leans back (rad). The seated clip is bolt upright, which puts the head in the roof and the eyes over the steering wheel. */
export const SEAT_RECLINE = 0.21;

export const WHEEL_NAMES = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'] as const;

const _v = new THREE.Vector3();

function boxOf(o: THREE.Object3D, materialName?: string): THREE.Box3 {
  const box = new THREE.Box3();
  o.updateWorldMatrix(true, true);
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (!m.isMesh) return;
    if (materialName && (m.material as THREE.Material).name !== materialName) return;
    const pos = m.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) box.expandByPoint(_v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld));
  });
  return box;
}

function pointsOf(o: THREE.Object3D): Float32Array {
  const out: number[] = [];
  o.updateWorldMatrix(true, true);
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (!m.isMesh) return;
    const pos = m.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) { _v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld); out.push(_v.x, _v.y, _v.z); }
  });
  return new Float32Array(out);
}

function triangles(o: THREE.Object3D): number {
  let n = 0;
  o.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh) n += (m.geometry.index ? m.geometry.index.count : m.geometry.getAttribute('position').count) / 3; });
  return n;
}

export async function loadCarAssets(): Promise<CarAssets> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const files = await Promise.all([0, 1, 2].map((i) => loader.loadAsync(`./models/octavia-lod${i}.glb`)));
  const look = new CarLook();
  const levels: CarLevel[] = [];
  const hulls: Float32Array[] = [];
  const parts: Record<string, THREE.Object3D> = {};
  const wheelCenters: THREE.Vector3[] = [];
  let wheelRadius = 0.333, tyreWidth = 0.238;

  files.forEach((gltf, lod) => {
    const root = gltf.scene.getObjectByName('octavia')!;
    root.updateMatrixWorld(true);
    const body = root.getObjectByName('body')!;
    if (lod === 0) {
      wheelRadius = root.userData.wheelRadius ?? wheelRadius;
      tyreWidth = root.userData.tyreWidth ?? tyreWidth;
      for (const c of body.children) parts[c.name] = c;
    }
    // the collider hulls ride in the far level's file; they are shapes for the physics, not something to draw
    for (const name of ['collider_lower', 'collider_upper']) {
      const c = root.getObjectByName(name);
      if (!c) continue;
      hulls.push(pointsOf(c));
      c.removeFromParent();
    }
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const name = (m.material as THREE.Material).name;
      const mat = look.mats[name];
      if (mat) m.material = mat;
      else console.warn(`[car] no game material for "${name}"`);
      m.castShadow = lod < 2 && !(m.material as THREE.Material).transparent && !name.startsWith('lamp_') && name !== 'plate';
      m.receiveShadow = lod === 0;
      m.name = `fx:car-${m.name}`;
    });
    const wheels: CarWheelModel[] = WHEEL_NAMES.map((w) => {
      const pivot = root.getObjectByName(w)!;
      if (lod === 0) wheelCenters.push(pivot.position.clone());
      const spin = new THREE.Group(), brake = new THREE.Group();
      for (const c of [...pivot.children]) (c.name.endsWith('_brake') ? brake : spin).add(c);
      return { spin, brake: brake.children.length ? brake : null };
    });
    body.removeFromParent();
    levels.push({ body, wheels, triangles: triangles(body) + wheels.reduce((n, w) => n + triangles(w.spin) + (w.brake ? triangles(w.brake) : 0), 0) });
  });
  if (hulls.length !== 2) throw new Error('car collider hulls missing from octavia-lod2.glb');

  // ---- measurements on the model (car space)
  const hullBox = new THREE.Box3();
  for (const h of hulls) for (let i = 0; i < h.length; i += 3) hullBox.expandByPoint(_v.set(h[i], h[i + 1], h[i + 2]));
  const size = hullBox.getSize(new THREE.Vector3());
  size.y = hullBox.max.y;

  const holder = new THREE.Group();          // the body has to be in a scene graph to be measured in car space
  holder.add(levels[0].body);
  holder.updateMatrixWorld(true);
  const headlamps = ['headlight_l', 'headlight_r'].map((n) => boxOf(parts[n], 'lamp_head').getCenter(new THREE.Vector3()));
  // driver's seat: the left front one. Cushion height and backrest are found by probing the seat mesh.
  const seats = boxOf(parts.cabin, 'seat');
  const sw = parts.steering_wheel ?? null;
  // the driver sits behind the steering wheel (left-hand drive); failing that, in the left fifth of the cabin
  const sx = sw ? sw.getWorldPosition(new THREE.Vector3()).x : seats.min.x + (seats.max.x - seats.min.x) * 0.19;
  const rc = new THREE.Raycaster();
  const seatMeshes: THREE.Mesh[] = [];
  parts.cabin.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh && (m.material as THREE.Material).name === 'seat') seatMeshes.push(m); });
  const probe = (from: THREE.Vector3, dir: THREE.Vector3) => { rc.set(from, dir); rc.far = 3; return rc.intersectObjects(seatMeshes, false)[0]?.point ?? null; };
  const zFront = seats.min.z;
  const cushion = probe(new THREE.Vector3(sx, seats.max.y + 0.2, zFront + 0.3), new THREE.Vector3(0, -1, 0));
  const cushionY = cushion ? cushion.y : seats.min.y + 0.2;
  const back = probe(new THREE.Vector3(sx, cushionY + 0.3, zFront), new THREE.Vector3(0, 0, 1));
  const backZ = back ? back.z : zFront + 0.55;
  // sunk a little into the cushion, a hand's width off the backrest; the eyes are 73 cm above the hip joints
  const hip = new THREE.Vector3(sx, cushionY + 0.03, backZ - 0.14);
  // the eyes are 73 cm from the hip joints along the reclined back, 7 cm ahead of it
  const eye = new THREE.Vector3(sx, hip.y + 0.735 * Math.cos(SEAT_RECLINE) - 0.07 * Math.sin(SEAT_RECLINE), hip.z + 0.735 * Math.sin(SEAT_RECLINE) - 0.07 * Math.cos(SEAT_RECLINE));
  const floorY = boxOf(parts.cabin, 'interior_dark').min.y;
  const pedals = [new THREE.Vector3(sx - 0.13, floorY + 0.1, hip.z - 0.74), new THREE.Vector3(sx + 0.1, floorY + 0.12, hip.z - 0.8)];
  const rimBox = sw ? boxOf(sw) : new THREE.Box3(new THREE.Vector3(sx - 0.17, 0.75, -0.6), new THREE.Vector3(sx + 0.17, 1.0, -0.5));
  const wheelRim = { centre: sw ? sw.getWorldPosition(new THREE.Vector3()) : rimBox.getCenter(new THREE.Vector3()), radius: (rimBox.max.x - rimBox.min.x) / 2 - 0.012 };
  const hoodBox = boxOf(parts.hood);
  const engine = new THREE.Vector3(0, hoodBox.max.y, hoodBox.min.z + 0.5);
  const under = boxOf(parts.underbody, 'chrome');
  const exhaust = [-1, 1].map((s) => new THREE.Vector3(s * (under.max.x - 0.12), (under.min.y + under.max.y) / 2, under.max.z));
  holder.remove(levels[0].body);

  return { levels, wheelCenters, wheelRadius, tyreWidth, hulls, size, look, parts, steeringWheel: sw, points: { headlamps, hip, eye, pedals, wheelRim, engine, exhaust } };
}
