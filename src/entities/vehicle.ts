import * as THREE from 'three';
import { RAPIER, Physics, FILTER, GROUP, groups } from '../physics/physics';
import type { Game } from '../game/game';
import type { Combatant } from './combatant';
import type { Intents } from '../core/input';
import { clamp, damp, lerp, dirToYaw, angleDelta } from '../core/math';
import { audio } from '../audio/audio';
import { WORLD } from '../config/tuning';
import { loadCarAssets, SEAT_RECLINE, type CarAssets } from './carModel';
import type { CarLightState } from './carMaterials';
import { solveTwoBone } from './ik';

export { loadCarAssets, type CarAssets };

/** What the car is called in prompts, the kill feed and the lab. */
export const CAR_NAME = 'Octavia RS';

/**
 * 2014 Skoda Octavia RS (2.0 turbo, front-wheel drive, about 1.4 t, lowered). Wheelbase, track and wheel radius
 * come from the model; these are the numbers the model cannot give.
 */
const CAR = {
  mass: 1390,
  engine: 7400, // N at the front wheels off boost, low speed
  boostGain: 0.4, // extra share of that once the turbo has spooled
  boostUp: 2.4, // 1/s: how fast boost builds with the throttle down (the lag)
  boostDown: 7,
  maxSpeed: 26, // m/s forward (94 km/h): the island is 250 m across
  maxReverse: 8,
  brake: 125,
  handbrake: 75,
  steerMax: 0.6,
  steerMin: 0.14,
  // lowered and firm: short springs, little travel
  suspRest: 0.22,
  suspStiff: 62,
  suspComp: 4.4,
  suspRelax: 5.8,
  suspTravel: 0.13,
  grip: 2.35,
  gripRear: 2.1,
  // The collider's floor. The model sits lower than this (splitter 13 cm off the road); the hull is kept this high so
  // kerbs and plinths do not catch it, exactly as the wheels of a real lowered car would lift it over them.
  clearance: 0.19,
  /** Centre of mass: low, and ahead of the middle (engine and gearbox over the front axle). */
  com: { x: 0, y: 0.36, z: -0.16 },
  camberFront: 0.04, // rad, tops of the wheels leaning in, as on the photo
  camberRear: 0.03,
  steeringRatio: 8.5, // steering wheel turns per road wheel turn
  hp: 440,
} as const;

/**
 * The seated ("drive") clip puts the hip joints 0.617 m above the character's root and 0.279 m behind it (measured
 * on the rig in /lab). The root is placed so that the hips land on the model's seat.
 */
const DRIVE_CLIP_HIP = { up: 0.617, back: 0.279 };

const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _f = new THREE.Vector3(), _r = new THREE.Vector3(), _u = new THREE.Vector3();
const _m = new THREE.Matrix4(), _inv = new THREE.Matrix4();
const X_AXIS = new THREE.Vector3(1, 0, 0), Y_AXIS = new THREE.Vector3(0, 1, 0);

/**
 * Bare physics car: chassis body, two convex hulls generated from the model (the body up to the window line and the
 * cabin on top of it, so a shot over the hood passes in front of the windscreen instead of stopping on thin air),
 * Rapier ray-cast vehicle controller.
 */
export class CarBody {
  body: RAPIER.RigidBody;
  /** The lower hull (it carries the mass). */
  collider: RAPIER.Collider;
  colliders: RAPIER.Collider[] = [];
  ctrl: RAPIER.DynamicRayCastVehicleController;
  steer = 0;
  /** Signed speed along the car's forward axis (m/s). */
  speed = 0;
  /** Turbo boost, 0..1. Builds while the throttle is held, which is the lag you feel. */
  boost = 0;
  /** The driver is slowing the car (foot brake or handbrake), for the brake lamps. */
  braking = false;
  half: THREE.Vector3;
  /** Suspension length of each wheel with the car standing still: at this length the model sits as it was built. */
  readonly restLength: number[] = [];

