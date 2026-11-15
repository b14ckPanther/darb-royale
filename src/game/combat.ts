import * as THREE from 'three';
import type { Game } from './game';
import type { Combatant } from '../entities/combatant';
import { FILTER, type RayHit } from '../physics/physics';
import { damageAt, type WeaponInst } from './weapons';
import type { KillCause } from './events';
import { clamp, lerp } from '../core/math';
import { HEALS, healResult, healUsable, type HealId } from './items';
import { ITEMS } from '../config/tuning';

const _o = new THREE.Vector3(), _d = new THREE.Vector3(), _aim = new THREE.Vector3(), _r = new THREE.Vector3(), _u = new THREE.Vector3();
const _n = new THREE.Vector3(), _p = new THREE.Vector3(), _e = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

interface Projectile {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  owner: Combatant;
  weapon: WeaponInst;
  life: number;
  mesh: THREE.Mesh;
}

/** Shooting, damage and the timers around them (reload, swap, heal). Shared by the player and bots. */
export class Combat {
  private projectiles: Projectile[] = [];
  private projGeo = new THREE.SphereGeometry(0.14, 10, 8);

  constructor(private game: Game) {}

  /** The one shot raycast everything uses: through the Rapier world, blocked by any collider. */
  shotRay(origin: THREE.Vector3, dir: THREE.Vector3, max: number, shooter?: Combatant | null): RayHit | null {
    const veh = shooter?.vehicle;
    return this.game.physics.castRay(origin, dir, max, FILTER.shot, shooter?.motor.collider ?? null, veh ? veh.body : null);
  }

  /** Current cone half-angle for a combatant's weapon. */
  spread(c: Combatant): number {
    const w = c.weapon;
    if (!w) return 0.03;
    const d = w.def;
    const m = c.motor;
    const moving = clamp(m.horizontalSpeed() / 7, 0, 1);
    let s = lerp(d.spreadHip, d.spreadAim, c.aimAmount);
    s += d.spreadMove * moving * (1 - c.aimAmount * 0.5);
    if (!m.grounded && !m.swimming) s += 0.03;
    if (m.crouched) s *= 0.72;
    return s + c.bloom;
  }

  /** Advance weapon timers. `fire` = trigger held, `firePressed` = trigger edge. Returns true if a shot was fired. */
  update(c: Combatant, dt: number, fire: boolean, firePressed: boolean, origin: THREE.Vector3, dir: THREE.Vector3): boolean {
    const g = this.game;
    c.cooldown = Math.max(0, c.cooldown - dt);
    c.swapLeft = Math.max(0, c.swapLeft - dt);
    c.aimHold = Math.max(0, c.aimHold - dt);
    c.recoil = Math.max(0, c.recoil - dt * 7);
    const w = c.weapon;
    if (w) c.bloom = Math.max(0, c.bloom - w.def.bloomRecover * dt);

    // item use: shooting or sprinting breaks it off (nothing is consumed); otherwise it runs to the end
    if (c.useItem) {
      const shoots = !!w && (fire || firePressed);
      if (shoots || c.input.sprint || !c.alive) c.cancelUse();
      else {
        c.useLeft -= dt;
        if (c.useLeft <= 0) this.finishUse(c);
        return false;
      }
    }
    // reload
    if (c.reloadLeft > 0 && w) {
      c.reloadLeft -= dt;
      c.reloadT = clamp(1 - c.reloadLeft / c.reloadDur, 0.001, 1);
      if (c.reloadLeft <= 0) {
        const need = w.def.mag - w.mag;
        const take = Math.min(need, c.ammo[w.def.ammoType]);
        w.mag += take;
        c.ammo[w.def.ammoType] -= take;
        c.reloadT = 0;
        g.events.emit('reload', { who: c, phase: 'end' });
      }
      return false;
    }
    if (!w || !c.alive || c.swapLeft > 0) return false;
    const wants = w.def.auto ? fire : firePressed;
    if (!wants || c.cooldown > 0) return false;
    if (w.mag <= 0) {
      if (c.ammo[w.def.ammoType] > 0) this.startReload(c);
      else if (firePressed) g.events.emit('dryFire', { who: c });
      return false;
    }
    this.fire(c, w, origin, dir);
    return true;
  }

  startReload(c: Combatant): boolean {
    if (!c.canReload()) return false;
    const w = c.weapon!;
    c.reloadDur = c.reloadLeft = w.def.reload;
    c.reloadT = 0.001;
    this.game.events.emit('reload', { who: c, phase: 'start' });
    return true;
  }

