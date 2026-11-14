import * as THREE from 'three';
import { RAPIER, Physics, FILTER, groups, GROUP, type Surface } from './physics';
import { MOVE, WORLD } from '../config/tuning';
import { approach } from '../core/math';

export interface MoveInput {
  /** Desired world-space move direction (x,z), magnitude 0..1. */
  x: number;
  z: number;
  sprint: boolean;
  crouch: boolean;
  /** True on the frame jump was pressed. */
  jump: boolean;
  /** Slow deliberate movement (aiming down sights). */
  walk: boolean;
}

export interface MotorEvents {
  jumped: boolean;
  vaulted: boolean;
  landed: number; // impact speed (m/s), 0 = no landing this step
  splashed: boolean;
}

const _dir = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const UNIT_Q = { x: 0, y: 0, z: 0, w: 1 };
const DOWN = { x: 0, y: -1, z: 0 };
const UP = { x: 0, y: 1, z: 0 };
/** Gap kept between the capsule and the ground. */
const SKIN = 0.03;
const GROUND_PUSH = 0.006;
const PROBE_R = 0.2;
const PROBE = new RAPIER.Ball(PROBE_R);

/**
 * Kinematic character motor built on Rapier's KinematicCharacterController.
 * `pos` is the feet position. Used by the player, bots and the collision-suite probes.
 */
export class Motor {
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  grounded = false;
  crouched = false;
  swimming = false;
  vaultT = 0;
  airTime = 0;
  surface: Surface = 'concrete';
  speedScale = 1;
  /** Disable all control (drop sequence / seated). */
  frozen = false;
  /** Scripted gravity scale (drop glide). */
  gravityScale = 1;
  maxFall: number = MOVE.terminal;
  height: number = MOVE.standHeight;

  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  private kcc: RAPIER.KinematicCharacterController;
  private coyote = 0;
  private jumpBuf = 0;
  private vaultDir = new THREE.Vector3();
  private moveFilter: number;
  private standShape: RAPIER.Capsule;
  private crouchShape: RAPIER.Capsule;
  private colTmp = new RAPIER.CharacterCollision();
  private surfaceRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  private surfaceTick = 0;
  private groundGrace = 0;
  private stepped = false;
  private standCore: RAPIER.Capsule;
  private crouchCore: RAPIER.Capsule;
  /** Times the safety net rejected a controller result (diagnostics). */
  rejected = 0;
  readonly ev: MotorEvents = { jumped: false, vaulted: false, landed: 0, splashed: false };