  constructor(private physics: Physics, assets: CarAssets, memberBit: number, filterMask: number, private wheelFilter: number, entity?: any) {
    const w = physics.world;
    this.half = assets.size.clone().multiplyScalar(0.5);
    this.body = w.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 40, 0).setLinearDamping(0.02).setAngularDamping(0.9).setCcdEnabled(true).setCanSleep(false),
    );
    const hx = this.half.x, hz = this.half.z, hy = this.half.y;
    assets.hulls.forEach((pts, k) => {
      const p = new Float32Array(pts);
      // keep the floor of the hull clear of kerbs (the wheels carry the car over them)
      for (let i = 1; i < p.length; i += 3) p[i] = Math.max(p[i], CAR.clearance);
      const desc = RAPIER.ColliderDesc.convexHull(p)!;
      if (k === 0) {
        // Low centre of mass keeps it planted in corners.
        desc.setMassProperties(CAR.mass, CAR.com, {
          x: (CAR.mass / 3) * (hy * hy + hz * hz) * 0.7, y: (CAR.mass / 3) * (hx * hx + hz * hz) * 0.7, z: (CAR.mass / 3) * (hx * hx + hy * hy),
        }, { x: 0, y: 0, z: 0, w: 1 });
      } else desc.setMass(0);
      desc.setFriction(0.35).setRestitution(0.1).setCollisionGroups(groups(memberBit, filterMask)).setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(CAR.mass * 22);
      const col = w.createCollider(desc, this.body);
      physics.info.set(col.handle, { surface: 'metal', entity });
      this.colliders.push(col);
    });
    this.collider = this.colliders[0];
    const c = (this.ctrl = w.createVehicleController(this.body));
    c.indexUpAxis = 1;
    c.setIndexForwardAxis = 2;
    // Static load on each axle, from where the centre of mass sits between them. The controller's spring force is
    // stiffness x compression x chassis mass, so a wheel carrying the share `s` of the weight settles g*s/stiffness
    // short of its free length. The hard point is put that far up, so the car at rest stands exactly as modelled.
    const g = Math.abs(w.gravity.y);
    const zf = assets.wheelCenters[0].z, zr = assets.wheelCenters[2].z;
    const frontShare = clamp((zr - CAR.com.z) / (zr - zf), 0.2, 0.8);
    assets.wheelCenters.forEach((wc, i) => {
      const share = (i < 2 ? frontShare : 1 - frontShare) / 2;
      const rest = CAR.suspRest - (g * share) / CAR.suspStiff;
      this.restLength.push(rest);
      // the ray goes straight down in chassis space from the hard point above the hub
      c.addWheel({ x: wc.x, y: wc.y + rest, z: wc.z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, CAR.suspRest, assets.wheelRadius);
      c.setWheelSuspensionStiffness(i, CAR.suspStiff);
      c.setWheelSuspensionCompression(i, CAR.suspComp);
      c.setWheelSuspensionRelaxation(i, CAR.suspRelax);
      c.setWheelMaxSuspensionTravel(i, CAR.suspTravel);
      c.setWheelMaxSuspensionForce(i, 60000);
      c.setWheelFrictionSlip(i, i < 2 ? CAR.grip : CAR.gripRear);
      c.setWheelSideFrictionStiffness(i, 1);
    });
  }

  owns(handle: number): boolean {
    return this.colliders.some((c) => c.handle === handle);
  }

  setEnabled(on: boolean) {
    for (const c of this.colliders) c.setEnabled(on);
  }

  place(x: number, y: number, z: number, yaw: number) {
    _q.setFromAxisAngle(Y_AXIS, yaw);
    this.body.setTranslation({ x, y, z }, true);
    this.body.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.steer = 0;
    this.speed = 0;
    this.boost = 0;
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
    const accelerating = (throttle > 0.02 && sp >= -1.2) || (throttle < -0.02 && sp <= 1.2);
    // turbo: boost follows the throttle with a lag and drops as soon as it is lifted
    this.boost = damp(this.boost, accelerating ? Math.abs(throttle) : 0, accelerating ? CAR.boostUp : CAR.boostDown, dt);
    const push = CAR.engine * (1 + CAR.boostGain * this.boost);
    if (throttle > 0.02) {
      if (sp < -1.2) brake = CAR.brake * throttle;
      else force = push * throttle * clamp(1.15 - sp / CAR.maxSpeed, 0, 1);
    } else if (throttle < -0.02) {
      if (sp > 1.2) brake = CAR.brake * -throttle;
      else force = CAR.engine * 0.62 * throttle * clamp(1.1 - -sp / CAR.maxReverse, 0, 1);
    }
    this.braking = brake > 0 || (handbrake && abs > 0.5);
    if (brake === 0 && force === 0) brake = 3.2; // engine braking
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      c.setWheelSteering(i, front ? this.steer : 0);
      // front-wheel drive. Forward is -Z, so forward thrust is a negative force.
      c.setWheelEngineForce(i, front ? -force * 0.5 : 0);
      c.setWheelBrake(i, front ? brake * 0.62 : brake * 0.38 + (handbrake ? CAR.handbrake : 0));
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
    for (const c of this.colliders) this.physics.info.delete(c.handle);
    this.physics.world.removeVehicleController(this.ctrl);
    this.physics.world.removeRigidBody(this.body);
  }
}