  /** Why a healing item cannot be used right now, or null when it can. */
  useBlocked(c: Combatant, id: HealId): string | null {
    if (!c.alive) return 'Eliminated';
    if (c.items[id] <= 0) return `No ${HEALS[id].name.toLowerCase()}`;
    if (!healUsable(id, c.hp)) return HEALS[id].cap >= c.maxHp ? 'Health is full' : `${HEALS[id].name} only heals up to ${HEALS[id].cap}`;
    if (c.seated || c.vehicle) return 'Not while driving';
    if (c.dropping) return 'Not during the drop';
    if (c.motor.swimming) return 'Not while swimming';
    return null;
  }

  /**
   * Begin using a healing item. The use takes the item's time, slows movement, and is broken off by shooting,
   * sprinting, switching or picking up a weapon, getting in the car, or being eliminated. The item is consumed and
   * the health restored only when the use completes (see finishUse).
   */
  startUse(c: Combatant, id: HealId): boolean {
    if (c.useItem === id || this.useBlocked(c, id)) return false;
    if (c.useItem) c.cancelUse();
    c.reloadLeft = 0;
    c.reloadT = 0;
    c.useItem = id;
    c.useDur = c.useLeft = HEALS[id].time;
    c.healing = true;
    c.motor.speedScale = ITEMS.useMoveScale;
    this.game.events.emit('heal', { who: c, phase: 'start', item: id });
    return true;
  }

  /** Break off a use (the item is kept). */
  cancelUse(c: Combatant): boolean {
    return c.cancelUse() !== null;
  }

  private finishUse(c: Combatant) {
    const id = c.useItem!;
    c.useItem = null;
    c.useLeft = 0;
    c.healing = false;
    c.motor.speedScale = 1;
    c.items[id] = Math.max(0, c.items[id] - 1);
    const before = c.hp;
    c.hp = healResult(id, c.hp);
    this.game.events.emit('heal', { who: c, phase: 'end', item: id, healed: c.hp - before });
  }

