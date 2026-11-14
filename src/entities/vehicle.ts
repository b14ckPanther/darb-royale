import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RAPIER, Physics, FILTER, GROUP, groups } from '../physics/physics';
import type { Game } from '../game/game';
import type { Combatant } from './combatant';
import type { Intents } from '../core/input';
import { clamp, damp, lerp, dirToYaw, angleDelta } from '../core/math';
import { audio } from '../audio/audio';
import { WORLD } from '../config/tuning';

export interface CarAssets {
  /** Body (everything except the wheels), in car space: -Z forward, +Y up, origin on the ground under the centre. */
  body: THREE.Group;
  /** One wheel assembly, centred on its hub, as extracted from the model (the front-left one). */
  wheels: THREE.Group[];
  wheelCenters: THREE.Vector3[];
  wheelRadius: number;
  /** Convex hull points for the chassis collider, taken from the model's vertices. */
  hullPoints: Float32Array;
  size: THREE.Vector3;
  /** Lower-detail copy of the same car, shown when it is far from the camera. */
  lod?: { body: THREE.Group; wheels: THREE.Group[] };
}

const CAR = {
  mass: 1250,
  engine: 7200, // N at the wheels, low speed
  maxSpeed: 25, // m/s forward (90 km/h)
  maxReverse: 8,
  brake: 125,
  handbrake: 70,
  steerMax: 0.6,
  steerMin: 0.14,
  suspRest: 0.3,
  suspStiff: 44,
  suspComp: 3.4,
  suspRelax: 4.6,
  suspTravel: 0.2,
  grip: 2.3,
  gripRear: 2.05,
  clearance: 0.19,
  hp: 420,
} as const;

/** Load the user's Toyota and turn it into game-ready parts (re-oriented, wheels split off, hull points). */
export async function loadCarAssets(): Promise<CarAssets> {
  const [high, low] = await Promise.all([loadCarModel('./models/toyota-high.glb'), loadCarModel('./models/toyota-low.glb').catch(() => null)]);
  if (low && low.wheels.length === 4) high.lod = { body: low.body, wheels: low.wheels };
  return high;
}

