import * as THREE from 'three';
import { Physics, RAPIER, FILTER } from '../physics/physics';
import { CAMERA, MOVE } from '../config/tuning';
import { clamp, damp, lerp, valueNoise2 } from '../core/math';

const _pivot = new THREE.Vector3(), _want = new THREE.Vector3(), _dir = new THREE.Vector3(), _side = new THREE.Vector3();
const _q = new THREE.Quaternion(), _e = new THREE.Euler();
const UNIT_Q = { x: 0, y: 0, z: 0, w: 1 };

export interface CameraTarget {
  /** Interpolated feet position. */
  pos: THREE.Vector3;
  crouched: boolean;
  speed: number;
  grounded: boolean;
  sprinting: boolean;
  swimming: boolean;
  collider: RAPIER.Collider | null;
  /** Eye height override (seated in a vehicle). */
  eye?: number;
  /** Third-person pivot height override. */
  pivot?: number;
}

/** Third-person shoulder camera and first-person camera sharing one yaw/pitch, with collision, recoil and shake. */
export class CameraRig {
  yaw = 0;
  pitch = -0.1;
  firstPerson = false;
  /** Scoped weapons force the first-person view while aiming. */
  forceFP = false;
  /** 0..1 smoothed first-person blend (drives boom length). */
  fpBlend = 0;
  aim = 0; // smoothed 0..1
  aimFov = 50;
  fovKick = 0;
  /** Recoil offsets (recover over time). */
  kickPitch = 0;
  kickYaw = 0;
  private kickVelP = 0;
  trauma = 0;
  private shakeT = 0;
  private dist: number = CAMERA.tpDistance;
  private height: number = CAMERA.tpHeight;
  private shoulder: number = CAMERA.tpShoulder;
  shoulderSide = 1;
  private ball = new RAPIER.Ball(0.2);
  private bobT = 0;
  private landDip = 0;
  /** External override (drop sequence, vehicle, replay). */
  override: null | ((cam: THREE.PerspectiveCamera, dt: number) => void) = null;
  /** Extra distance (vehicle camera). */
  distScale = 1;
  /** Body the camera boom ignores (the car being driven). */
  excludeBody: RAPIER.RigidBody | null = null;
  readonly forward = new THREE.Vector3(0, 0, -1);
  readonly position = new THREE.Vector3();

  constructor(public camera: THREE.PerspectiveCamera, private physics: Physics) {}

  look(dx: number, dy: number) {
    const zoom = lerp(1, clamp(this.aimFov / CAMERA.fovHip, 0.25, 1), this.aim);
    this.yaw -= dx * zoom;
    this.pitch = clamp(this.pitch - dy * zoom, CAMERA.pitchMin, CAMERA.pitchMax);
  }

  addRecoil(pitch: number, yaw: number) {
    this.kickVelP += pitch * 22;
    this.kickYaw += yaw;
  }