/** Camera distances at which the car changes level of detail (in, out: a little apart so it does not flicker). */
const LOD_RANGE = [[20, 24], [58, 66]];

/** The drivable Octavia: physics car + visuals + lights + enter/exit + damage + audio. */
export class Vehicle {
  car: CarBody;
  root = new THREE.Group();
  /** One holder per wheel (front-left, front-right, rear-left, rear-right), in the same order as the physics wheels: steers, cambers and rides the suspension. */
  readonly wheelMeshes: THREE.Group[] = [];
  /** Inside each holder: the part that rolls (tyre, rim, disc). The brake caliper hangs on the holder and does not. */
  readonly wheelSpin: THREE.Group[] = [];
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
  private shiftT = 0;
  private skidT = 0;
  private smokeT = 0;
  private hitCd = new Map<number, number>();
  readonly headlights: THREE.SpotLight;
  private lampMat: THREE.SpriteMaterial;
  private spawn = { x: 0, y: 0.6, z: 0, yaw: 0 };
  private lookIdle = 0;
  private camYawRef = 0;
  private crashCd = 0;
  /** Level of detail on screen: 0 close-up, 1 middle, 2 far. */
  lod = 0;
  /** Lab / tests: force the lamps into a state instead of following the car. */
  lightOverride: Partial<CarLightState> | null = null;
  /** Lab: the camera is at the driver's eyes although the player is not the driver. */
  cabinView = false;
  /** Lab / tests: hold this level of detail (null = by distance). */
  lodOverride: number | null = null;
  /** Lab: turn the wheel models at this rate (rad/s) on top of what the physics wheels do, to show them spinning with the car standing on the turntable. */
  demoSpin = 0;
  private demoRoll = 0;
  private steerBase = new THREE.Quaternion();
  private steerWheelAngle = 0;
  /**
   * A driver who was killed at the wheel. They are no longer the driver as far as the game is concerned, but the
   * body stays in the seat while it dissolves instead of being teleported out to stand beside the car.
   */
  private corpse: Combatant | null = null;
  private corpseT = 0;
  /** Where the seated character's root goes, in car space (so that the hips land on the driver's seat). */
  readonly seat = new THREE.Vector3();
  /** The driver's eyes in car space (first-person camera). */
  readonly eye = new THREE.Vector3();
  /** The driver's eyes in the world, on the car as it is drawn this frame. */
  eyeWorld(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.eye).applyQuaternion(this.root.quaternion).add(this.root.position);
  }
  body: RAPIER.RigidBody;

  constructor(private g: Game, readonly assets: CarAssets) {
    this.car = new CarBody(g.physics, assets, GROUP.VEHICLE, 0xffff & ~(GROUP.PLAYER | GROUP.BOT | GROUP.TESTER), FILTER.vehicleWheels, this);
    this.body = this.car.body;
    this.root.name = 'fx:car';
    assets.levels.forEach((lv, k) => { lv.body.visible = k === 0; this.root.add(lv.body); });
    assets.wheelCenters.forEach((centre, i) => {
      const holder = new THREE.Group();
      holder.position.copy(centre);
      const spin = new THREE.Group();
      holder.add(spin);
      assets.levels.forEach((lv, k) => {
        const w = lv.wheels[i];
        w.spin.visible = k === 0;
        spin.add(w.spin);
        if (w.brake) { w.brake.visible = k === 0; holder.add(w.brake); }
      });
      this.root.add(holder);
      this.wheelMeshes.push(holder);
      this.wheelSpin.push(spin);
    });
    if (assets.steeringWheel) this.steerBase.copy(assets.steeringWheel.quaternion);
    const P = assets.points;
    this.seat.set(P.hip.x, P.hip.y - DRIVE_CLIP_HIP.up, P.hip.z - DRIVE_CLIP_HIP.back);
    this.eye.copy(P.eye);
    // headlamp glare (soft additive sprites over the projector lenses) + one real spotlight, lit with the lamps
    this.lampMat = new THREE.SpriteMaterial({ map: lampTexture(), color: 0xfff1d8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    for (const h of P.headlamps) {
      const lamp = new THREE.Sprite(this.lampMat);
      lamp.position.copy(h).add(_v.set(0, 0, -0.14));
      lamp.scale.setScalar(0.38);
      lamp.name = 'fx:car-headlamp';
      this.root.add(lamp);
    }
    // just ahead of the nose, so that no part of the car itself stands in the beam
    const hz = -this.car.half.z - 0.06;
    const sl = (this.headlights = new THREE.SpotLight(0xffeccc, 0, 48, 0.52, 0.55, 1.3));
    sl.position.set(0, P.headlamps[0].y, hz);
    sl.target.position.set(0, -0.25, hz - 12);
    this.root.add(sl, sl.target);
    g.engine.scene.add(this.root);
    g.onFixed.push((dt) => this.fixed(dt));
  }

  setSpawn(x: number, z: number, yaw: number) {
    // set down from just above the ground: the suspension is short, a long drop would slam it onto its stops
    this.spawn = { x, y: g0(this.g, x, z) + 0.2, z, yaw };
    this.reset();
  }

  reset() {
    if (this.driver) this.eject(false);
    this.clearCorpse();
    this.car.place(this.spawn.x, this.spawn.y, this.spawn.z, this.spawn.yaw);
    this.hp = this.maxHp;
    this.destroyed = false;
    this.root.visible = true;
    this.car.setEnabled(true);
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
    // within reach of a door handle: measured from the car's side, not from its middle
    _m.compose(this.pos, this.quat, _v.set(1, 1, 1));
    _p.copy(c.pos).applyMatrix4(_inv.copy(_m).invert());
    const dx = Math.max(0, Math.abs(_p.x) - this.car.half.x), dz = Math.max(0, Math.abs(_p.z) - this.car.half.z);
    return Math.hypot(dx, dz) < 2.0 && Math.abs(c.pos.y - this.pos.y) < 2.2;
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
      this.g.cam.distScale = 1.95;
      this.g.cam.excludeBody = this.body;
      this.g.cam.yaw = this.yaw;
      this.camYawRef = this.yaw;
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
    // beside the driver's door first, then the other side, further along either side, then the ends (the car is 1.77 m wide, 4.69 m long)
    const tries: [number, number][] = [[-1.7, 0.35], [1.7, 0.35], [-1.7, -1.1], [1.7, -1.1], [-1.7, 1.8], [1.7, 1.8], [0, 3.35], [0, -3.3]];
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
    return out.copy(this.seat).applyQuaternion(this.root.quaternion).add(this.root.position);
  }

  private readWheels(snap = false) {
    const c = this.car.ctrl;
    this.wheelPrev.set(this.wheelNow);
    for (let i = 0; i < 4; i++) {
      this.wheelNow[i * 3] = c.wheelRotation(i) ?? 0;
      this.wheelNow[i * 3 + 1] = c.wheelSteering(i) ?? 0;
      this.wheelNow[i * 3 + 2] = c.wheelSuspensionLength(i) ?? this.car.restLength[i];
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
    // In the driver's seat the view turns with the car (the mouse looks round the cabin from there); it used to stay
    // fixed in the world, so in a corner the car turned away under the camera.
    const turned = angleDelta(this.camYawRef, this.yaw);
    this.camYawRef = this.yaw;
    if (g.cam.firstPerson) g.cam.yaw += turned;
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
    if (this.driver && by && by !== this.driver) this.g.combat.damage(this.driver, amount * 0.32, by, { cause: 'weapon', weapon: `through the ${CAR_NAME}`, pos: point });
    if (this.hp <= 0) this.destroy(by);
  }

  private destroy(by: Combatant | null) {
    const g = this.g;
    this.destroyed = true;
    this.clearCorpse();
    const d = this.driver;
    if (d) { this.eject(false); g.combat.damage(d, 45, by, { cause: 'explosion', weapon: `${CAR_NAME} blast` }); }
    g.combat.explode(this.pos.clone().setY(this.pos.y + 0.6), 5.5, 70, by, `${CAR_NAME} blast`);
    g.events.emit('vehicle', { type: 'destroyed', pos: this.pos.clone() });
    this.root.visible = false;
    this.car.setEnabled(false);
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
      this.car.setEnabled(false);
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
          g.combat.damage(c, dmg, this.driver, { cause: 'vehicle', weapon: CAR_NAME, pos: c.motor.center().clone(), dir: _v.set(lv.x, 0, lv.z).normalize() });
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

  /** Show one level of detail (0 close-up, 1 middle, 2 far). */
  private showLod(k: number) {
    if (k === this.lod) return;
    this.lod = k;
    this.assets.levels.forEach((lv, j) => {
      lv.body.visible = j === k;
      for (const w of lv.wheels) { w.spin.visible = j === k; if (w.brake) w.brake.visible = j === k; }
    });
  }

  /** What the lamps should be doing right now. */
  lightState(): CarLightState {
    const occupied = !!this.driver;
    const s: CarLightState = {
      mode: this.destroyed ? 'off' : occupied ? 'on' : 'parked',
      brake: occupied && this.car.braking,
      // reversing, or stopped with reverse selected
      reverse: occupied && (this.speed < -0.3 || (this.throttle < -0.05 && this.speed < 1.2)),
    };
    return this.lightOverride ? { ...s, ...this.lightOverride } : s;
  }

  /** Pick the level of detail for where the camera is: 90k triangles close up, 21k in the middle, 3.7k far away. */
  private updateLod() {
    const dist = this.root.position.distanceTo(this.g.engine.camera.position);
    let k = this.lod;
    if (this.lodOverride !== null) k = this.lodOverride;
    else {
      if (k === 0 && dist > LOD_RANGE[0][1]) k = 1;
      if (k === 1 && dist > LOD_RANGE[1][1]) k = 2;
      if (k === 2 && dist < LOD_RANGE[1][0]) k = 1;
      if (k === 1 && dist < LOD_RANGE[0][0]) k = 0;
    }
    this.showLod(k);
  }

  /**
   * Put wheel `i` where its physics wheel is: rolled, steered, and riding on its suspension. At the standing
   * suspension length the hub is exactly where the model has it (the car's lowered stance).
   */
  private poseWheel(i: number, roll: number, steer: number, len: number) {
    const holder = this.wheelMeshes[i];
    const base = this.assets.wheelCenters[i];
    holder.position.set(base.x, base.y + this.car.restLength[i] - len, base.z);
    holder.rotation.set(0, 0, 0);
    holder.rotateY(steer);
    // negative camber: the top of each wheel leans in towards the car
    holder.rotateZ((base.x < 0 ? -1 : 1) * (i < 2 ? CAR.camberFront : CAR.camberRear));
    this.wheelSpin[i].rotation.x = roll + this.demoRoll;
  }

  /** The steering wheel turns with the road wheels (seen from the seat it turns the way you steer). */
  private poseSteeringWheel(steer: number) {
    const sw = this.assets.steeringWheel;
    if (!sw) return;
    this.steerWheelAngle = steer * CAR.steeringRatio;
    // the pivot's local +Y is the steering column, pointing back at the driver: clockwise for the driver is negative
    sw.quaternion.copy(this.steerBase).multiply(_q2.setFromAxisAngle(Y_AXIS, this.steerWheelAngle));
  }

  private updateLamps(state: CarLightState, inside: boolean, dt: number) {
    const g = this.g, look = this.assets.look;
    look.setEnvironment(g.engine.scene.environment, g.engine.scene.environmentIntensity);
    look.state = state;
    look.update(dt);
    look.setInterior(inside, dt);
    this.headlights.intensity = 440 * look.beam;
    // the glare belongs to someone looking at the lamps, not to the driver looking over the hood
    this.lampMat.opacity = inside ? 0 : look.beam;
  }

  /** Numbers per frame the final-kill replay keeps to show the car as it was: 4 rolls, 2 steers, 4 suspension lengths, lamps. */
  static readonly RECORD = 11;

  /** Write the car's visible state (wheels, lamps) into a replay frame. */
  record(out: Float32Array, o: number) {
    for (let i = 0; i < 4; i++) { out[o + i] = this.wheelNow[i * 3]; out[o + 6 + i] = this.wheelNow[i * 3 + 2]; }
    out[o + 4] = this.wheelNow[1];
    out[o + 5] = this.wheelNow[4];
    const s = this.lightState();
    out[o + 10] = ['off', 'parked', 'day', 'on'].indexOf(s.mode) + (s.brake ? 4 : 0) + (s.reverse ? 8 : 0);
  }

  /** Show the car as recorded, between two replay frames: wheels turning and steering, suspension, lamps. */
  showRecorded(a: Float32Array, o0: number, o1: number, f: number, dt: number) {
    this.updateLod();
    const steerL = lerp(a[o0 + 4], a[o1 + 4], f), steerR = lerp(a[o0 + 5], a[o1 + 5], f);
    for (let i = 0; i < 4; i++) this.poseWheel(i, lerp(a[o0 + i], a[o1 + i], f), i === 0 ? steerL : i === 1 ? steerR : 0, lerp(a[o0 + 6 + i], a[o1 + 6 + i], f));
    this.poseSteeringWheel((steerL + steerR) / 2);
    const bits = Math.round(a[o0 + 10]);
    this.updateLamps({ mode: (['off', 'parked', 'day', 'on'] as const)[bits & 3], brake: (bits & 4) !== 0, reverse: (bits & 8) !== 0 }, false, dt);
  }

  /** Interpolated visuals, lights, steering wheel and engine sound. Call once per rendered frame. */
  sync(alpha: number, dt: number) {
    if (this.destroyed) return;
    const g = this.g;
    this.root.position.lerpVectors(this.prevPos, this.pos, alpha);
    this.root.quaternion.slerpQuaternions(this.prevQuat, this.quat, alpha);
    this.updateLod();
    // Each wheel model follows its own physics wheel: it rolls by that wheel's rotation (inner and outer wheels turn
    // at different rates in a corner), turns by that wheel's steering angle and rides up and down on its suspension.
    let steerAvg = 0;
    this.demoRoll += this.demoSpin * dt;
    for (let i = 0; i < 4; i++) {
      const o = i * 3;
      const steer = lerp(this.wheelPrev[o + 1], this.wheelNow[o + 1], alpha);
      this.poseWheel(i, lerp(this.wheelPrev[o], this.wheelNow[o], alpha), steer, lerp(this.wheelPrev[o + 2], this.wheelNow[o + 2], alpha));
      if (i < 2) steerAvg += steer / 2;
    }
    this.poseSteeringWheel(steerAvg);
    const d = this.driver;
    this.updateLamps(this.lightState(), this.cabinView || (!!d?.isPlayer && g.cam.fpBlend > 0.5), dt);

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
    // crash damage shows: below 45% the engine bay smokes, more and darker as it gets worse
    const health = this.hp / this.maxHp;
    if (health < 0.45) {
      this.smokeT -= dt;
      if (this.smokeT <= 0) {
        this.smokeT = lerp(0.05, 0.28, health / 0.45);
        _p.copy(this.assets.points.engine).applyQuaternion(this.root.quaternion).add(this.root.position);
        g.fx.mote(_p, health < 0.2 ? 0x2a2c2b : 0x8d9590, 0.7, 1.5, 0.5);
      }
    }

    // engine note: a six-speed box mapped from road speed; boost is what the turbo is doing
    if (d?.isPlayer) {
      const sp = Math.abs(this.speed);
      const top = [0, 4.6, 8.6, 13, 17.6, 22.2, 28];
      const prevGear = this.gear;
      if (sp > top[this.gear] * 0.94 && this.gear < 6) this.gear++;
      else if (this.gear > 1 && sp < top[this.gear - 1] * 0.6) this.gear--;
      if (this.gear !== prevGear) this.shiftT = this.gear > prevGear ? 0.16 : 0.1;
      this.shiftT = Math.max(0, this.shiftT - dt);
      const band = clamp((sp - top[this.gear - 1] * 0.5) / (top[this.gear] - top[this.gear - 1] * 0.5), 0, 1);
      const target = clamp(0.14 + band * 0.76 + Math.abs(this.throttle) * 0.1, 0.1, 1);
      this.rpm = damp(this.rpm, target, this.shiftT > 0 ? 16 : 7, dt);
      // the gearbox eases the throttle for an instant on a change (the note dips, the exhaust crackles); the diverter
      // valve is kept for a real lift of the foot, or it would hiss four times on the way to 60 km/h
      audio.setEngine({ on: true, rpm: this.rpm, throttle: Math.abs(this.throttle) * (this.shiftT > 0 ? 0.3 : 1), speed: sp, boost: this.car.boost, gear: this.gear });
    }
  }

  /** After the driver's rig has been posed: sit it in the car, hands on the wheel, and tilt it with the car. */
  afterVisual() {
    const d = this.driver ?? this.corpse;
    if (!d || this.destroyed) return;
    this.seatRig(d, this.corpse !== d);
  }

  /**
   * Sit a posed character in the driver's seat of the car as it is drawn right now (live or in the replay): leaning
   * back, hips on the seat, feet in the footwell and - unless `hands` is off - hands on the steering wheel.
   */
  seatRig(d: Combatant, hands = true) {
    // facing the way the car faces, leaning back in the seat
    _q.copy(this.root.quaternion).multiply(_q2.setFromAxisAngle(Y_AXIS, Math.PI)).multiply(_q2.setFromAxisAngle(X_AXIS, -SEAT_RECLINE));
    const rig = d.rig;
    rig.root.quaternion.copy(_q);
    rig.root.position.copy(this.seatWorld(_v));
    rig.weaponMount.visible = false;
    rig.root.updateMatrixWorld(true);
    // put the hip joints exactly on the seat, whatever the clip and the lean did to them
    _p.copy(this.assets.points.hip).applyQuaternion(this.root.quaternion).add(this.root.position);
    rig.root.position.add(_p.sub(_f.setFromMatrixPosition(rig.bones.Hips.matrixWorld)));
    rig.root.updateMatrixWorld(true);
    // feet in the footwell, knees up (the clip sits on a chair: its feet would hang through the floor)
    const b = rig.bones;
    this.assets.points.pedals.forEach((pedal, k) => {
      _p.copy(pedal).applyQuaternion(this.root.quaternion).add(this.root.position);
      _r.set(k === 0 ? -0.25 : 0.2, 1, -0.25).applyQuaternion(this.root.quaternion);
      solveTwoBone(k === 0 ? b.ThighL : b.ThighR, k === 0 ? b.ShinL : b.ShinR, k === 0 ? b.FootL : b.FootR, _p, _r, 1);
    });
    // hands at a quarter to three on the rim, following it through the first part of a turn (then they hold: the
    // wheel slides through, as when you let it self-centre)
    const sw = this.assets.steeringWheel;
    if (!sw || !hands) return;
    sw.updateWorldMatrix(true, false);
    const rim = this.assets.points.wheelRim;
    _f.setFromMatrixPosition(sw.matrixWorld); // hub of the wheel
    const hold = clamp(this.steerWheelAngle, -0.55, 0.55);
    _q2.setFromRotationMatrix(sw.matrixWorld);
    // the pivot's local X/Z lie in the plane of the rim; undo the part of the turn the hands do not follow
    const follow = hold - this.steerWheelAngle;
    for (const sgn of [-1, 1]) {
      const a = (sgn < 0 ? Math.PI : 0) + follow;
      _p.set(Math.cos(a) * rim.radius, 0.015, -Math.sin(a) * rim.radius).applyQuaternion(_q2).add(_f);
      // elbows out and down
      _r.set(sgn * 0.5, -1, 0).applyQuaternion(this.root.quaternion);
      // the car's left is the character's left: the rig faces the way the car does
      const left = sgn < 0;
      solveTwoBone(left ? b.ArmL : b.ArmR, left ? b.ForeArmL : b.ForeArmR, left ? b.HandL : b.HandR, _p, _r, 1);
    }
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