  constructor(private physics: Physics, groupBit: number, entity?: any) {
    const w = physics.world;
    const r = MOVE.radius;
    this.standShape = new RAPIER.Capsule(MOVE.standHeight / 2 - r, r);
    this.crouchShape = new RAPIER.Capsule(MOVE.crouchHeight / 2 - r, r);
    this.standCore = new RAPIER.Capsule(MOVE.standHeight / 2 - r, r - 0.06);
    this.crouchCore = new RAPIER.Capsule(MOVE.crouchHeight / 2 - r, r - 0.06);
    this.body = w.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 50, 0));
    const tester = groupBit === GROUP.TESTER;
    this.collider = w.createCollider(
      RAPIER.ColliderDesc.capsule(MOVE.standHeight / 2 - r, r)
        .setCollisionGroups(tester ? FILTER.tester : FILTER.character(groupBit))
        .setFriction(0),
      this.body,
    );
    physics.info.set(this.collider.handle, { surface: 'concrete', entity });
    this.moveFilter = tester ? groups(GROUP.TESTER, GROUP.WORLD | GROUP.WATER | GROUP.BOUNDARY) : FILTER.characterMove;
    const k = (this.kcc = w.createCharacterController(SKIN));
    k.setUp({ x: 0, y: 1, z: 0 });
    k.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
    k.setMinSlopeSlideAngle((58 * Math.PI) / 180);
    k.setApplyImpulsesToDynamicBodies(true);
    k.setCharacterMass(80);
  }

  dispose() {
    this.physics.info.delete(this.collider.handle);
    this.physics.world.removeCharacterController(this.kcc);
    this.physics.world.removeRigidBody(this.body);
  }

  setEnabled(on: boolean) {
    this.collider.setEnabled(on);
  }

  teleport(x: number, y: number, z: number) {
    this.pos.set(x, y, z);
    this.vel.set(0, 0, 0);
    this.vaultT = 0;
    this.airTime = 0;
    this.syncBody(true);
  }

  private syncBody(hard: boolean) {
    const cy = this.pos.y + this.height / 2;
    if (hard) {
      // Set both: a pending kinematic target from the previous step would otherwise override the teleport.
      this.body.setTranslation({ x: this.pos.x, y: cy, z: this.pos.z }, true);
      this.body.setNextKinematicTranslation({ x: this.pos.x, y: cy, z: this.pos.z });
      this.collider.setTranslation({ x: this.pos.x, y: cy, z: this.pos.z });
    } else this.body.setNextKinematicTranslation({ x: this.pos.x, y: cy, z: this.pos.z });
  }

  private setCrouch(want: boolean) {
    if (want === this.crouched) return;
    if (!want) {
      // Need head room to stand: test the standing capsule at the standing centre.
      let blocked = false;
      const c = { x: this.pos.x, y: this.pos.y + MOVE.standHeight / 2 + 0.03, z: this.pos.z };
      this.physics.world.intersectionsWithShape(c, UNIT_Q, this.standShape, () => {
        blocked = true;
        return false;
      }, undefined, this.moveFilter, this.collider);
      if (blocked) return;
    }
    this.crouched = want;
    this.height = want ? MOVE.crouchHeight : MOVE.standHeight;
    this.collider.setShape(want ? this.crouchShape : this.standShape);
    this.syncBody(true);
  }

  /** True if the capsule core (6 cm inside the real surface) would overlap level geometry at this feet position. */
  private overlapsAt(x: number, y: number, z: number): boolean {
    let hit = false;
    this.physics.world.intersectionsWithShape(
      { x, y: y + this.height / 2, z }, UNIT_Q, this.crouched ? this.crouchCore : this.standCore,
      () => { hit = true; return false; }, undefined, this.moveFilter, this.collider,
    );
    return hit;
  }

  /**
   * Can the capsule get over a low ledge in direction (dx, dz)? Sweeps it up, forward and back down.
   * Returns the new feet position, or null when there is no step to take (a wall, a ceiling, or nothing higher).
   */
  private tryStep(dx: number, dz: number, dist: number): { x: number; y: number; z: number } | null {
    const w = this.physics.world;
    const shape = this.crouched ? this.crouchShape : this.standShape;
    const p = this.pos;
    const cy = p.y + this.height / 2;
    const f = this.moveFilter;
    const up = w.castShape({ x: p.x, y: cy, z: p.z }, UNIT_Q, UP, shape, 0, MOVE.stepHeight + SKIN, true, undefined, f, this.collider);
    const rise = (up ? up.time_of_impact : MOVE.stepHeight + SKIN) - SKIN;
    if (rise < 0.06) return null;
    const reach = Math.max(dist, 0.16);
    const fwd = w.castShape({ x: p.x, y: cy + rise, z: p.z }, UNIT_Q, { x: dx, y: 0, z: dz }, shape, 0, reach + SKIN, true, undefined, f, this.collider);
    const adv = (fwd ? fwd.time_of_impact : reach + SKIN) - SKIN;
    if (adv < 0.05) return null;
    const nx = p.x + dx * adv, nz = p.z + dz * adv;
    const down = w.castShape({ x: nx, y: cy + rise, z: nz }, UNIT_Q, DOWN, shape, 0, rise + 0.02, true, undefined, f, this.collider);
    if (!down) return null; // nothing to stand on at that height
    if (Math.max(Math.abs(down.normal1.y), Math.abs(down.normal2.y)) < 0.35) return null; // that is a wall face
    const ny = p.y + rise - Math.max(0, down.time_of_impact - SKIN);
    if (ny < p.y + 0.015) return null;
    if (this.overlapsAt(nx, ny, nz)) return null;
    // Only real steps: whatever is just ahead must top out within step height. (Without this the rounded foot
    // of the capsule can creep up the rim of taller things such as a lamp base.)
    const top = p.y + MOVE.stepHeight;
    for (const a of [0.12, 0.27, 0.42]) {
      const d = this.physics.rayDist(nx + dx * a, top + 0.7, nz + dz * a, 0, -1, 0, 0.7, f);
      if (d < 0.69) return null;
    }
    return { x: nx, y: ny, z: nz };
  }

  /** Looks for low cover in front that can be vaulted. Returns the obstacle top height or 0. */
  private probeVault(dx: number, dz: number): number {
    const ph = this.physics;
    const p = this.pos;
    const f = FILTER.worldOnly;
    const low = ph.rayDist(p.x, p.y + 0.35, p.z, dx, 0, dz, MOVE.vaultReach, f);
    if (low >= MOVE.vaultReach) return 0;
    // Clear at head height through and past the obstacle?
    const high = ph.rayDist(p.x, p.y + MOVE.vaultMax + 0.2, p.z, dx, 0, dz, low + 1.5, f);
    if (high < low + 1.5) return 0;
    // Top surface of the obstacle just past its near face.
    const tx = p.x + dx * (low + 0.2), tz = p.z + dz * (low + 0.2);
    const down = ph.rayDist(tx, p.y + MOVE.vaultMax + 0.2, tz, 0, -1, 0, MOVE.vaultMax + 0.2, f);
    const top = MOVE.vaultMax + 0.2 - down;
    if (top < MOVE.vaultMin || top > MOVE.vaultMax) return 0;
    return top;
  }

  step(input: MoveInput, dt: number): MotorEvents {
    const ev = this.ev;
    ev.jumped = ev.vaulted = ev.splashed = false;
    ev.landed = 0;
    const p = this.pos, v = this.vel;

    let ix = input.x, iz = input.z;
    if (this.frozen) ix = iz = 0;
    const im = Math.hypot(ix, iz);
    if (im > 1) { ix /= im; iz /= im; }

    // --- water
    const depth = WORLD.waterLevel - p.y; // how far the feet are below the surface
    const wasSwimming = this.swimming;
    this.swimming = depth > 1.25 && !this.grounded ? true : depth > 1.45;
    if (this.swimming && !wasSwimming && v.y < -3) ev.splashed = true;

    // --- crouch
    this.setCrouch(input.crouch && !this.swimming && !this.frozen);

    // --- target speed
    let speed: number = MOVE.run;
    if (this.swimming) speed = MOVE.swim;
    else if (this.crouched) speed = MOVE.crouch;
    else if (input.walk) speed = MOVE.walk;
    else if (input.sprint) speed = MOVE.sprint;
    speed *= this.speedScale;

    // --- horizontal velocity
    if (this.vaultT > 0) {
      this.vaultT -= dt;
      v.x = this.vaultDir.x * MOVE.vaultSpeed;
      v.z = this.vaultDir.z * MOVE.vaultSpeed;
    } else {
      const tx = ix * speed, tz = iz * speed;
      const onGround = this.grounded || this.swimming;
      const accel = onGround ? (im > 0.01 ? MOVE.accelGround : MOVE.decelGround) : MOVE.accelAir;
      const dvx = tx - v.x, dvz = tz - v.z;
      const dvl = Math.hypot(dvx, dvz);
      const maxDv = accel * dt * (this.swimming ? 0.35 : 1);
      if (dvl <= maxDv || dvl < 1e-5) { v.x = tx; v.z = tz; }
      else { v.x += (dvx / dvl) * maxDv; v.z += (dvz / dvl) * maxDv; }
    }

    // --- vertical
    this.jumpBuf = input.jump && !this.frozen ? MOVE.jumpBuffer : Math.max(0, this.jumpBuf - dt);
    this.coyote = this.grounded ? MOVE.coyote : Math.max(0, this.coyote - dt);
    if (this.swimming) {
      // Buoyancy: float with the head above the surface.
      const targetY = WORLD.waterLevel - 1.38;
      v.y = approach(v.y, (targetY - p.y) * 4, 30 * dt);
      if (this.jumpBuf > 0) this.jumpBuf = 0;
    } else {
      // On the ground there is no downward push at all: the capsule hovers a skin's width above the surface and
      // is kept there by an explicit ground probe after the move. (Pressing it into the floor every step made the
      // controller report bogus blocking contacts, which showed up as constant move/stall stutter.)
      if (this.grounded && v.y <= 0) v.y = 0;
      else v.y = Math.max(v.y - MOVE.gravity * this.gravityScale * dt, -this.maxFall);
      if (this.jumpBuf > 0 && this.coyote > 0 && this.vaultT <= 0) {
        // Vault if there is low cover ahead in the direction of travel.
        let top = 0;
        if (im > 0.2) {
          top = this.probeVault(ix / (im || 1), iz / (im || 1));
        }
        if (top > 0) {
          this.setCrouch(false);
          v.y = Math.sqrt(2 * MOVE.gravity * (top + 0.28));
          this.vaultT = Math.max(MOVE.vaultTime, (2 * v.y) / MOVE.gravity * 0.62);
          this.vaultDir.set(ix / im, 0, iz / im);
          ev.vaulted = true;
        } else {
          this.setCrouch(false);
          v.y = MOVE.jumpSpeed;
          ev.jumped = true;
        }
        this.jumpBuf = 0;
        this.coyote = 0;
        this.grounded = false;
      }
    }

    // --- collide & slide through the physics world
    const wasGrounded = this.grounded;
    const preVy = v.y;
    const want = { x: v.x * dt, y: v.y * dt, z: v.z * dt };
    this.kcc.computeColliderMovement(this.collider, want, undefined, this.moveFilter);
    let m = this.kcc.computedMovement();
    // Safety net: the controller must never leave the capsule inside level geometry. If a result overlaps
    // anything, stay put for this step.
    if (this.overlapsAt(p.x + m.x, p.y + m.y, p.z + m.z) && !this.overlapsAt(p.x, p.y, p.z)) {
      this.rejected++;
      m = { x: 0, y: 0, z: 0 };
    }
    // Step up: when a low ledge (kerb, plinth, stair nosing) blocks a grounded move, lift over it. This is done
    // here with three sweeps of the capsule (up, forward, down) because the engine's own auto-step proved
    // unreliable: it stepped or stalled depending on the exact contact phase.
    this.stepped = false;
    const wantH0 = Math.hypot(want.x, want.z);
    if (wasGrounded && !this.swimming && this.vaultT <= 0 && wantH0 > 1e-5 && Math.hypot(m.x, m.z) < wantH0 * 0.94) {
      const st = this.tryStep(want.x / wantH0, want.z / wantH0, wantH0);
      if (st) { m = { x: st.x - p.x, y: st.y - p.y, z: st.z - p.z }; this.stepped = true; }
    }
    // Walls take away only the velocity that points into them; sliding along a wall keeps its speed.
    const wantH = Math.hypot(want.x, want.z);
    if (!this.stepped && wantH > 1e-6 && Math.hypot(m.x, m.z) < wantH * 0.92) {
      const n = this.kcc.numComputedCollisions();
      for (let i = 0; i < n; i++) {
        const c = this.kcc.computedCollision(i, this.colTmp);
        if (!c) continue;
        const nx = c.normal1.x, ny = c.normal1.y, nz = c.normal1.z;
        if (Math.abs(ny) > 0.6) continue; // floors and ceilings do not slow horizontal movement
        const hl = Math.hypot(nx, nz);
        if (hl < 1e-4) continue;
        const ux = nx / hl, uz = nz / hl;
        const into = v.x * ux + v.z * uz;
        if (into < 0) { v.x -= ux * into; v.z -= uz * into; }
      }
    }
    if (v.y > 0 && m.y < want.y * 0.5) v.y = 0; // bumped head
    p.x += m.x; p.y += m.y; p.z += m.z;

    // --- ground probe: a narrow ball swept down the capsule's axis decides "grounded" and keeps the feet on
    // the surface. It is narrower than the capsule on purpose, so brushing against a crate or a desk can never
    // be mistaken for standing on it.
    let groundedNow = false;
    if (!this.swimming && v.y <= 0.01) {
      const lift = 0.1;
      const reach = wasGrounded && this.vaultT <= 0 ? MOVE.snap : 0.04;
      const start = { x: p.x, y: p.y + PROBE_R + lift, z: p.z };
      const hit = this.physics.world.castShape(start, UNIT_Q, DOWN, PROBE, 0, lift + reach, true, undefined, this.moveFilter, this.collider);
      if (hit && Math.max(Math.abs(hit.normal1.y), Math.abs(hit.normal2.y)) > 0.6) {
        const newY = p.y + lift - hit.time_of_impact + SKIN;
        if (newY < p.y - 0.004) {
          // Follow the ground down, but never further than the full capsule can actually descend (its wider
          // body may be resting on a rim the narrow probe does not see).
          const cap = this.physics.world.castShape(
            { x: p.x, y: p.y + this.height / 2, z: p.z }, UNIT_Q, DOWN, this.crouched ? this.crouchShape : this.standShape,
            0, p.y - newY + SKIN, true, undefined, this.moveFilter, this.collider,
          );
          const room = cap ? Math.max(0, cap.time_of_impact - SKIN) : p.y - newY;
          p.y -= Math.min(p.y - newY, room);
        } else if (newY > p.y + 0.004) {
          // un-sink by at most a skin's width, and only into free space (the controller handles real steps)
          const up = Math.min(newY - p.y, SKIN);
          if (!this.overlapsAt(p.x, p.y + up, p.z)) p.y += up;
        }
        groundedNow = true;
      }
      // standing on a rim the narrow probe misses (kerb edge, stair nosing): trust the controller, with a short
      // grace so the state cannot flicker
      if (!groundedNow && this.kcc.computedGrounded()) groundedNow = true;
      if (groundedNow) this.groundGrace = 3;
      else if (wasGrounded && this.groundGrace > 0 && this.vaultT <= 0) { this.groundGrace--; groundedNow = this.groundGrace > 0 && hit !== null; }
    }
    this.grounded = groundedNow;
    if (this.grounded && v.y < 0) v.y = 0;

    if (this.grounded) {
      if (!wasGrounded && this.airTime > 0.12) ev.landed = Math.max(0.01, -preVy);
      this.airTime = 0;
      if (this.vaultT > 0 && this.vaultT < MOVE.vaultTime * 0.5) this.vaultT = 0;
      // Ground surface lookup for footsteps (cheap: one short ray).
      if ((this.surfaceTick++ & 7) === 0) {
        this.surfaceRay.origin.x = p.x; this.surfaceRay.origin.y = p.y + 0.3; this.surfaceRay.origin.z = p.z;
        const hit = this.physics.world.castRay(this.surfaceRay, 0.8, true, undefined, FILTER.worldOnly);
        if (hit) this.surface = this.physics.surfaceAt(hit.collider);
      }
    } else {
      this.airTime += dt;
      if (this.swimming) this.surface = 'water';
    }

    // Safety net: never fall out of the world.
    if (p.y < WORLD.seabed - 6) {
      p.y = 3;
      v.set(0, 0, 0);
    }
    this.syncBody(false);
    return ev;
  }

  /** Eye/centre helpers. */
  center(out = _a): THREE.Vector3 {
    return out.set(this.pos.x, this.pos.y + this.height * 0.5, this.pos.z);
  }
  eye(out = _b): THREE.Vector3 {
    return out.set(this.pos.x, this.pos.y + (this.crouched ? MOVE.eyeCrouch : MOVE.eyeStand), this.pos.z);
  }
  horizontalSpeed() {
    return Math.hypot(this.vel.x, this.vel.z);
  }
  forwardFromInput(out = _dir) {
    return out.set(this.vel.x, 0, this.vel.z).normalize();
  }
}