  shake(amount: number) {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  land(speed: number) {
    this.landDip = Math.min(0.28, speed * 0.018);
  }

  toggleView() {
    this.firstPerson = !this.firstPerson;
  }

  get aimYaw() {
    return this.yaw + this.kickYaw;
  }
  get aimPitch() {
    return clamp(this.pitch + this.kickPitch, -1.5, 1.5);
  }

  update(dt: number, t: CameraTarget, aiming: boolean) {
    const cam = this.camera;
    // recoil spring
    this.kickPitch += this.kickVelP * dt;
    this.kickVelP = damp(this.kickVelP, 0, 18, dt);
    this.kickPitch = damp(this.kickPitch, 0, 7.5, dt);
    this.kickYaw = damp(this.kickYaw, 0, 9, dt);
    this.aim = damp(this.aim, aiming ? 1 : 0, 15, dt);
    this.fpBlend = damp(this.fpBlend, this.firstPerson || this.forceFP ? 1 : 0, this.forceFP ? 22 : 13, dt);
    this.landDip = damp(this.landDip, 0, 9, dt);
    this.fovKick = damp(this.fovKick, 0, 10, dt);

    if (this.override) {
      this.override(cam, dt);
      this.position.copy(cam.position);
      cam.getWorldDirection(this.forward);
      return;
    }

    const yaw = this.aimYaw, pitch = this.aimPitch;
    _q.setFromEuler(_e.set(pitch, yaw, 0, 'YXZ'));
    this.forward.set(0, 0, -1).applyQuaternion(_q);

    const eye = t.eye ?? (t.crouched ? MOVE.eyeCrouch : MOVE.eyeStand);
    const targetH = t.pivot ?? (t.swimming ? 1.55 : t.crouched ? CAMERA.tpHeight - 0.5 : CAMERA.tpHeight);
    this.height = damp(this.height, targetH, 12, dt);

    // view bob (first person) driven by ground speed
    if (t.grounded && t.speed > 0.5) this.bobT += dt * (4.5 + t.speed * 1.25);
    const bobAmp = t.grounded ? Math.min(1, t.speed / 6) * (1 - this.aim * 0.7) : 0;
    const bobY = Math.sin(this.bobT * 2) * 0.028 * bobAmp;
    const bobX = Math.cos(this.bobT) * 0.02 * bobAmp;

    const tpDist = lerp(CAMERA.tpDistance, CAMERA.tpAimDistance, this.aim) * this.distScale;
    const wantDist = lerp(tpDist, 0, this.fpBlend);
    const wantShoulder = lerp(lerp(CAMERA.tpShoulder, CAMERA.tpAimShoulder, this.aim) * this.shoulderSide, 0, this.fpBlend);
    this.shoulder = damp(this.shoulder, wantShoulder, 14, dt);

    const fp = this.fpBlend;
    const pivotY = lerp(this.height, eye, fp) - this.landDip;
    _pivot.set(t.pos.x, t.pos.y + pivotY, t.pos.z);
    _side.set(1, 0, 0).applyQuaternion(_q);

    if (fp > 0.985) {
      // true first person: at the eye, nudged forward past the (hidden) head
      cam.position.copy(_pivot).addScaledVector(this.forward, 0.09).addScaledVector(_side, bobX);
      cam.position.y += bobY;
    } else {
      // shoulder offset, then boom back; both are swept against the level so the camera never clips walls
      const world = this.physics.world;
      let sh = this.shoulder;
      if (Math.abs(sh) > 0.01) {
        _dir.copy(_side).multiplyScalar(Math.sign(sh));
        const hit = world.castShape(_pivot, UNIT_Q, _dir, this.ball, 0, Math.abs(sh) + 0.1, true, undefined, FILTER.sight, undefined, this.excludeBody ?? undefined);
        if (hit) sh = Math.sign(sh) * Math.max(0, hit.time_of_impact - 0.05);
      }
      _pivot.addScaledVector(_side, sh);
      _dir.copy(this.forward).multiplyScalar(-1);
      let d = wantDist;
      if (d > 0.02) {
        const hit = world.castShape(_pivot, UNIT_Q, _dir, this.ball, 0, d + 0.15, true, undefined, FILTER.sight, undefined, this.excludeBody ?? undefined);
        if (hit) d = Math.max(0.12, hit.time_of_impact - 0.08);
      }
      // pull in instantly, ease back out
      this.dist = d < this.dist ? d : damp(this.dist, d, 9, dt);
      _want.copy(_pivot).addScaledVector(_dir, this.dist);
      _want.y += 0.12 * (1 - fp) * Math.min(1, this.dist / 2);
      cam.position.copy(_want);
    }

    // shake: trauma^2 driven smooth noise
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    this.shakeT += dt * 38;
    const s = this.trauma * this.trauma;
    const sp = (valueNoise2(this.shakeT, 1.3) - 0.5) * 0.05 * s;
    const sy = (valueNoise2(this.shakeT, 7.7) - 0.5) * 0.05 * s;
    const sr = (valueNoise2(this.shakeT, 13.1) - 0.5) * 0.06 * s;
    cam.quaternion.setFromEuler(_e.set(pitch + sp, yaw + sy, sr, 'YXZ'));

    const baseFov = lerp(CAMERA.fovHip, CAMERA.fovSprint, t.sprinting && t.speed > 6 ? 1 : 0);
    const fov = lerp(baseFov, this.aimFov, this.aim) + this.fovKick;
    if (Math.abs(cam.fov - fov) > 0.01) {
      cam.fov = damp(cam.fov, fov, 12, dt);
      cam.updateProjectionMatrix();
    }
    this.position.copy(cam.position);
  }
}
