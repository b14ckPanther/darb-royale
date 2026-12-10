import * as THREE from 'three';
import { Combatant } from './combatant';
import { Physics, GROUP, FILTER, type Solid } from '../physics/physics';
import type { CharacterAssets } from './character';
import type { Game } from '../game/game';
import type { Cache, LootDrop } from '../game/loot';
import { AMMO_INFO } from '../game/weapons';
import { HEALS, ammoRoom, bestHeal, healUsable, roomFor, type HealId } from '../game/items';
import { angleDelta, clamp, dirToYaw, lerp, approach } from '../core/math';

export type Persona = 'hunter' | 'guard' | 'marksman' | 'scavenger';

export const BOT_NAMES = ['Saqr', 'Najm', 'Rimal', 'Layl', 'Barq', 'Zill', 'Riyah', 'Dhib', 'Sahm', 'Qamar', 'Jabal', 'Wadi'];

interface PersonaTraits {
  /** Multiplier on the weapon's ideal range. */
  range: number;
  /** HP below which the bot breaks off to cover. */
  retreatHp: number;
  /** How far it will detour for loot. */
  lootRadius: number;
  /** Chance per decision to hold a position instead of roaming. */
  camp: number;
  view: number;
  /** Chases a target it lost sight of for this long. */
  chase: number;
}

const TRAITS: Record<Persona, PersonaTraits> = {
  hunter: { range: 0.7, retreatHp: 22, lootRadius: 22, camp: 0.05, view: 62, chase: 7 },
  guard: { range: 1.0, retreatHp: 45, lootRadius: 26, camp: 0.55, view: 58, chase: 2.5 },
  marksman: { range: 1.6, retreatHp: 50, lootRadius: 24, camp: 0.4, view: 92, chase: 3 },
  scavenger: { range: 1.0, retreatHp: 40, lootRadius: 60, camp: 0.1, view: 55, chase: 3 },
};

const WEAPON_RANK: Record<string, Record<Persona, number>> = {
  carbine: { hunter: 3, guard: 4, marksman: 3, scavenger: 4 },
  scatter: { hunter: 4, guard: 2, marksman: 1, scavenger: 2 },
  lance: { hunter: 1.5, guard: 3, marksman: 5, scavenger: 3 },
  smg: { hunter: 3.5, guard: 2.5, marksman: 1.5, scavenger: 3 },
  launcher: { hunter: 2.5, guard: 3.5, marksman: 2.5, scavenger: 3.5 },
};

type Goal =
  | { kind: 'none' }
  | { kind: 'zone'; pos: THREE.Vector3 }
  | { kind: 'loot'; pos: THREE.Vector3; drop: LootDrop }
  | { kind: 'cache'; pos: THREE.Vector3; cache: Cache }
  | { kind: 'roam'; pos: THREE.Vector3 }
  | { kind: 'hold'; pos: THREE.Vector3; until: number }
  | { kind: 'chase'; pos: THREE.Vector3 }
  | { kind: 'cover'; pos: THREE.Vector3; solid: Solid | null }
  | { kind: 'drop'; pos: THREE.Vector3 };

/** How many of each healing item a bot bothers to collect, and how much it wants its first one. */
const HEAL_STOCK: Record<HealId, number> = { bandage: 4, aid: 2, med: 1 };
const HEAL_WANT: Record<HealId, number> = { bandage: 2.6, aid: 3.6, med: 4.2 };

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _dir = new THREE.Vector3();
const _e = new THREE.Euler();

const visorMat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xff6a48, emissiveIntensity: 3.4, roughness: 0.4, side: THREE.DoubleSide });
const armorDark = new THREE.MeshStandardMaterial({ color: 0x141d19, metalness: 0.75, roughness: 0.42 });

// Outfit pieces are modelled in the bone's local space (this rig's bones have identity rest rotations: +Y up, +Z front).
const HEAD_SCALE = new THREE.Vector3(1, 1.1, 1.14);
/** Helmet shell: a sphere with the face opening cut away (open below the brow at the front). */
const HELMET = (() => {
  const g = new THREE.SphereGeometry(0.126, 16, 12);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const idx = g.index!;
  const keep: number[] = [];
  const v = new THREE.Vector3();
  for (let i = 0; i < idx.count; i += 3) {
    let cx = 0, cy = 0, cz = 0;
    for (let k = 0; k < 3; k++) { v.fromBufferAttribute(pos, idx.getX(i + k)); cx += v.x / 3; cy += v.y / 3; cz += v.z / 3; }
    const front = cz > 0.045 && Math.abs(cx) < 0.085;
    if (cy < -0.075 || (front && cy < -0.012)) continue; // neck opening and face opening
    keep.push(idx.getX(i), idx.getX(i + 1), idx.getX(i + 2));
  }
  g.setIndex(keep);
  g.scale(HEAD_SCALE.x, HEAD_SCALE.y, HEAD_SCALE.z);
  return g;
})();
/** Glowing visor band across the eyes, sitting just proud of the helmet. */
const VISOR = (() => {
  const g = new THREE.SphereGeometry(0.129, 14, 3, Math.PI / 2 - 0.82, 1.64, 1.38, 0.3);
  g.scale(HEAD_SCALE.x, HEAD_SCALE.y, HEAD_SCALE.z);
  return g;
})();
const CREST = new THREE.BoxGeometry(0.022, 0.03, 0.2);
/** Chest and back plates follow the torso instead of boxing it in. */
const plateGeo = (w: number, h: number, bulge: number) => {
  const g = new THREE.SphereGeometry(1, 10, 6, Math.PI / 2 - 0.95, 1.9, 0.75, 1.55);
  g.scale(w, h, bulge);
  return g;
};
const CHEST = plateGeo(0.2, 0.2, 0.185);
/** Back plate of the armor (a worn backpack sits on top of it, see backMount). */
const PACK = new THREE.BoxGeometry(0.24, 0.3, 0.045);
const PAD = (() => { const g = new THREE.SphereGeometry(0.1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2); g.scale(1, 0.62, 1.1); return g; })();
const BELT = new THREE.BoxGeometry(0.34, 0.06, 0.24);

