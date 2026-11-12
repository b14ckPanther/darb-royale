import * as THREE from 'three';
import { Combatant } from './combatant';
import { Physics, GROUP } from '../physics/physics';
import type { CharacterAssets } from './character';
import type { Intents } from '../core/input';
import type { CameraRig } from './camera';

/** The human-controlled combatant. Turns device intents into motor input relative to the camera. */
export class Player extends Combatant {
  crouchToggle = false;
  /** Latched edges: set on the rendered frame, consumed by the next fixed step. */
  private jumpLatch = false;

  constructor(physics: Physics, assets: CharacterAssets, scene: THREE.Object3D) {
    super(physics, assets, scene, GROUP.PLAYER);
    this.isPlayer = true;
    this.name = 'You';
  }

  /** New match: nothing carries over from the last one. */
  override resetLoadout() {
    super.resetLoadout();
    this.crouchToggle = false;
    this.jumpLatch = false;
    this.input.crouch = false;
  }

  /** Per rendered frame. */
  readIntents(i: Intents, cam: CameraRig, aiming: boolean, canControl: boolean) {
    if (!canControl) {
      this.input.x = this.input.z = 0;
      this.input.sprint = false;
      this.jumpLatch = false;
      return;
    }
    if (i.crouchPressed) this.crouchToggle = !this.crouchToggle;
    if (i.jumpPressed) { this.jumpLatch = true; this.crouchToggle = false; }
    const yaw = cam.yaw;
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    // camera-relative: forward is -Z rotated by yaw
    const fx = -sin, fz = -cos, rx = cos, rz = -sin;
    let mx = i.moveX, my = i.moveY;
    const len = Math.hypot(mx, my);
    if (len > 1) { mx /= len; my /= len; }
    this.input.x = fx * my + rx * mx;
    this.input.z = fz * my + rz * mx;
    const sprint = i.sprint && my > 0.3 && !aiming && !this.motor.crouched;
    if (i.sprint && my > 0.3 && this.crouchToggle) this.crouchToggle = false;
    this.input.sprint = sprint;
    this.input.walk = aiming;
    this.input.crouch = this.crouchToggle;
    this.sprinting = sprint && this.motor.horizontalSpeed() > 5.2;
    this.aimYaw = cam.aimYaw;
    this.aimPitch = cam.aimPitch;
  }

  /** Per fixed step. */
  fixedStep(dt: number) {
    this.input.jump = this.jumpLatch;
    this.jumpLatch = false;
    return this.stepMotor(dt);
  }
}