async function loadCarModel(url: string): Promise<CarAssets> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(url);
  const src = gltf.scene;
  src.updateMatrixWorld(true);
  // The model is authored Z-up in centimetres with its nose towards -Y. Convert to metres, Y-up, nose to -Z.
  const fix = new THREE.Matrix4().makeBasis(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0)).scale(new THREE.Vector3(0.01, 0.01, 0.01));
  const meshes: { geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial }[] = [];
  const bounds = new THREE.Box3();
  src.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const g = m.geometry.clone();
    // de-quantise into plain float attributes in car space
    const pos = g.getAttribute('position');
    const arr = new Float32Array(pos.count * 3);
    const v = new THREE.Vector3();
    const mat4 = new THREE.Matrix4().multiplyMatrices(fix, m.matrixWorld);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos as THREE.BufferAttribute, i).applyMatrix4(mat4);
      arr[i * 3] = v.x; arr[i * 3 + 1] = v.y; arr[i * 3 + 2] = v.z;
    }
    const ng = new THREE.BufferGeometry();
    ng.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    if (g.index) ng.setIndex(g.index.clone());
    const nrm = g.getAttribute('normal');
    if (nrm) {
      const n3 = new THREE.Matrix3().getNormalMatrix(mat4);
      const na = new Float32Array(nrm.count * 3);
      for (let i = 0; i < nrm.count; i++) {
        v.fromBufferAttribute(nrm as THREE.BufferAttribute, i).applyMatrix3(n3).normalize();
        na[i * 3] = v.x; na[i * 3 + 1] = v.y; na[i * 3 + 2] = v.z;
      }
      ng.setAttribute('normal', new THREE.BufferAttribute(na, 3));
    } else ng.computeVertexNormals();
    ng.computeBoundingBox();
    bounds.union(ng.boundingBox!);
    meshes.push({ geo: ng, mat: (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial });
  });
  // sit the car on y = 0 and centre it
  const off = new THREE.Vector3(-(bounds.min.x + bounds.max.x) / 2, -bounds.min.y, -(bounds.min.z + bounds.max.z) / 2);
  for (const m of meshes) { m.geo.translate(off.x, off.y, off.z); m.geo.computeBoundingBox(); }
  bounds.translate(off);
  const size = bounds.getSize(new THREE.Vector3());

  // tyres: the mesh that touches the ground and is no taller than a wheel
  const tyre = meshes.filter((m) => m.geo.boundingBox!.min.y < 0.02 && m.geo.boundingBox!.max.y < 0.75).sort((a, b) => a.geo.boundingBox!.max.y - b.geo.boundingBox!.max.y)[0];
  const tb = tyre.geo.boundingBox!;
  const radius = (tb.max.y - tb.min.y) / 2;
  // wheel hubs from the tyre mesh, per quadrant
  const centers: THREE.Vector3[] = [];
  const tp = tyre.geo.getAttribute('position');
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const bb = new THREE.Box3();
    const v = new THREE.Vector3();
    for (let i = 0; i < tp.count; i++) { v.fromBufferAttribute(tp as THREE.BufferAttribute, i); if (Math.sign(v.x) === sx && Math.sign(v.z) === sz) bb.expandByPoint(v); }
    centers.push(bb.getCenter(new THREE.Vector3()));
  }
  // order: front-left, front-right, rear-left, rear-right (front = -Z, left = -X)
  centers.sort((a, b) => (a.z !== b.z && Math.sign(a.z) !== Math.sign(b.z) ? a.z - b.z : a.x - b.x));

  // Split every triangle that belongs to a wheel (inside the wheel's cylinder) away from the body.
  const body = new THREE.Group();
  const wheelParts: Map<THREE.Material, number[]>[] = centers.map(() => new Map());
  const hull: number[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const wheelOf = (p: THREE.Vector3) => {
    for (let k = 0; k < centers.length; k++) {
      const w = centers[k];
      if (Math.abs(p.x - w.x) < 0.2 && Math.hypot(p.y - w.y, p.z - w.z) < radius + 0.015) return k;
    }
    return -1;
  };
  for (const m of meshes) {
    const pos = m.geo.getAttribute('position') as THREE.BufferAttribute;
    const nor = m.geo.getAttribute('normal') as THREE.BufferAttribute;
    const idx = m.geo.index!;
    const keep: number[] = [];
    for (let i = 0; i < idx.count; i += 3) {
      const i0 = idx.getX(i), i1 = idx.getX(i + 1), i2 = idx.getX(i + 2);
      a.fromBufferAttribute(pos, i0); b.fromBufferAttribute(pos, i1); c.fromBufferAttribute(pos, i2);
      const k = wheelOf(a);
      if (k >= 0 && wheelOf(b) === k && wheelOf(c) === k) {
        let list = wheelParts[k].get(m.mat);
        if (!list) wheelParts[k].set(m.mat, (list = []));
        for (const j of [i0, i1, i2]) {
          a.fromBufferAttribute(pos, j);
          list.push(a.x - centers[k].x, a.y - centers[k].y, a.z - centers[k].z, nor.getX(j), nor.getY(j), nor.getZ(j));
        }
      } else keep.push(i0, i1, i2);
    }
    m.geo.setIndex(keep);
    if (keep.length) {
      const mesh = new THREE.Mesh(m.geo, m.mat);
      mesh.castShadow = !m.mat.transparent;
      mesh.receiveShadow = true;
      mesh.name = `fx:car-${m.mat.name}`;
      body.add(mesh);
      // hull from body vertices above the ground clearance (keeps kerbs from snagging the floor pan)
      const step = Math.max(1, Math.floor(pos.count / 500));
      for (let i = 0; i < pos.count; i += step) {
        a.fromBufferAttribute(pos, i);
        if (m.mat.name === 'mirror') continue;
        hull.push(a.x, Math.max(a.y, CAR.clearance), a.z);
      }
    }
  }
  // The model's wheel is ONE mesh with one material: tyre and alloy face together (their difference lived in a
  // texture the files no longer carry). Split it by radius: the alloy face is a thin disc on the outside, the tyre is
  // the part that spans the wheel's full width, so the tyre starts at the smallest radius from which the mesh is
  // full-width all the way out. Rubber and alloy then get their own materials.
  const rubber = tyre.mat.clone();
  rubber.name = 'tyre';
  rubber.color.set(0x0b0c0c); rubber.roughness = 0.94; rubber.metalness = 0;
  const alloy = tyre.mat.clone();
  alloy.name = 'alloy';
  alloy.color.set(0xc9d0cd); alloy.roughness = 0.36; alloy.metalness = 0.6; // part diffuse, so the rim still reads on the car's shadow side at night
  const BINS = 20;
  const tyreInner = (data: number[]) => {
    const lo = new Array(BINS).fill(Infinity), hi = new Array(BINS).fill(-Infinity);
    let x0 = Infinity, x1 = -Infinity;
    for (let i = 0; i < data.length; i += 6) {
      const bin = Math.min(BINS - 1, Math.floor((Math.hypot(data[i + 1], data[i + 2]) / radius) * BINS));
      lo[bin] = Math.min(lo[bin], data[i]); hi[bin] = Math.max(hi[bin], data[i]);
      x0 = Math.min(x0, data[i]); x1 = Math.max(x1, data[i]);
    }
    let bin = BINS;
    while (bin > BINS / 2 && (lo[bin - 1] === Infinity || hi[bin - 1] - lo[bin - 1] > 0.6 * (x1 - x0))) bin--;
    return (bin / BINS) * radius;
  };
  const makeMesh = (data: number[], mat: THREE.Material, k: number) => {
    const g = new THREE.BufferGeometry();
    const n = data.length / 6;
    const p = new Float32Array(n * 3), nn = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { p.set(data.slice(i * 6, i * 6 + 3), i * 3); nn.set(data.slice(i * 6 + 3, i * 6 + 6), i * 3); }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nn, 3));
    const mesh = new THREE.Mesh(g, mat);
    mesh.castShadow = true;
    mesh.name = `fx:car-wheel${k}`;
    return mesh;
  };
  const wheels = wheelParts.map((parts, k) => {
    const grp = new THREE.Group();
    for (const [mat, data] of parts) {
      if (mat !== tyre.mat) { grp.add(makeMesh(data, mat, k)); continue; }
      const inner = tyreInner(data) - 0.002;
      const tyreData: number[] = [], rimData: number[] = [];
      for (let i = 0; i < data.length; i += 18) {
        // one triangle = 3 vertices of 6 numbers; it is tyre when its centre lies outside the rim
        const cy = (data[i + 1] + data[i + 7] + data[i + 13]) / 3, cz = (data[i + 2] + data[i + 8] + data[i + 14]) / 3;
        const out = Math.hypot(cy, cz) >= inner ? tyreData : rimData;
        for (let j = 0; j < 18; j++) out.push(data[i + j]);
      }
      if (tyreData.length) grp.add(makeMesh(tyreData, rubber, k));
      if (rimData.length) grp.add(makeMesh(rimData, alloy, k));
      grp.userData.tyreInner = inner;
    }
    return grp;
  });

  // materials: make the paint and glass sit in the night palette
  for (const m of meshes) {
    const mt = m.mat;
    mt.envMapIntensity = 1.25;
    if (mt.name === 'carpaint') { mt.color.set(0x0f3a2c); mt.metalness = 0.75; mt.roughness = 0.28; }
    if (mt.name === 'chrome' || mt.name === 'glossymetal') { mt.metalness = 1; mt.roughness = 0.16; }
    if (mt.name.includes('glass')) { mt.transparent = true; mt.depthWrite = false; mt.roughness = 0.05; if (mt.name === 'clearglass' || mt.name === 'greenglass') mt.opacity = Math.min(mt.opacity, 0.32); }
    if (mt.name === 'interior' || mt.name === 'lambert1') { mt.color.set(mt.name === 'interior' ? 0x23302a : 0x1a211e); mt.roughness = 0.85; mt.metalness = 0; mt.envMapIntensity = 0.4; }
    if (/^Material__/.test(mt.name)) { mt.color.multiplyScalar(0.55); mt.envMapIntensity = 0.5; }
    // The model files carry no colours or textures at all (every material is plain white), so each one is given its
    // look here (tyre rubber and wheel alloy are set where the wheel mesh is split, above).
    if (mt.name === 'black') { mt.color.set(0x0a0d0c); mt.roughness = 0.62; mt.metalness = 0.1; mt.envMapIntensity = 0.5; }
    if (mt.name === 'brakedisk') { mt.color.set(0x6a706e); mt.roughness = 0.42; mt.metalness = 0.9; }
    if (mt.name === 'mirror') { mt.color.set(0xdfe6e3); mt.roughness = 0.04; mt.metalness = 1; mt.envMapIntensity = 1.6; }
    if (mt.name === 'redglass') { mt.emissive.set(0xff2a1a); mt.emissiveIntensity = 0.6; }
    if (mt.name === 'orangeglass') { mt.emissive.set(0xff8a2a); mt.emissiveIntensity = 0.3; }
  }
  rubber.envMapIntensity = 0.22;
  alloy.envMapIntensity = 1.3;
  return { body, wheels, wheelCenters: centers, wheelRadius: radius, hullPoints: new Float32Array(hull), size };
}

