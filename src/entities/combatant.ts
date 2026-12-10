import * as THREE from 'three';
import { Motor, type MoveInput } from '../physics/motor';
import { Physics } from '../physics/physics';
import { CharacterRig, type CharacterAssets, type PoseInput } from './character';
import { dirToYaw } from '../core/math';
import { type AmmoType, type WeaponInst, AMMO_INFO } from '../game/weapons';

let nextId = 1;

/** Shared body for the player and bots: physics motor + animated rig + vitals. */
export class Combatant {
  readonly id = nextId++;
  name = 'Player';
  isPlayer = false;
  motor: Motor;
  rig: CharacterRig;
  hp = 100;
  armor = 0;
  alive = true;
  kills = 0;
  damageDealt = 0;
  /** Where this combatant is aiming (world yaw/pitch). */
  aimYaw = 0;
  aimPitch = 0;
  aimAmount = 0;
  armed = false;
  sprinting = false;
  recoil = 0;
  reloadT = 0;
  healing = false;
  seated = false;
  dropping = false;
  /** Interpolated render position (feet). */
  readonly renderPos = new THREE.Vector3();
  private prevPos = new THREE.Vector3();
  readonly input: MoveInput = { x: 0, z: 0, sprint: false, crouch: false, jump: false, walk: false };

  // ---- loadout
  weapons: (WeaponInst | null)[] = [null, null];
  slot = 0;
  ammo: Record<AmmoType, number> = { cell: 0, shell: 0, core: 0, rocket: 0 };
  heals = 0;
  readonly maxHeals = 4;
  readonly maxHp = 100;
  readonly maxArmor = 100;
  /** Seconds until the next shot is allowed. */
  cooldown = 0;
  reloadLeft = 0;
  reloadDur = 0;
  swapLeft = 0;
  healLeft = 0;
  readonly healDur = 2.4;
  bloom = 0;
  /** Keeps the weapon shouldered for a moment after firing from the hip. */
  aimHold = 0;
  wantsAim = false;
  shotsFired = 0;
  shotsHit = 0;
  lastDamageT = -99;
  lastAttacker: Combatant | null = null;
  /** Set while riding in a vehicle. */
  vehicle: any = null;
  /** Rendering LOD flag set by the game each frame. */
  distToCam = 0;
  protected pose: PoseInput;
  moveYaw = 0;

  constructor(protected physics: Physics, assets: CharacterAssets, scene: THREE.Object3D, groupBit: number) {
    this.motor = new Motor(physics, groupBit, this);
    this.rig = new CharacterRig(assets);
    scene.add(this.rig.root);
    scene.add(this.rig.weaponMount);
    this.pose = {
      dt: 0, speed: 0, moveYaw: 0, aimYaw: 0, aimPitch: 0, grounded: true, swimming: false, crouch: false, sprint: false,
      armed: false, aim: 0, seated: false, dropping: false, vy: 0, recoil: 0, firstPerson: false, reloadT: 0, healing: false,
    };
  }

  teleport(x: number, y: number, z: number, yaw = 0) {
    this.motor.teleport(x, y, z);
    this.prevPos.set(x, y, z);
    this.renderPos.set(x, y, z);
    this.aimYaw = yaw;
    this.moveYaw = yaw;
    this.rig.snap(yaw);
    this.rig.root.position.set(x, y, z);
  }

  /** Fixed-step physics move. */
  stepMotor(dt: number) {
    this.prevPos.copy(this.motor.pos);
    const ev = this.motor.step(this.input, dt);
    this.input.jump = false;
    return ev;
  }

  /** Interpolated position between the last two physics steps (call before the camera update). */
  interp(alpha: number) {
    this.renderPos.lerpVectors(this.prevPos, this.motor.pos, alpha);
  }

