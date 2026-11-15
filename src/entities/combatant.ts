import * as THREE from 'three';
import { Motor, type MoveInput } from '../physics/motor';
import { Physics } from '../physics/physics';
import { CharacterRig, type CharacterAssets, type PoseInput } from './character';
import { dirToYaw } from '../core/math';
import { type AmmoType, type WeaponInst, AMMO_INFO } from '../game/weapons';
import { HEALS, HEAL_IDS, PACKS, capacityOf, loadOf, roomFor, type HealId } from '../game/items';
import { packModel } from '../game/itemModels';
import { ItemUsePose } from './itemUse';

let nextId = 1;

/** Shared body for the player and bots: physics motor + animated rig + vitals. */
export class Combatant {
  /** Called whenever a combatant's item use is broken off before it completes (set by the game: events, sound). */
  static onUseCancelled: ((c: Combatant, item: HealId) => void) | null = null;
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
  /** Healing items carried, by kind. */
  items: Record<HealId, number> = { bandage: 0, aid: 0, med: 0 };
  /** Backpack level worn: 0 none, 1..3. */
  pack = 0;
  /** Backpack worn at the moment of elimination (the final-kill replay shows it again). */
  packAtDeath = 0;
  readonly maxHp = 100;
  readonly maxArmor = 100;
  /** Seconds until the next shot is allowed. */
  cooldown = 0;
  reloadLeft = 0;
  reloadDur = 0;
  swapLeft = 0;
  /** Healing item being used right now, the seconds left and the total time of that use. */
  useItem: HealId | null = null;
  useLeft = 0;
  useDur = 0;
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
  /** Parent of the worn backpack model: a child of the chest bone, its origin on the wearer's back. */
  readonly backMount = new THREE.Group();
  private shownPack = 0;
  /** Item-use upper-body pose, applied over the rig after its own update. */
  readonly usePose: ItemUsePose;

  constructor(protected physics: Physics, assets: CharacterAssets, scene: THREE.Object3D, groupBit: number) {
    this.motor = new Motor(physics, groupBit, this);
    this.rig = new CharacterRig(assets);
    scene.add(this.rig.root);
    this.pose = {
      dt: 0, speed: 0, moveYaw: 0, aimYaw: 0, aimPitch: 0, grounded: true, swimming: false, crouch: false, sprint: false,
      armed: false, aim: 0, seated: false, dropping: false, vy: 0, recoil: 0, firstPerson: false, reloadT: 0, healing: false,
    };
    this.backMount.name = 'backMount';
    // The chest bone's own frame leans back relative to the jacket's back surface (measured from the skinned mesh:
    // the shoulder blades are at z = -0.15, the small of the back at -0.07), so the mount is tilted to lie along it.
    this.backMount.position.set(0, 0.03, -0.145);
    this.backMount.rotation.x = -0.26;
    this.rig.bones.Chest.add(this.backMount);
    this.usePose = new ItemUsePose(this.rig);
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
    p.aim = this.useItem ? 0 : Math.max(this.aimAmount, this.aimHold > 0 ? 1 : 0); // both hands are busy during a use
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
    this.usePose.update(p, this.useItem, this.useDur - this.useLeft, this.useProgress);
  }

  // ---------------------------------------------------------------- carrying

  /** Carry units in use (reserve ammunition and healing items) and the limit set by the backpack. */
  get load(): number { return loadOf(this); }
  get capacity(): number { return capacityOf(this); }

  /** 0..1 progress of the item use in hand (0 when idle). */
  get useProgress(): number { return this.useItem && this.useDur > 0 ? Math.min(1, Math.max(0, 1 - this.useLeft / this.useDur)) : 0; }

  /** Add healing items, as many as fit in the carry capacity. Returns how many were taken. */
  addItem(id: HealId, count = 1): number {
    const got = Math.min(count, roomFor(this, HEALS[id].weight));
    this.items[id] += got;
    return got;
  }

  /** Put healing items straight into the inventory, ignoring the carry limit (tests, the lab). */
  giveItem(id: HealId, count = 1) {
    this.items[id] = Math.max(0, this.items[id] + count);
  }

  /** Wear a backpack (0 takes it off). Returns the level that was worn before. */
  setPack(level: number): number {
    const old = this.pack;
    this.pack = Math.max(0, Math.min(PACKS.length - 1, Math.round(level)));
    this.showPack(this.pack);
    return old;
  }

  /** Show a backpack model on the back without changing what is carried (replay). */
  showPack(level: number) {
    if (level === this.shownPack) return;
    this.shownPack = level;
    const m = this.backMount;
    for (let i = m.children.length - 1; i >= 0; i--) m.remove(m.children[i]);
    if (level > 0) m.add(packModel(level));
  }

  /** Break off the item use in hand. Nothing is consumed. Returns the item that was being used, if any. */
  cancelUse(): HealId | null {
    const id = this.useItem;
    if (!id) return null;
    this.useItem = null;
    this.useLeft = 0;
    this.healing = false;
    this.motor.speedScale = 1;
    Combatant.onUseCancelled?.(this, id);
    return id;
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
      this.rig.setHold(w.def.hold, w.def.muzzle);
    } else this.rig.setHold(null);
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
    this.cancelUse();
    this.motor.speedScale = 1;
  }

  /** Grant reserve ammunition up to the per-type ceiling. Does not check the carry limit: loot pickups do (LootSystem.take). */
  addAmmo(type: AmmoType, amount: number): number {
    const before = this.ammo[type];
    this.ammo[type] = Math.min(AMMO_INFO[type].max, before + amount);
    return this.ammo[type] - before;
  }

  canReload(): boolean {
    const w = this.weapon;
    return !!w && w.mag < w.def.mag && this.ammo[w.def.ammoType] > 0 && this.reloadLeft <= 0 && !this.useItem;
  }

  resetLoadout() {
    this.weapons = [null, null];
    this.slot = 0;
    this.ammo = { cell: 0, shell: 0, core: 0, rocket: 0 };
    for (const id of HEAL_IDS) this.items[id] = 0;
    this.setPack(0);
    this.packAtDeath = 0;
    this.useItem = null;
    this.useLeft = this.useDur = 0;
    this.usePose.hide();
    this.hp = this.maxHp;
    this.armor = 0;
    this.alive = true;
    this.kills = 0;
    this.damageDealt = 0;
    this.cooldown = this.reloadLeft = this.swapLeft = this.bloom = this.aimHold = 0;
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
    this.usePose.dispose();
    this.motor.dispose();
    this.rig.dispose();
  }
}