/** AI-controlled combatant: loots, takes cover, follows the zone and fights anyone it sees. */
export class Bot extends Combatant {
  skill = 0.5;
  persona: Persona = 'hunter';
  private traits = TRAITS.hunter;
  target: Combatant | null = null;
  private targetSeenT = -99;
  private targetFirstSeenT = 0;
  private lastSeen = new THREE.Vector3();
  goal: Goal = { kind: 'none' };
  private path: THREE.Vector3[] = [];
  private pathI = 0;
  private repathT = 0;
  thinkT = 0;
  private stuckT = 0;
  private stuckCount = 0;
  private lastPos = new THREE.Vector3();
  private aimErr = new THREE.Vector3();
  private aimErrTarget = new THREE.Vector3();
  private aimErrT = 0;
  private burstT = 0;
  private restT = 0;
  private wantFire = false;
  private firePressed = false;
  private semiDelay = 0;
  private strafe = 1;
  private strafeT = 0;
  private wantCrouch = false;
  private moveDir = new THREE.Vector3();
  private moveSprint = false;
  private underFireT = -99;
  private armorPieces: THREE.Object3D[] = [];
  /** Tint used for the outfit (also on the minimap in debug). */
  accent = new THREE.Color(0xff6a48);
  state = 'idle';
  landed = true;

  constructor(physics: Physics, assets: CharacterAssets, scene: THREE.Object3D, index: number) {
    super(physics, assets, scene, GROUP.BOT);
    this.name = BOT_NAMES[index % BOT_NAMES.length];
    this.dressUp(index);
  }