const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _f = new THREE.Vector3(), _r = new THREE.Vector3(), _u = new THREE.Vector3();
const _m = new THREE.Matrix4(), _inv = new THREE.Matrix4();
const X_AXIS = new THREE.Vector3(1, 0, 0), Y_AXIS = new THREE.Vector3(0, 1, 0);

/** Bare physics car: chassis body, hull collider from the model, Rapier ray-cast vehicle controller. */
export class CarBody {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  ctrl: RAPIER.DynamicRayCastVehicleController;
  steer = 0;
  /** Signed speed along the car's forward axis (m/s). */
  speed = 0;
  half: THREE.Vector3;

  constructor(private physics: Physics, assets: CarAssets, memberBit: number, filterMask: number, private wheelFilter: number, entity?: any) {
    const w = physics.world;
    this.half = assets.size.clone().multiplyScalar(0.5);
    this.body = w.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 40, 0).setLinearDamping(0.02).setAngularDamping(0.9).setCcdEnabled(true).setCanSleep(false),
    );
    const desc = RAPIER.ColliderDesc.convexHull(assets.hullPoints)!;
    // Low centre of mass keeps it planted in corners.
    const hx = this.half.x, hz = this.half.z, hy = this.half.y;
    desc.setMassProperties(CAR.mass, { x: 0, y: 0.34, z: 0.05 }, {
      x: (CAR.mass / 3) * (hy * hy + hz * hz) * 0.7, y: (CAR.mass / 3) * (hx * hx + hz * hz) * 0.7, z: (CAR.mass / 3) * (hx * hx + hy * hy),
    }, { x: 0, y: 0, z: 0, w: 1 });
    desc.setFriction(0.35).setRestitution(0.1).setCollisionGroups(groups(memberBit, filterMask)).setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(CAR.mass * 22);
    this.collider = w.createCollider(desc, this.body);
    physics.info.set(this.collider.handle, { surface: 'metal', entity });
    const c = (this.ctrl = w.createVehicleController(this.body));
    c.indexUpAxis = 1;
    c.setIndexForwardAxis = 2;
    assets.wheelCenters.forEach((wc, i) => {
      // suspension hard point above the hub; the ray goes straight down in chassis space
      c.addWheel({ x: wc.x, y: wc.y + CAR.suspRest, z: wc.z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, CAR.suspRest, assets.wheelRadius);
      c.setWheelSuspensionStiffness(i, CAR.suspStiff);
      c.setWheelSuspensionCompression(i, CAR.suspComp);
      c.setWheelSuspensionRelaxation(i, CAR.suspRelax);
      c.setWheelMaxSuspensionTravel(i, CAR.suspTravel);
      c.setWheelMaxSuspensionForce(i, 60000);
      c.setWheelFrictionSlip(i, i < 2 ? CAR.grip : CAR.gripRear);
      c.setWheelSideFrictionStiffness(i, 1);
    });
  }

  place(x: number, y: number, z: number, yaw: number) {
    _q.setFromAxisAngle(Y_AXIS, yaw);
    this.body.setTranslation({ x, y, z }, true);
    this.body.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.steer = 0;
    this.speed = 0;
  }

  /** throttle -1..1 (negative = brake / reverse), steer -1..1 (right positive). Call before world.step(). */
  drive(throttle: number, steerIn: number, handbrake: boolean, dt: number) {
    const c = this.ctrl;
    const r = this.body.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    _f.set(0, 0, -1).applyQuaternion(_q);
    const lv = this.body.linvel();
    this.speed = lv.x * _f.x + lv.y * _f.y + lv.z * _f.z;
    const sp = this.speed;
    const abs = Math.abs(sp);
    // steering eases off with speed and moves at a human rate
    const maxSteer = lerp(CAR.steerMax, CAR.steerMin, clamp(abs / 22, 0, 1));
    this.steer = damp(this.steer, -steerIn * maxSteer, steerIn === 0 ? 9 : 6.5, dt);
    let force = 0, brake = 0;
    if (throttle > 0.02) {
      if (sp < -1.2) brake = CAR.brake * throttle;
      else force = CAR.engine * throttle * clamp(1.15 - sp / CAR.maxSpeed, 0, 1);
    } else if (throttle < -0.02) {
      if (sp > 1.2) brake = CAR.brake * -throttle;
      else force = CAR.engine * 0.62 * throttle * clamp(1.1 - -sp / CAR.maxReverse, 0, 1);
    } else brake = 3.2; // engine braking
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      c.setWheelSteering(i, front ? this.steer : 0);
      // rear-biased all-wheel drive: lively but controllable. Forward is -Z, so forward thrust is a negative force.
      c.setWheelEngineForce(i, -force * (front ? 0.2 : 0.3));
      c.setWheelBrake(i, front ? brake * 0.6 : brake * 0.4 + (handbrake ? CAR.handbrake : 0));
      c.setWheelFrictionSlip(i, front ? CAR.grip : handbrake ? CAR.gripRear * 0.42 : CAR.gripRear);
    }
    c.updateVehicle(dt, undefined, this.wheelFilter);
  }

  wheelsOnGround(): number {
    let n = 0;
    for (let i = 0; i < 4; i++) if (this.ctrl.wheelIsInContact(i)) n++;
    return n;
  }

  dispose() {
    this.physics.info.delete(this.collider.handle);
    this.physics.world.removeVehicleController(this.ctrl);
    this.physics.world.removeRigidBody(this.body);
  }
}