  /** Per-frame pose update (call after the camera update so first-person weapons track the view). */
  updateVisual(dt: number, firstPerson = false, camPos?: THREE.Vector3, camQuat?: THREE.Quaternion) {
    const m = this.motor;
    this.rig.root.position.copy(this.renderPos);
    const speed = m.horizontalSpeed();
    if (speed > 0.4) this.moveYaw = dirToYaw(m.vel.x, m.vel.z);
    const p = this.pose;
    p.dt = dt;
    p.speed = speed;
    p.moveYaw = this.moveYaw;
    p.aimYaw = this.aimYaw;
    p.aimPitch = this.aimPitch;
    p.grounded = m.grounded;
    p.swimming = m.swimming;
    p.crouch = m.crouched;
    p.sprint = this.sprinting;
    p.armed = this.armed;
    p.aim = Math.max(this.aimAmount, this.aimHold > 0 ? 1 : 0);
    p.seated = this.seated;
    p.dropping = this.dropping;
    p.vy = m.vel.y;
    p.recoil = this.recoil;
    p.firstPerson = firstPerson;
    p.camPos = camPos;
    p.camQuat = camQuat;
    p.reloadT = this.reloadT;
    p.healing = this.healing;
    this.rig.update(p);
  }

  get pos() {
    return this.motor.pos;
  }

  get weapon(): WeaponInst | null {
    return this.weapons[this.slot];
  }

  /** Attach the active weapon's model to the rig. */
  refreshWeaponModel() {
    const mount = this.rig.weaponMount;
    for (let i = mount.children.length - 1; i >= 0; i--) mount.remove(mount.children[i]);
    const w = this.weapon;
    if (w) {
      mount.add(w.model);
      w.model.position.set(0, 0, 0);
      w.model.rotation.set(0, 0, 0);
      w.model.scale.setScalar(1);
      this.rig.hold = w.def.hold;
      this.rig.muzzleLocal.copy(w.def.muzzle);
    } else this.rig.hold = null;
    this.armed = !!w;
  }

  /** Put a weapon in the loadout. Returns the weapon that had to be dropped, if any. */
  giveWeapon(w: WeaponInst): WeaponInst | null {
    let dropped: WeaponInst | null = null;
    const empty = this.weapons.findIndex((x) => !x);
    if (empty >= 0) {
      this.weapons[empty] = w;
      if (!this.weapon) this.slot = empty;
      else if (this.weapons.filter(Boolean).length === 1) this.slot = empty;
    } else {
      dropped = this.weapons[this.slot];
      this.weapons[this.slot] = w;
    }
    this.cancelActions();
    this.refreshWeaponModel();
    return dropped;
  }

  switchTo(slot: number): boolean {
    if (slot === this.slot || !this.weapons[slot]) return false;
    this.slot = slot;
    this.cancelActions();
    this.swapLeft = 0.32;
    this.refreshWeaponModel();
    return true;
  }

  cancelActions() {
    this.reloadLeft = 0;
    this.reloadT = 0;
    this.healLeft = 0;
    this.healing = false;
    this.motor.speedScale = 1;
  }

  addAmmo(type: AmmoType, amount: number): number {
    const before = this.ammo[type];
    this.ammo[type] = Math.min(AMMO_INFO[type].max, before + amount);
    return this.ammo[type] - before;
  }

  canReload(): boolean {
    const w = this.weapon;
    return !!w && w.mag < w.def.mag && this.ammo[w.def.ammoType] > 0 && this.reloadLeft <= 0 && this.healLeft <= 0;
  }

  resetLoadout() {
    this.weapons = [null, null];
    this.slot = 0;
    this.ammo = { cell: 0, shell: 0, core: 0, rocket: 0 };
    this.heals = 0;
    this.hp = this.maxHp;
    this.armor = 0;
    this.alive = true;
    this.kills = 0;
    this.damageDealt = 0;
    this.cooldown = this.reloadLeft = this.swapLeft = this.healLeft = this.bloom = this.aimHold = 0;
    this.shotsFired = this.shotsHit = 0;
    this.healing = false;
    this.reloadT = 0;
    this.recoil = 0;
    this.lastAttacker = null;
    this.vehicle = null;
    this.seated = false;
    this.dropping = false;
    this.motor.speedScale = 1;
    this.motor.frozen = false;
    this.motor.gravityScale = 1;
    this.motor.setEnabled(true);
    this.rig.setDissolve(0);
    this.rig.setVisible(true);
    this.refreshWeaponModel();
  }

  dispose() {
    this.motor.dispose();
    this.rig.dispose();
  }
}