  /** Bots share the player's rig, so they wear a helmet, visor and plates to read as rivals at a glance. */
  private dressUp(index: number) {
    const b = this.rig.bones;
    const cloth = [0x1a3d30, 0x2b2f2c, 0x3a3320, 0x14302a, 0x2c2030, 0x3a2a1c][index % 6];
    this.rig.tint(new THREE.Color(cloth), 0.72);
    const plate = new THREE.MeshStandardMaterial({ color: [0x2c5a48, 0x4a4f4b, 0x6b5a2c, 0x235048, 0x4a3550, 0x5c4028][index % 6], metalness: 0.6, roughness: 0.45 });
    const add = (bone: THREE.Bone, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, 0);
      m.castShadow = true;
      m.name = 'fx:bot-armor';
      bone.add(m);
      this.armorPieces.push(m);
      return m;
    };
    // a visor colour per bot so rivals can be told apart; all in the warm danger range against the green night
    const visor = visorMat.clone();
    visor.emissive.set([0xff6a48, 0xff8a3c, 0xff5a5a, 0xffa23a][index % 4]);
    this.accent.copy(visor.emissive);
    const dark = armorDark.clone();
    dark.side = THREE.DoubleSide;
    add(b.Head, HELMET, dark, 0, 0.088, 0.012);
    add(b.Head, VISOR, visor, 0, 0.088, 0.012);
    add(b.Head, CREST, visor, 0, 0.232, 0.0);
    add(b.Chest, CHEST, plate, 0, 0.03, -0.005);
    add(b.Chest, PACK, armorDark, 0, 0.04, -0.115);
    this.backMount.position.z = -0.165; // a backpack rides on the back plate, not inside it
    const stripe = add(b.Chest, new THREE.BoxGeometry(0.1, 0.014, 0.01), visor, 0, 0.1, 0.176);
    stripe.castShadow = false;
    add(b.ArmL, PAD, plate, 0.02, -0.01, 0);
    add(b.ArmR, PAD, plate, -0.02, -0.01, 0);
    add(b.Hips, BELT, armorDark, 0, 0.03, 0);
  }

  configure(skill: number, persona: Persona) {
    this.skill = skill;
    this.persona = persona;
    this.traits = TRAITS[persona];
  }

  resetAI() {
    this.target = null;
    this.goal = { kind: 'none' };
    this.path.length = 0;
    this.pathI = 0;
    this.stuckT = this.stuckCount = 0;
    this.wantFire = this.firePressed = false;
    this.burstT = this.restT = 0;
    this.wantCrouch = false;
    this.moveDir.set(0, 0, 0);
    this.underFireT = -99;
    this.targetSeenT = -99;
    this.state = 'idle';
    for (const a of this.armorPieces) a.visible = true;
  }

  showArmor() {
    for (const a of this.armorPieces) a.visible = true;
  }

  hideArmor() {
    for (const a of this.armorPieces) a.visible = false;
  }

  notifyDamaged(by: Combatant | null, g: Game) {
    this.underFireT = g.time;
    if (by && by.alive && by !== this && (!this.target || g.time - this.targetSeenT > 0.6)) {
      this.target = by;
      this.targetSeenT = g.time - 0.2;
      this.targetFirstSeenT = g.time - 1;
      this.lastSeen.copy(by.pos);
    }
  }

  // ---------------------------------------------------------------- perception

  private canSee(g: Game, o: Combatant, range: number): boolean {
    const dx = o.pos.x - this.pos.x, dz = o.pos.z - this.pos.z;
    const d2 = dx * dx + dz * dz;
    if (d2 > range * range) return false;
    const d = Math.sqrt(d2);
    // field of view unless very close or the other one is shooting
    if (d > 9 && o.aimHold <= 0) {
      const rel = Math.abs(angleDelta(this.aimYaw, dirToYaw(dx, dz)));
      if (rel > 1.75) return false;
    }
    if (Math.abs(o.pos.y - this.pos.y) > 14) return false;
    this.motor.eye(_a);
    o.motor.center(_b);
    _b.y += 0.3;
    return g.physics.lineClear(_a, _b, FILTER.sight, o.vehicle ? o.vehicle.body : null);
  }

  private perceive(g: Game) {
    let range = this.weapon?.def.id === 'lance' ? Math.max(this.traits.view, 85) : this.traits.view;
    // Opening seconds: everyone is busy gearing up, so only close threats register.
    const opening = g.match.elapsed < 34;
    if (opening) range = Math.min(range, 16);
    let best: Combatant | null = null, bs = Infinity;
    for (const o of g.combatants) {
      if (o === this || !o.alive || o.dropping) continue;
      if (!this.canSee(g, o, o.aimHold > 0 && !opening ? range * 1.3 : range)) continue;
      let s = Math.hypot(o.pos.x - this.pos.x, o.pos.z - this.pos.z);
      if (o === this.target) s -= 14;
      if (o === this.lastAttacker && g.time - this.lastDamageT < 4) s -= 22;
      if (o.hp + o.armor < 60) s -= 6;
      if (s < bs) { bs = s; best = o; }
    }
    if (best) {
      if (best !== this.target || g.time - this.targetSeenT > 1.5) this.targetFirstSeenT = g.time;
      this.target = best;
      this.targetSeenT = g.time;
      this.lastSeen.copy(best.pos);
    } else if (this.target && (!this.target.alive || g.time - this.targetSeenT > this.traits.chase)) this.target = null;
  }

  // ---------------------------------------------------------------- decisions

  private setGoal(g: Game, goal: Goal) {
    this.goal = goal;
    this.repathT = 0;
    this.path.length = 0;
    this.pathI = 0;
    if (goal.kind !== 'none') this.repath(g);
  }

  private repath(g: Game) {
    const goal = this.goal;
    if (goal.kind === 'none') return;
    this.repathT = 1.6 + g.rng.next();
    this.pathI = 0;
    this.direct = false;
    if (g.nav.findPath(this.pos.x, this.pos.z, goal.pos.x, goal.pos.z, this.path)) return;
    this.path.length = 0;
    // no route: forget unreachable loot; for anything else head straight there and let the stuck logic cope
    if (goal.kind === 'loot') { this.avoid.add(goal.drop); this.goal = { kind: 'none' }; }
    else if (goal.kind === 'cache') { this.avoid.add(goal.cache); this.goal = { kind: 'none' }; }
    else if (goal.kind === 'zone') this.direct = true;
    else this.goal = { kind: 'none' };
  }

  private direct = false;
  private avoid = new WeakSet<object>();

  /** Has a weapon it can actually fire (rounds in the magazine or in reserve). */
  private canShoot(): boolean {
    return this.weapons.some((w) => w && (w.mag > 0 || this.ammo[w.def.ammoType] > 0));
  }

  private weaponScore(id: string, gilded: boolean) {
    return (WEAPON_RANK[id]?.[this.persona] ?? 2) + (gilded ? 0.6 : 0);
  }

  /** Is this drop worth walking to? Returns a desirability score (0 = no). */
  private wants(d: LootDrop): number {
    const it = d.item;
    if (it.kind === 'weapon') {
      const s = this.weaponScore(it.weapon.def.id, it.weapon.gilded);
      if (this.weapons.some((w) => w && w.def.id === it.weapon.def.id && (w.gilded || !it.weapon.gilded))) return 0;
      if (this.weapons.some((w) => !w) || !this.canShoot()) return 6 + s;
      const worst = Math.min(...this.weapons.map((w) => this.weaponScore(w!.def.id, w!.gilded)));
      return s > worst + 0.4 ? 2 + (s - worst) : 0;
    }
    if (it.kind === 'ammo') {
      const uses = this.weapons.some((w) => w && w.def.ammoType === it.type);
      if (!uses || ammoRoom(this, it.type) <= 0) return 0; // nothing it cannot carry
      const have = this.ammo[it.type] / AMMO_INFO[it.type].max;
      if (!this.canShoot()) return 9;
      return have < 0.5 ? 4 * (1 - have) : 0;
    }
    if (it.kind === 'heal') {
      // a stock worth carrying: a few bandages, a couple of first aid kits, one med kit; more of them when hurt
      if (roomFor(this, HEALS[it.id].weight) <= 0) return 0;
      const have = this.items[it.id];
      const stock = HEAL_STOCK[it.id] + (this.persona === 'scavenger' ? 1 : 0);
      if (have >= stock) return 0;
      const hurt = this.hp < 75 && !this.pickHeal(false);
      return (have === 0 ? HEAL_WANT[it.id] : 1.2) + (hurt ? 3 : 0);
    }
    if (it.kind === 'pack') return it.level > this.pack ? 4.5 + (it.level - this.pack) : 0; // upgrades only
    return this.armor < 50 ? 4.5 : this.armor < 100 ? 1.5 : 0;
  }

  /**
   * The healing item to use at this health, or null. Small wounds get a bandage, larger ones a first aid kit; a med
   * kit is kept for when it is safe and the health is low (or when it is all there is). Above 75 nothing is used.
   */
  pickHeal(safe: boolean): HealId | null {
    if (this.hp >= HEALS.aid.cap) return null;
    if (safe && this.hp < 45 && this.items.med > 0) return 'med';
    const id = bestHeal(this.items, this.hp);
    return id && healUsable(id, this.hp) ? id : null;
  }

  /** Start healing if there is something worth using. `safe` = nobody is shooting at it. */
  private tryHeal(g: Game, safe: boolean): boolean {
    if (this.useItem || this.dropping || this.motor.swimming) return false;
    const id = this.pickHeal(safe);
    return !!id && g.combat.startUse(this, id);
  }

  private pickLoot(g: Game, radius: number): Goal | null {
    let best: Goal | null = null, bs = 0;
    const z = g.zone;
    for (const d of g.loot.drops) {
      if (d.taken || d.vel || this.avoid.has(d)) continue;
      const w = this.wants(d);
      if (w <= 0) continue;
      const dist = Math.hypot(d.pos.x - this.pos.x, d.pos.z - this.pos.z);
      if (dist > radius || Math.abs(d.pos.y - this.pos.y) > 1.6) continue;
      if (z && z.edgeDist(d.pos.x, d.pos.z) < 2) continue;
      const s = w * 10 - dist * (this.weapon ? 0.5 : 0.22);
      if (s > bs) { bs = s; best = { kind: 'loot', pos: d.pos, drop: d }; }
    }
    // unopened project caches hold the best loot
    if (this.weapon || !best) {
      for (const c of g.loot.caches) {
        if (c.opened || this.avoid.has(c) || Math.abs(c.pos.y - this.pos.y) > 1.2) continue;
        const dist = Math.hypot(c.pos.x - this.pos.x, c.pos.z - this.pos.z);
        if (dist > radius * 1.6) continue;
        if (z && z.edgeDist(c.pos.x, c.pos.z) < 3) continue;
        const s = 46 - dist * 0.5;
        if (s > bs) {
          bs = s;
          const stand = g.nav.nearest(c.pos.x, c.pos.z, 3);
          if (stand >= 0) best = { kind: 'cache', pos: new THREE.Vector3(g.nav.cx(stand), c.pos.y, g.nav.cz(stand)), cache: c };
        }
      }
    }
    return best;
  }

  private findCover(g: Game, threat: THREE.Vector3): Goal | null {
    let best: Goal | null = null, bd = 26;
    for (const s of g.district.coverSolids) {
      if (s.destroyed) continue;
      const c = s.aabb.getCenter(_a);
      const d = Math.hypot(c.x - this.pos.x, c.z - this.pos.z);
      if (d > bd) continue;
      // stand on the side of the cover facing away from the threat
      _b.set(c.x - threat.x, 0, c.z - threat.z);
      const tl = _b.length();
      if (tl < 4) continue;
      _b.multiplyScalar(1 / tl);
      const half = Math.max(s.aabb.max.x - s.aabb.min.x, s.aabb.max.z - s.aabb.min.z) / 2;
      const px = c.x + _b.x * (half + 0.9), pz = c.z + _b.z * (half + 0.9);
      const cell = g.nav.nearest(px, pz, 2);
      if (cell < 0) continue;
      if (g.zone && g.zone.edgeDist(px, pz) < 1) continue;
      bd = d;
      best = { kind: 'cover', pos: new THREE.Vector3(g.nav.cx(cell), g.nav.height[cell], g.nav.cz(cell)), solid: s };
    }
    return best;
  }

  private decide(g: Game) {
    const z = g.zone;
    const t = g.time;
    const hasTarget = !!this.target && t - this.targetSeenT < 0.6;
    const hp = this.hp + this.armor * 0.5;

    // 1. the zone outranks everything except an active gunfight at close range
    if (z && z.mesh.visible) {
      const edge = z.edgeDist(this.pos.x, this.pos.z);
      const distNext = Math.hypot(this.pos.x - z.nextCenter.x, this.pos.z - z.nextCenter.z) - z.nextRadius;
      const eta = Math.max(0, distNext) / 5.2 + 5 + (1 - this.skill) * 6;
      const mustMove = edge < 3 || (distNext > -2 && (z.state === 'shrink' || z.timer < eta));
      if (mustMove) {
        if (this.useItem && this.useLeft > 2 && edge < 3) g.combat.cancelUse(this); // no time to finish: run
        if (this.goal.kind !== 'zone' || !z.safeNext(this.goal.pos.x, this.goal.pos.z, 2)) {
          const r = Math.max(2, z.nextRadius * 0.6);
          const p = g.nav.randomPoint(g.rng, z.nextCenter.x, z.nextCenter.z, r);
          if (p) this.setGoal(g, { kind: 'zone', pos: p.clone() });
        }
        this.state = 'zone';
        return;
      }
      if (this.goal.kind === 'zone' && edge > 6 && distNext < -3) this.goal = { kind: 'none' };
    }

    // 2. hurt: break line of sight and mend
    const threatened = hasTarget || t - this.underFireT < 3;
    const canHeal = !!this.pickHeal(false);
    if (this.hp < this.traits.retreatHp + (canHeal ? 18 : 0) && threatened && this.goal.kind !== 'cover') {
      const from = this.target ? this.lastSeen : this.lastAttacker ? this.lastAttacker.pos : null;
      const cover = from ? this.findCover(g, from) : null;
      if (cover) { this.setGoal(g, cover); this.state = 'cover'; return; }
    }
    if (this.goal.kind === 'cover') {
      const arrived = Math.hypot(this.goal.pos.x - this.pos.x, this.goal.pos.z - this.pos.z) < 1.2;
      if (arrived) {
        this.wantCrouch = true;
        // behind cover with nobody in sight: heal
        if (!hasTarget) this.tryHeal(g, t - this.underFireT > 4);
        if (!this.useItem && (this.hp >= 70 || !canHeal) && t - this.underFireT > 2.5) { this.goal = { kind: 'none' }; this.wantCrouch = false; }
      }
      if (this.goal.kind === 'cover') { this.state = 'cover'; return; }
    }
    // out of combat: patch up before moving on
    if (!threatened && this.hp < 70) this.tryHeal(g, true);

    // 3. unarmed or out of ammunition: find something to shoot with first, even under fire
    if (!this.weapon || !this.canShoot()) {
      if (this.goal.kind !== 'loot' && this.goal.kind !== 'cache' || (this.goal.kind === 'loot' && this.goal.drop.taken)) {
        const l = this.pickLoot(g, 260);
        if (l) this.setGoal(g, l);
        else if (this.goal.kind !== 'roam') this.roam(g);
      }
      this.state = 'arming';
      return;
    }

    // 4. fighting: movement is handled in combatMove; chase a target that slipped away
    if (hasTarget && this.canShoot()) { this.state = 'fight'; if (this.goal.kind !== 'none' && this.goal.kind !== 'chase') this.goal = { kind: 'none' }; return; }
    if (this.target && t - this.targetSeenT < this.traits.chase && hp > 55) {
      if (this.goal.kind !== 'chase') this.setGoal(g, { kind: 'chase', pos: this.lastSeen.clone() });
      this.state = 'chase';
      return;
    }
    if (this.goal.kind === 'chase') this.goal = { kind: 'none' };

    // 5. loot worth a detour
    if (this.goal.kind === 'loot' && (this.goal.drop.taken || this.wants(this.goal.drop) <= 0)) this.goal = { kind: 'none' };
    if (this.goal.kind === 'cache' && this.goal.cache.opened) this.goal = { kind: 'none' };
    if (this.goal.kind === 'none' || this.goal.kind === 'roam') {
      const l = this.pickLoot(g, this.traits.lootRadius);
      if (l) { this.setGoal(g, l); this.state = 'loot'; return; }
    }
    if (this.goal.kind === 'loot' || this.goal.kind === 'cache') { this.state = 'loot'; return; }

    // 6. hold a spot or move on
    if (this.goal.kind === 'hold') {
      if (t > this.goal.until) this.goal = { kind: 'none' };
      else { this.state = 'hold'; return; }
    }
    if (this.goal.kind === 'none') {
      if (g.rng.chance(this.traits.camp)) this.setGoal(g, { kind: 'hold', pos: this.pos.clone(), until: t + 5 + g.rng.next() * 9 });
      else this.roam(g);
    }
    this.state = this.goal.kind;
  }

  private roam(g: Game) {
    const z = g.zone;
    let p: THREE.Vector3 | null;
    if (z && z.mesh.visible) p = g.nav.randomPoint(g.rng, z.nextCenter.x, z.nextCenter.z, Math.max(3, z.nextRadius * 0.85));
    else p = g.nav.randomPoint(g.rng, this.pos.x, this.pos.z, 60);
    // buildings are where the good loot is: often head for one that is still safe
    if (g.rng.chance(0.45)) {
      const options = g.district.buildings.filter((b) => !z || z.safeNext(b.center.x, b.center.z, 4));
      if (options.length) {
        const b = g.rng.pick(options);
        const door = g.rng.pick(b.doors);
        const cell = g.nav.nearest(door.x, door.z, 4);
        if (cell >= 0) p = new THREE.Vector3(g.nav.cx(cell), g.nav.height[cell], g.nav.cz(cell));
      }
    }
    if (p) this.setGoal(g, { kind: 'roam', pos: p.clone() });
  }

  // ---------------------------------------------------------------- think (10 Hz, staggered)

  think(g: Game, dt: number) {
    if (!this.alive) return;
    if (this.dropping) { this.thinkDrop(g); return; }
    this.perceive(g);
    this.decide(g);
    this.interact(g);
    this.planFire(g, dt);
    this.repathT -= dt;
    if (this.repathT <= 0 && this.goal.kind !== 'none' && this.goal.kind !== 'hold') this.repath(g);

    // stuck handling
    const moved = Math.hypot(this.pos.x - this.lastPos.x, this.pos.z - this.lastPos.z);
    this.lastPos.copy(this.pos);
    if (this.moveDir.lengthSq() > 0.1 && moved < 0.12) {
      this.stuckT += dt;
      if (this.stuckT > 0.45) {
        this.stuckT = 0;
        this.stuckCount++;
        this.input.jump = true;
        if (this.stuckCount === 2) this.repath(g);
        if (this.stuckCount >= 4) { this.goal = { kind: 'none' }; this.stuckCount = 0; this.strafe *= -1; }
      }
    } else { this.stuckT = 0; if (moved > 0.3) this.stuckCount = 0; }
  }

  private thinkDrop(g: Game) {
    // steer towards the landing spot while falling
    const goal = this.goal;
    if (goal.kind === 'drop') {
      _a.set(goal.pos.x - this.pos.x, 0, goal.pos.z - this.pos.z);
      const d = _a.length();
      if (d > 1.5) this.moveDir.copy(_a.multiplyScalar(1 / d));
      else this.moveDir.set(0, 0, 0);
      this.aimYaw = d > 2 ? dirToYaw(_a.x, _a.z) : this.aimYaw;
    }
    void g;
  }

  private interact(g: Game) {
    // grab anything useful underfoot
    const near = g.loot.nearest(this.pos, 1.5, (d) => this.wants(d) > 0 && !(this.useItem && d.item.kind === 'weapon')); // taking a weapon would break off a use
    if (near) {
      const hadEmpty = this.weapons.some((w) => !w);
      if (g.loot.take(near, this, true) && near.item.kind === 'weapon' && !hadEmpty) {
        // keep the better weapon in hand
      }
      this.pickBestWeapon(null);
    }
    const goal = this.goal;
    if (goal.kind === 'cache' && !goal.cache.opened && Math.hypot(goal.cache.pos.x - this.pos.x, goal.cache.pos.z - this.pos.z) < 2.3) {
      g.loot.openCache(goal.cache, this);
      this.goal = { kind: 'none' };
    }
    if (goal.kind === 'loot' && goal.drop.taken) this.goal = { kind: 'none' };
    if ((goal.kind === 'roam' || goal.kind === 'zone' || goal.kind === 'chase') && Math.hypot(goal.pos.x - this.pos.x, goal.pos.z - this.pos.z) < 1.6) {
      this.goal = goal.kind === 'roam' && g.rng.chance(this.traits.camp + 0.2)
        ? { kind: 'hold', pos: this.pos.clone(), until: g.time + 3 + g.rng.next() * 6 } : { kind: 'none' };
    }
    // reload when it is quiet
    const w = this.weapon;
    if (w && w.mag < w.def.mag * 0.4 && this.canReload() && (!this.target || g.time - this.targetSeenT > 1.2)) g.combat.startReload(this);
  }

  /** Choose which carried weapon fits the current engagement distance. */
  private pickBestWeapon(dist: number | null) {
    const [a, b] = this.weapons;
    if (!a || !b || this.reloadLeft > 0) return;
    const usable = (w: NonNullable<typeof a>) => w.mag > 0 || this.ammo[w.def.ammoType] > 0;
    const score = (w: NonNullable<typeof a>) => {
      if (!usable(w)) return -10;
      let s = this.weaponScore(w.def.id, w.gilded);
      if (dist !== null) s -= Math.abs(Math.log((dist + 2) / (w.def.idealRange + 2))) * 2.2;
      return s;
    };
    const want = score(a) >= score(b) ? 0 : 1;
    if (want !== this.slot && Math.abs(score(a) - score(b)) > 0.5) this.switchTo(want);
  }

  // ---------------------------------------------------------------- shooting

  private planFire(g: Game, dt: number) {
    const t = this.target;
    const w = this.weapon;
    this.wantFire = false;
    if (!t || !w || !t.alive) { this.aimAmount = approach(this.aimAmount, 0, dt * 4); return; }
    const visible = g.time - this.targetSeenT < 0.25;
    if (this.useItem) {
      // interrupted: an enemy in plain sight while there is still a long way to go - drop it and fight.
      // Nearly done (or nobody in sight): finish the use.
      if (visible && this.useLeft > 1.2 && this.canShoot()) g.combat.cancelUse(this);
      else { this.aimAmount = approach(this.aimAmount, 0, dt * 4); return; }
    }
    const dist = Math.hypot(t.pos.x - this.pos.x, t.pos.z - this.pos.z);
    this.pickBestWeapon(dist);
    this.aimAmount = approach(this.aimAmount, visible && dist > 10 ? 1 : 0, dt * 5);
    if (!visible) return;
    // human-like delay before the first shot at a new target
    const reaction = (lerp(0.75, 0.22, this.skill) + (t.isPlayer ? 0.12 : 0)) * (t.isPlayer ? g.botReactionScale : 1);
    if (g.time - this.targetFirstSeenT < reaction) return;
    if (dist > w.def.range * 0.9) return;
    if (w.def.id === 'scatter' && dist > 24) return;
    if (w.def.auto) {
      if (this.restT > 0) { this.restT -= dt; return; }
      this.burstT -= dt;
      if (this.burstT <= 0) {
        this.restT = lerp(0.6, 0.18, this.skill) + g.rng.next() * 0.35 + (dist > 40 ? 0.3 : 0);
        this.burstT = lerp(0.35, 0.9, this.skill) * (dist > 40 ? 0.6 : 1) + g.rng.next() * 0.3;
        return;
      }
      this.wantFire = true;
    } else {
      this.semiDelay -= dt;
      if (this.cooldown <= 0 && this.semiDelay <= 0) {
        this.wantFire = true;
        this.semiDelay = lerp(0.6, 0.12, this.skill) + g.rng.next() * 0.3;
      }
    }
  }

  // ---------------------------------------------------------------- movement (every fixed step)

  private followPath(): boolean {
    const path = this.path;
    while (this.pathI < path.length) {
      const p = path[this.pathI];
      const dx = p.x - this.pos.x, dz = p.z - this.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.7) { this.pathI++; continue; }
      this.moveDir.set(dx / d, 0, dz / d);
      return true;
    }
    return false;
  }

  /** Called at 60 Hz by the match before the physics step. */
  fixed(g: Game, dt: number) {
    if (!this.alive) return;
    const m = this.motor;
    const inp = this.input;
    if (this.dropping) {
      inp.x = this.moveDir.x; inp.z = this.moveDir.z; inp.sprint = false; inp.crouch = false; inp.walk = false;
      const ev = this.stepMotor(dt);
      if (m.grounded || m.swimming) g.onBotLanded(this, ev.landed);
      return;
    }

    const t = this.target;
    const fighting = !!t && t.alive && g.time - this.targetSeenT < 0.6 && !!this.weapon && this.canShoot();
    let sprint = false, crouch = this.wantCrouch;
    this.moveDir.set(0, 0, 0);

    if (this.goal.kind !== 'none' && this.goal.kind !== 'hold' && (!fighting || this.goal.kind === 'zone' || this.goal.kind === 'cover' || !this.weapon)) {
      if (this.followPath()) sprint = this.goal.kind !== 'loot' || !fighting;
      else if (this.direct) {
        const gp = this.goal.pos;
        const dx = gp.x - this.pos.x, dz = gp.z - this.pos.z, d = Math.hypot(dx, dz) || 1;
        this.moveDir.set(dx / d, 0, dz / d);
        sprint = true;
      } else if (this.goal.kind !== 'cover') {
        // path exhausted or missing: walk straight if the way is clear
        const gp = this.goal.pos;
        const dx = gp.x - this.pos.x, dz = gp.z - this.pos.z, d = Math.hypot(dx, dz);
        if (d > 0.8 && g.nav.lineWalkable(this.pos.x, this.pos.z, gp.x, gp.z)) { this.moveDir.set(dx / d, 0, dz / d); sprint = d > 6; }
      }
      if (this.goal.kind !== 'cover') crouch = false;
    } else if (fighting && t) {
      // hold the weapon's preferred distance and keep moving sideways
      const dx = t.pos.x - this.pos.x, dz = t.pos.z - this.pos.z, d = Math.hypot(dx, dz) || 1;
      const ideal = this.weapon!.def.idealRange * this.traits.range;
      this.strafeT -= dt;
      if (this.strafeT <= 0) {
        this.strafeT = 0.6 + g.rng.next() * 1.6;
        this.strafe = g.rng.chance(0.5) ? 1 : -1;
        this.wantCrouch = this.goal.kind === 'hold' ? g.rng.chance(0.5) : g.rng.chance(0.18 + this.skill * 0.2);
      }
      let fwd = 0;
      if (d > ideal * 1.35) fwd = 1;
      else if (d < ideal * 0.5) fwd = -1;
      const side = this.goal.kind === 'hold' ? this.strafe * 0.35 : this.strafe;
      this.moveDir.set((dx / d) * fwd + (-dz / d) * side, 0, (dz / d) * fwd + (dx / d) * side);
      const l = this.moveDir.length();
      if (l > 0.01) this.moveDir.multiplyScalar(1 / l);
      // don't strafe off the map, into walls or out of the zone
      const nx = this.pos.x + this.moveDir.x * 1.6, nz = this.pos.z + this.moveDir.z * 1.6;
      if (!g.nav.isWalkable(nx, nz) || (g.zone && g.zone.edgeDist(nx, nz) < 1)) { this.strafe *= -1; this.moveDir.multiplyScalar(-0.3); }
      crouch = this.wantCrouch && fwd === 0;
      sprint = fwd === 1 && d > ideal * 2.2;
    }
    if (this.useItem) sprint = false; // sprinting would break off the use

    inp.x = this.moveDir.x;
    inp.z = this.moveDir.z;
    inp.sprint = sprint && !fighting;
    inp.walk = false;
    inp.crouch = crouch;
    this.sprinting = inp.sprint && m.horizontalSpeed() > 5.2;

    // ---- aim
    let wantYaw = this.aimYaw, wantPitch = 0;
    if (t && t.alive && g.time - this.targetSeenT < 1.2 && this.weapon) {
      this.aimErrT -= dt;
      if (this.aimErrT <= 0) {
        this.aimErrT = 0.22 + g.rng.next() * 0.3;
        const d = this.pos.distanceTo(t.pos);
        // error grows with distance and with how fast the target is moving across the view
        const moving = clamp(t.motor.horizontalSpeed() / 6, 0, 1.3);
        const sigma = (lerp(1.5, 0.28, this.skill) + moving * lerp(0.9, 0.3, this.skill)) * clamp(d / 22, 0.35, 2.4) * (t.isPlayer ? g.botAimHandicap : 1);
        this.aimErrTarget.set((g.rng.next() - 0.5) * 2 * sigma, (g.rng.next() - 0.5) * 1.3 * sigma, (g.rng.next() - 0.5) * 2 * sigma);
      }
      this.aimErr.lerp(this.aimErrTarget, 1 - Math.exp(-6 * dt));
      this.motor.eye(_a);
      t.motor.center(_b);
      _b.y += this.skill > 0.7 ? 0.42 : 0.12;
      _b.add(this.aimErr);
      _dir.subVectors(_b, _a);
      wantYaw = dirToYaw(_dir.x, _dir.z);
      wantPitch = Math.atan2(_dir.y, Math.hypot(_dir.x, _dir.z));
    } else if (this.moveDir.lengthSq() > 0.1) wantYaw = dirToYaw(this.moveDir.x, this.moveDir.z);
    else if (this.goal.kind === 'hold') wantYaw = this.aimYaw + Math.sin(g.time * 0.5 + this.id) * 0.012;
    const turn = lerp(4.5, 11, this.skill) * dt;
    this.aimYaw += clamp(angleDelta(this.aimYaw, wantYaw), -turn, turn);
    this.aimPitch += clamp(wantPitch - this.aimPitch, -turn, turn);

    // ---- trigger
    let fire = this.wantFire;
    if (fire && t) {
      // only shoot when the muzzle is actually close to on-target
      this.motor.eye(_a);
      t.motor.center(_b);
      const yawErr = Math.abs(angleDelta(this.aimYaw, dirToYaw(_b.x - _a.x, _b.z - _a.z)));
      if (yawErr > 0.16) fire = false;
    }
    this.motor.eye(_a);
    _dir.set(0, 0, -1).applyEuler(_e.set(this.aimPitch, this.aimYaw, 0, 'YXZ'));
    const pressed = fire && !this.firePressed;
    g.combat.update(this, dt, fire, this.weapon && !this.weapon.def.auto ? fire : pressed, _a, _dir);
    this.firePressed = fire;
    if (this.weapon && !this.weapon.def.auto) this.wantFire = false;

    this.stepMotor(dt);
  }
}