/** The drivable Toyota: physics car + visuals + enter/exit + damage + audio. */
export class Vehicle {
  car: CarBody;
  root = new THREE.Group();
  /** One holder per wheel (front-left, front-right, rear-left, rear-right), in the same order as the physics wheels. */
  readonly wheelMeshes: THREE.Group[] = [];
  /**
   * What each PHYSICS wheel is doing, read from the vehicle controller after every physics step: rolling angle,
   * steering angle, suspension length. Kept for the last two steps so the visuals interpolate between them.
   */
  private wheelNow = new Float32Array(12);
  private wheelPrev = new Float32Array(12);
  driver: Combatant | null = null;
  hp: number = CAR.hp;
  readonly maxHp: number = CAR.hp;
  destroyed = false;
  readonly pos = new THREE.Vector3();
  readonly quat = new THREE.Quaternion();
  private prevPos = new THREE.Vector3();
  private prevQuat = new THREE.Quaternion();
  yaw = 0;
  speed = 0;
  private throttle = 0;
  private steerIn = 0;
  private handbrake = false;
  private flipT = 0;
  private gear = 1;
  private rpm = 0;
  private skidT = 0;
  private hitCd = new Map<number, number>();
  private headlights: THREE.SpotLight;
  private lampMat: THREE.SpriteMaterial;
  private tailMat: THREE.MeshStandardMaterial | null = null;
  private spawn = { x: 0, y: 0.6, z: 0, yaw: 0 };
  private lookIdle = 0;
  private crashCd = 0;
  private farLod = false;
  /**
   * A driver who was killed at the wheel. They are no longer the driver as far as the game is concerned, but the
   * body stays in the seat while it dissolves instead of being teleported out to stand beside the car.
   */
  private corpse: Combatant | null = null;
  private corpseT = 0;
  /** The seat the driver's hips are placed on, in car space. */
  static readonly SEAT = new THREE.Vector3(-0.39, -0.17, 0.22);
  body: RAPIER.RigidBody;