  private fire(c: Combatant, w: WeaponInst, origin: THREE.Vector3, dir: THREE.Vector3) {
    const g = this.game;
    const d = w.def;
    w.mag--;
    c.cooldown = 60 / d.rpm;
    c.shotsFired++;
    c.aimHold = 0.9;
    c.recoil = 1;
    const spread = this.spread(c);
    c.bloom = Math.min(d.bloomMax, c.bloom + d.bloom);

    // basis around the aim direction for the spread cone
    _aim.copy(dir).normalize();
    _r.crossVectors(_aim, UP);
    if (_r.lengthSq() < 1e-6) _r.set(1, 0, 0);
    _r.normalize();
    _u.crossVectors(_r, _aim);

    const muzzle = c.rig.muzzle;
    const muzzleDir = _n.copy(_aim);
    g.fx.muzzleFlash(muzzle, muzzleDir, d.color, d.id === 'lance' ? 0.9 : d.id === 'scatter' ? 0.8 : 0.5, c.distToCam < 60);

    if (d.projectile) {
      const mesh = new THREE.Mesh(this.projGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(d.color).multiplyScalar(4), toneMapped: false }));
      mesh.name = 'fx:projectile';
      g.engine.scene.add(mesh);
      // launch from the eye line so it cannot start inside cover, but draw from the muzzle
      const start = origin.clone().addScaledVector(_aim, 0.6);
      this.projectiles.push({ pos: start, vel: _aim.clone().multiplyScalar(d.projectile.speed), owner: c, weapon: w, life: 5, mesh });
      g.events.emit('shot', { shooter: c, weapon: w, from: muzzle.clone(), to: start });
      return;
    }

    let anyHit = false;
    for (let i = 0; i < d.pellets; i++) {
      // uniform disc sample
      const a = g.rng.next() * Math.PI * 2;
      const rad = Math.sqrt(g.rng.next()) * spread;
      _d.copy(_aim).addScaledVector(_r, Math.cos(a) * rad).addScaledVector(_u, Math.sin(a) * rad).normalize();
      const hit = this.shotRay(origin, _d, d.range, c);
      const end = hit ? hit.point : _e.copy(origin).addScaledVector(_d, d.range);
      if (c.distToCam < 140 || c.isPlayer) g.fx.tracer(muzzle, end, d.color, d.id === 'lance' ? 0.16 : d.id === 'scatter' ? 0.05 : 0.07, d.id === 'lance' ? 0.3 : 0.1);
      if (hit) {
        const victim = hit.info?.entity as Combatant | undefined;
        if (victim && (victim as any).motor && victim.alive) {
          const head = hit.point.y > victim.pos.y + (victim.motor.crouched ? 0.86 : 1.42);
          const dmg = damageAt(w, hit.dist) * (head ? d.headMult : 1);
          this.damage(victim, dmg, c, { head, pos: hit.point, cause: 'weapon', weapon: d.name, dir: _d });
          anyHit = true;
        } else if (hit.info?.entity && (hit.info.entity as any).takeHit) {
          (hit.info.entity as any).takeHit(damageAt(w, hit.dist), c, hit.point);
          g.fx.impact(hit.point, hit.normal, d.color, 0.9);
        } else {
          if (i < 4 || d.pellets === 1) g.fx.impact(hit.point, hit.normal, d.color, d.id === 'lance' ? 1.8 : 0.8);
          const solid = hit.info?.solid;
          if (solid?.destructible && !solid.destroyed) g.damageProp(solid, damageAt(w, hit.dist), hit.point);
          if (i === 0) g.onImpact(hit.point, hit.info?.surface ?? 'concrete');
        }
      }
      if (i === 0) g.events.emit('shot', { shooter: c, weapon: w, from: muzzle.clone(), to: end.clone() });
    }
    if (anyHit) c.shotsHit++;
  }

  /** Apply damage: armor soaks first, then health. Emits damage / kill events. */
  damage(victim: Combatant, amount: number, attacker: Combatant | null, o: { head?: boolean; pos?: THREE.Vector3; cause: KillCause; weapon?: string; dir?: THREE.Vector3 }) {
    if (!victim.alive || amount <= 0) return;
    const g = this.game;
    if (g.invulnerable && victim.isPlayer) return;
    const hadArmor = victim.armor > 0;
    let left = amount;
    if (victim.armor > 0 && o.cause !== 'zone' && o.cause !== 'water') {
      const soak = Math.min(victim.armor, left);
      victim.armor -= soak;
      left -= soak;
    }
    victim.hp -= left;
    victim.lastDamageT = g.time;
    if (attacker && attacker !== victim) {
      victim.lastAttacker = attacker;
      attacker.damageDealt += amount;
    }
    const pos = o.pos ? o.pos.clone() : victim.motor.center(_p).clone();
    const killed = victim.hp <= 0;
    if (o.dir && o.pos) g.fx.hit(o.pos, o.dir, hadArmor, killed ? 1.6 : 1);
    g.events.emit('damage', { victim, attacker, amount, head: !!o.head, armor: hadArmor, armorBroke: hadArmor && victim.armor <= 0, killed, pos, cause: o.cause });
    if (killed) {
      victim.hp = 0;
      victim.alive = false;
      const credit = attacker && attacker !== victim ? attacker : victim.lastAttacker && g.time - victim.lastDamageT < 8 ? victim.lastAttacker : null;
      if (credit && credit !== victim) credit.kills++;
      g.events.emit('kill', { victim, attacker: credit, weapon: o.weapon ?? o.cause, head: !!o.head, cause: o.cause, pos });
    }
  }

  /** Splash damage with line of sight from the blast point. */
  explode(pos: THREE.Vector3, radius: number, maxDamage: number, owner: Combatant | null, weapon: string) {
    const g = this.game;
    g.fx.explosion(pos, 0xffa23a, radius);
    g.events.emit('explosion', { pos: pos.clone(), radius });
    for (const c of g.combatants) {
      if (!c.alive) continue;
      const center = c.motor.center(_p);
      const dist = center.distanceTo(pos);
      if (dist > radius) continue;
      if (dist > 0.6 && !g.physics.lineClear(pos, center, FILTER.sight)) continue;
      const f = 1 - clamp(dist / radius, 0, 1) * 0.75;
      this.damage(c, maxDamage * f * (c === owner ? 0.5 : 1), owner, { cause: 'explosion', weapon, pos: center.clone(), dir: _d.subVectors(center, pos).normalize() });
    }
    g.damagePropsInRadius(pos, radius, maxDamage * 2);
  }

  updateProjectiles(dt: number) {
    const g = this.game;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      const spec = p.weapon.def.projectile!;
      p.vel.y -= spec.gravity * dt;
      const step = p.vel.length() * dt;
      _d.copy(p.vel).normalize();
      const hit = this.shotRay(p.pos, _d, step + spec.radius, p.owner);
      p.life -= dt;
      if (hit || p.life <= 0) {
        const at = hit ? hit.point.clone().addScaledVector(hit.normal, 0.1) : p.pos.clone();
        this.explode(at, spec.splash, p.weapon.def.damage * (p.weapon.gilded ? 1.15 : 1), p.owner, p.weapon.def.name);
        p.mesh.removeFromParent();
        (p.mesh.material as THREE.Material).dispose();
        this.projectiles.splice(i, 1);
        continue;
      }
      p.pos.addScaledVector(p.vel, dt);
      p.mesh.position.copy(p.pos);
      g.fx.mote(p.pos, p.weapon.def.color, 0.16, 0.4, 0.1);
      g.fx.mote(p.pos, 0xfff0c0, 0.08, 0.25, 0.05);
    }
  }

  reset() {
    for (const p of this.projectiles) p.mesh.removeFromParent();
    this.projectiles.length = 0;
  }
}