  constructor(private g: Game, private assets: CarAssets) {
    this.car = new CarBody(g.physics, assets, GROUP.VEHICLE, 0xffff & ~(GROUP.PLAYER | GROUP.BOT | GROUP.TESTER), FILTER.vehicleWheels, this);
    this.body = this.car.body;
    this.root.name = 'fx:toyota';
    this.root.add(assets.body);
    assets.wheels.forEach((w, i) => {
      const holder = new THREE.Group();
      holder.position.copy(assets.wheelCenters[i]);
      holder.add(w);
      if (assets.lod) { assets.lod.wheels[i].visible = false; holder.add(assets.lod.wheels[i]); }
      this.root.add(holder);
      this.wheelMeshes.push(holder);
    });
    if (assets.lod) { assets.lod.body.visible = false; this.root.add(assets.lod.body); }
    assets.body.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m && m.name === 'redglass') this.tailMat = m;
    });
    // headlamp glow (soft additive sprites over the model's own lamps) + one real spotlight, lit while driven
    this.lampMat = new THREE.SpriteMaterial({ map: lampTexture(), color: 0xffe9bd, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const hz = -assets.size.z / 2 + 0.16;
    for (const sx of [-1, 1]) {
      const lamp = new THREE.Sprite(this.lampMat);
      lamp.position.set(sx * 0.7, 0.7, hz);
      lamp.scale.setScalar(0.62);
      lamp.name = 'fx:car-headlamp';
      this.root.add(lamp);
    }
    const sl = (this.headlights = new THREE.SpotLight(0xffe2a8, 0, 46, 0.52, 0.55, 1.3));
    sl.position.set(0, 0.8, hz);
    sl.target.position.set(0, -0.2, hz - 12);
    this.root.add(sl, sl.target);
    g.engine.scene.add(this.root);
    g.onFixed.push((dt) => this.fixed(dt));
  }

  setSpawn(x: number, z: number, yaw: number) {
    this.spawn = { x, y: g0(this.g, x, z) + 0.55, z, yaw };
    this.reset();
  }

  reset() {
    if (this.driver) this.eject(false);
    this.clearCorpse();
    this.car.place(this.spawn.x, this.spawn.y, this.spawn.z, this.spawn.yaw);
    this.hp = this.maxHp;
    this.destroyed = false;
    this.root.visible = true;
    this.car.collider.setEnabled(true);
    this.pos.set(this.spawn.x, this.spawn.y, this.spawn.z);
    this.prevPos.copy(this.pos);
    this.quat.setFromAxisAngle(Y_AXIS, this.spawn.yaw);
    this.prevQuat.copy(this.quat);
    this.throttle = this.steerIn = 0;
    this.hitCd.clear();
    // settling onto the suspension after a (re)spawn is not a crash
    this.crashCd = this.g.time + 1.5;
  }

  // ---------------------------------------------------------------- enter / exit

  canEnter(c: Combatant): boolean {
    if (this.destroyed || this.driver || !c.alive) return false;
    if (Math.abs(this.speed) > 4) return false;
    return c.pos.distanceTo(this.pos) < 3.4 && Math.abs(c.pos.y - this.pos.y) < 2.2;
  }

  tryEnter(c: Combatant): boolean {
    if (!this.canEnter(c)) return false;
    this.driver = c;
    c.vehicle = this;
    c.seated = true;
    c.cancelActions();
    c.motor.setEnabled(false);
    c.motor.frozen = true;
    c.rig.weaponMount.visible = false;
    this.g.events.emit('vehicle', { type: 'enter', pos: this.pos.clone() });
    if (c.isPlayer) {
      this.g.cam.distScale = 1.85;
      this.g.cam.excludeBody = this.body;
      this.g.cam.yaw = this.yaw;
      this.g.cam.pitch = -0.16;
    }
    return true;
  }

  /** Find a free spot beside the car and put the driver there. */
  eject(emit = true) {
    const c = this.driver;
    if (!c) return;
    const g = this.g;
    _f.set(0, 0, -1).applyQuaternion(this.quat).setY(0).normalize();
    _r.set(-_f.z, 0, _f.x); // right
    const tries: [number, number][] = [[-1.75, 0.2], [1.75, 0.2], [-1.75, 1.6], [1.75, 1.6], [-1.75, -1.4], [1.75, -1.4], [0, 3.4], [0, -3.4]];
    let placed = false;
    for (const [side, fwd] of tries) {
      const x = this.pos.x + _r.x * side - _f.x * fwd, z = this.pos.z + _r.z * side - _f.z * fwd;
      const y = g.physics.groundY(x, z, this.pos.y + 2.2, FILTER.worldOnly);
      if (y < this.pos.y - 3 || y > this.pos.y + 1.2) continue;
      let blocked = false;
      g.physics.world.intersectionsWithShape({ x, y: y + 0.95, z }, { x: 0, y: 0, z: 0, w: 1 }, new RAPIER.Capsule(0.56, 0.3), () => { blocked = true; return false; }, undefined, FILTER.staticAndDyn);
      if (blocked) continue;
      c.teleport(x, y + 0.05, z, this.yaw);
      placed = true;
      break;
    }
    if (!placed) {
      // Last resort: the roof - unless the car is gone (destroyed), in which case the ground where it stood.
      if (this.destroyed) c.teleport(this.pos.x, g.physics.groundY(this.pos.x, this.pos.z, this.pos.y + 2.2, FILTER.worldOnly) + 0.05, this.pos.z, this.yaw);
      else c.teleport(this.pos.x, this.pos.y + 1.7, this.pos.z, this.yaw);
    }
    c.vehicle = null;
    c.seated = false;
    c.motor.frozen = false;
    c.motor.setEnabled(true);
    c.motor.vel.set(0, 0, 0);
    c.rig.root.quaternion.identity();
    c.refreshWeaponModel();
    this.driver = null;
    this.throttle = this.steerIn = 0;
    if (c.isPlayer) {
      g.cam.distScale = 1;
      g.cam.excludeBody = null;
      audio.setEngine(null);
    }
    if (emit) g.events.emit('vehicle', { type: 'exit', pos: this.pos.clone() });
  }

  /** The driver has been killed: hand the car back, but leave the body in the seat until it has dissolved. */
  private releaseDead() {
    const c = this.driver;
    if (!c) return;
    this.driver = null;
    c.vehicle = null;
    this.throttle = this.steerIn = 0;
    this.corpse = c;
    this.corpseT = 1.3;
    if (c.isPlayer) audio.setEngine(null);
  }

  private clearCorpse() {
    const c = this.corpse;
    if (!c) return;
    this.corpse = null;
    c.seated = false;
    c.rig.root.quaternion.identity();
    if (c.isPlayer) { this.g.cam.distScale = 1; this.g.cam.excludeBody = null; }
  }

  /** World position of the driver's seat (tests, replay checks). */
  seatWorld(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(Vehicle.SEAT).applyQuaternion(this.root.quaternion).add(this.root.position);
  }

  private readWheels(snap = false) {
    const c = this.car.ctrl;
    this.wheelPrev.set(this.wheelNow);
    for (let i = 0; i < 4; i++) {
      this.wheelNow[i * 3] = c.wheelRotation(i) ?? 0;
      this.wheelNow[i * 3 + 1] = c.wheelSteering(i) ?? 0;
      this.wheelNow[i * 3 + 2] = c.wheelSuspensionLength(i) ?? CAR.suspRest;
    }
    if (snap) this.wheelPrev.set(this.wheelNow);
  }

  /** Physics state of wheel `i` (tests, lab): rolling angle (rad), steering angle (rad), suspension length (m), on the ground? */
  wheelState(i: number) {
    const c = this.car.ctrl;
    return { rotation: c.wheelRotation(i) ?? 0, steering: c.wheelSteering(i) ?? 0, suspension: c.wheelSuspensionLength(i) ?? 0, contact: c.wheelIsInContact(i) };
  }

  /** Set the driving inputs directly (bots, the animation lab). */
  drive(throttle: number, steer: number, handbrake = false) {
    this.throttle = clamp(throttle, -1, 1);
    this.steerIn = clamp(steer, -1, 1);
    this.handbrake = handbrake;
  }

  /** One line per wheel for the lab readout: spin angle, steer angle, suspension length. */
  wheelReadout(): string {
    const c = this.car.ctrl;
    const susp = [0, 1, 2, 3].map((i) => ((c.wheelSuspensionLength(i) ?? 0) * 100).toFixed(0)).join(' ');
    const rpm = [0, 1, 2, 3].map((i) => Math.abs(((this.wheelNow[i * 3] - this.wheelPrev[i * 3]) * 60 * 60) / (Math.PI * 2)).toFixed(0)).join(' ');
    return `steer ${((this.car.steer * 180) / Math.PI).toFixed(0)}°\n           wheels ${rpm} rpm (FL FR RL RR)\n           suspension ${susp} cm`;
  }

  /** Player input while driving. Returns true (on-foot control is skipped). */
  control(i: Intents, dt: number): boolean {
    const g = this.g;
    this.throttle = clamp(i.throttle, -1, 1);
    this.steerIn = clamp(i.steer, -1, 1);
    this.handbrake = i.handbrake;
    if (i.hornPressed) g.events.emit('vehicle', { type: 'horn' });
    if (i.viewPressed) g.cam.toggleView();
    // free look, drifting back behind the car when the mouse is left alone
    if (Math.abs(i.lookX) + Math.abs(i.lookY) > 0.0005) this.lookIdle = 0;
    else this.lookIdle += dt;
    g.cam.look(i.lookX, i.lookY);
    if (this.lookIdle > 1.1 && Math.abs(this.speed) > 2 && !g.cam.firstPerson) {
      const behind = this.speed < -1 ? this.yaw + Math.PI : this.yaw;
      g.cam.yaw += angleDelta(g.cam.yaw, behind) * (1 - Math.exp(-2.6 * dt));
      g.cam.pitch = damp(g.cam.pitch, -0.16, 2, dt);
    }
    if (i.interactPressed && Math.abs(this.speed) < 6) this.eject();
    return true;
  }

  takeHit(amount: number, by: Combatant | null, point: THREE.Vector3) {
    if (this.destroyed) return;
    this.hp -= amount;
    // the body is no perfect shield: some of every hit reaches the driver
    if (this.driver && by && by !== this.driver) this.g.combat.damage(this.driver, amount * 0.32, by, { cause: 'weapon', weapon: 'through the Toyota', pos: point });
    if (this.hp <= 0) this.destroy(by);
  }

  private destroy(by: Combatant | null) {
    const g = this.g;
    this.destroyed = true;
    this.clearCorpse();
    const d = this.driver;
    if (d) { this.eject(false); g.combat.damage(d, 45, by, { cause: 'explosion', weapon: 'Toyota blast' }); }
    g.combat.explode(this.pos.clone().setY(this.pos.y + 0.6), 5.5, 70, by, 'Toyota blast');
    g.events.emit('vehicle', { type: 'destroyed', pos: this.pos.clone() });
    this.root.visible = false;
    this.car.collider.setEnabled(false);
    audio.setEngine(null);
  }

  // ---------------------------------------------------------------- simulation

  private fixed(dt: number) {
    if (this.destroyed) return;
    const g = this.g;
    const car = this.car;
    this.prevPos.copy(this.pos);
    this.prevQuat.copy(this.quat);
    const occupied = !!this.driver && this.driver.alive;
    if (this.driver && !this.driver.alive) this.releaseDead();
    if (this.corpse) {
      this.corpseT -= dt;
      this.corpse.motor.pos.copy(this.pos);
      if (this.corpseT <= 0 || this.corpse.alive) this.clearCorpse();
    }
    // nobody at the wheel: the car brakes to a stop (hard, if its driver has just been killed)
    car.drive(occupied ? this.throttle : 0, occupied ? this.steerIn : 0, occupied ? this.handbrake : !!this.corpse || Math.abs(car.speed) < 0.5, dt);
    this.readWheels();
    const t = this.body.translation(), r = this.body.rotation();
    this.pos.set(t.x, t.y, t.z);
    this.quat.set(r.x, r.y, r.z, r.w);
    this.speed = car.speed;
    _f.set(0, 0, -1).applyQuaternion(this.quat);
    this.yaw = dirToYaw(_f.x, _f.z);
    _u.set(0, 1, 0).applyQuaternion(this.quat);

    // self-right after a roll, and never leave the world
    if (_u.y < 0.35 && Math.abs(this.speed) < 2) {
      this.flipT += dt;
      if (this.flipT > 1.6) { car.place(this.pos.x, this.pos.y + 0.9, this.pos.z, this.yaw); this.flipT = 0; }
    } else this.flipT = 0;
    if (this.pos.y < WORLD.waterLevel - 0.9) {
      // sunk: engine dies, driver swims
      if (this.driver) this.eject();
      this.hp = 0;
      this.destroyed = true;
      g.events.emit('vehicle', { type: 'destroyed', pos: this.pos.clone() });
      g.fx.puff(this.pos, 0x9fd8c8, 30, 5, 0.25);
      this.root.visible = false;
      this.car.collider.setEnabled(false);
      audio.setEngine(null);
      return;
    }

    // driver rides along
    if (this.driver) {
      const d = this.driver;
      d.motor.pos.copy(this.pos);
      d.motor.vel.set(0, 0, 0);
      d.aimYaw = this.yaw;
      d.aimPitch = 0;
    }

    // run people over
    const lv = this.body.linvel();
    const v = Math.hypot(lv.x, lv.z);
    if (v > 3.5) {
      _m.compose(this.pos, this.quat, _v.set(1, 1, 1));
      _inv.copy(_m).invert();
      for (const c of g.combatants) {
        if (!c.alive || c === this.driver || c.dropping) continue;
        if (c.pos.distanceToSquared(this.pos) > 16) continue;
        const cd = this.hitCd.get(c.id) ?? 0;
        if (g.time < cd) continue;
        _p.copy(c.pos).applyMatrix4(_inv);
        if (Math.abs(_p.x) < car.half.x + 0.3 && Math.abs(_p.z) < car.half.z + 0.3 && _p.y > -1.6 && _p.y < 1.4) {
          this.hitCd.set(c.id, g.time + 0.7);
          const dmg = clamp((v - 2) * 11, 12, 160);
          g.combat.damage(c, dmg, this.driver, { cause: 'vehicle', weapon: 'Toyota', pos: c.motor.center().clone(), dir: _v.set(lv.x, 0, lv.z).normalize() });
          g.events.emit('vehicle', { type: 'crash', strength: clamp(v / 22, 0.2, 0.7), pos: c.pos.clone() });
          // shed a little speed
          this.body.setLinvel({ x: lv.x * 0.9, y: lv.y, z: lv.z * 0.9 }, true);
        }
      }
    }
  }

  /** Crash handling from Rapier's contact-force events (called by the game while draining the event queue). */
  onImpact(force: number, other: RAPIER.Collider) {
    const g = this.g;
    if (this.crashCd > g.time) return;
    const strength = clamp(force / (CAR.mass * 260), 0, 1);
    if (strength < 0.08) return;
    this.crashCd = g.time + 0.25;
    g.events.emit('vehicle', { type: 'crash', strength, pos: this.pos.clone() });
    this.takeHit(strength * strength * 90, null, this.pos);
    const solid = g.physics.info.get(other.handle)?.solid;
    if (solid?.destructible && !solid.destroyed && strength > 0.1) g.damageProp(solid, 999, this.pos);
    _f.set(0, 0.5, -1).applyQuaternion(this.quat).multiplyScalar(2.2).add(this.pos);
    g.fx.impact(_f, _u.set(0, 1, 0), 0xffc45e, 0.8 + strength * 2);
  }

  /** Interpolated visuals, driver pose, lights and engine sound. Call once per rendered frame. */
  sync(alpha: number, dt: number) {
    if (this.destroyed) return;
    const g = this.g;
    this.root.position.lerpVectors(this.prevPos, this.pos, alpha);
    this.root.quaternion.slerpQuaternions(this.prevQuat, this.quat, alpha);
    // level of detail: the 117k-triangle model only when the car is close
    const lod = this.assets.lod;
    if (lod) {
      const far = this.root.position.distanceToSquared(g.engine.camera.position) > (this.farLod ? 34 * 34 : 40 * 40);
      if (far !== this.farLod) {
        this.farLod = far;
        this.assets.body.visible = !far;
        lod.body.visible = far;
        this.assets.wheels.forEach((w, i) => { w.visible = !far; lod.wheels[i].visible = far; });
      }
    }
    // the hull's origin is the model's ground point; the body origin is the same point
    // Each wheel model follows its own physics wheel: it rolls by that wheel's rotation (inner and outer wheels turn
    // at different rates in a corner), turns by that wheel's steering angle and rides up and down on its suspension.
    for (let i = 0; i < 4; i++) {
      const holder = this.wheelMeshes[i];
      const base = this.assets.wheelCenters[i];
      const o = i * 3;
      const roll = lerp(this.wheelPrev[o], this.wheelNow[o], alpha);
      const steer = lerp(this.wheelPrev[o + 1], this.wheelNow[o + 1], alpha);
      const len = lerp(this.wheelPrev[o + 2], this.wheelNow[o + 2], alpha);
      holder.position.set(base.x, base.y + CAR.suspRest - len, base.z);
      holder.rotation.set(0, 0, 0);
      holder.rotateY(steer);
      holder.rotateX(roll);
    }
    const d = this.driver;
    const occupied = !!d;
    this.headlights.intensity = damp(this.headlights.intensity, occupied ? 420 : 0, 6, dt);
    this.lampMat.opacity = damp(this.lampMat.opacity, occupied ? 1 : 0, 6, dt);
    if (this.tailMat) this.tailMat.emissiveIntensity = occupied ? (this.throttle < -0.05 && this.speed > 0.5 ? 5 : 1.4) : 0.5;

    const seated = d ?? this.corpse;
    if (seated) seated.renderPos.copy(this.seatWorld(_v)); // hips on the left seat, body following the car's tilt

    // tyre smoke + skid sound
    const lv = this.body.linvel();
    _r.set(1, 0, 0).applyQuaternion(this.quat);
    const lateral = Math.abs(lv.x * _r.x + lv.z * _r.z);
    const skidding = this.car.wheelsOnGround() >= 2 && (lateral > 4.2 || (this.handbrake && Math.abs(this.speed) > 6));
    if (skidding) {
      this.skidT -= dt;
      for (const i of [2, 3]) {
        _p.copy(this.assets.wheelCenters[i]).setY(0.05).applyQuaternion(this.root.quaternion).add(this.root.position);
        g.fx.mote(_p, 0x9aa8a0, 0.5, 0.7, 0.3);
      }
      if (this.skidT <= 0) { this.skidT = 0.45; if (d?.isPlayer) audio.play('car_skid', { intensity: clamp(lateral / 10, 0.3, 1), volume: 0.7 }); }
    }

    // engine note: a simple four-speed box mapped from road speed
    if (d?.isPlayer) {
      const sp = Math.abs(this.speed);
      const top = [0, 7, 13, 19.5, 27];
      if (sp > top[this.gear] * 0.93 && this.gear < 4) this.gear++;
      else if (this.gear > 1 && sp < top[this.gear - 1] * 0.62) this.gear--;
      const band = clamp((sp - top[this.gear - 1] * 0.55) / (top[this.gear] - top[this.gear - 1] * 0.55), 0, 1);
      const target = clamp(0.12 + band * 0.78 + Math.abs(this.throttle) * 0.1, 0.08, 1);
      this.rpm = damp(this.rpm, target, 7, dt);
      audio.setEngine({ on: true, rpm: this.rpm, throttle: Math.abs(this.throttle), speed: sp });
    }
  }

  /** After the driver's rig has been posed: lean it with the car and hide it in first person. */
  afterVisual() {
    const d = this.driver ?? this.corpse;
    if (!d || this.destroyed) return;
    _q.copy(this.root.quaternion).multiply(_q2.setFromAxisAngle(Y_AXIS, Math.PI));
    d.rig.root.quaternion.copy(_q);
    d.rig.root.position.copy(d.renderPos);
    d.rig.weaponMount.visible = false;
    void X_AXIS;
  }
}

const _q2 = new THREE.Quaternion();
let _lampTex: THREE.Texture | null = null;
function lampTexture(): THREE.Texture {
  if (_lampTex) return _lampTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.2, 'rgba(255,255,255,0.75)');
  gr.addColorStop(0.5, 'rgba(255,255,255,0.18)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  _lampTex = new THREE.CanvasTexture(c);
  _lampTex.colorSpace = THREE.SRGBColorSpace;
  return _lampTex;
}
// probe from car-roof height so a canopy above the parking spot is not mistaken for the ground
const g0 = (g: Game, x: number, z: number) => g.physics.groundY(x, z, 2.4, FILTER.worldOnly);
