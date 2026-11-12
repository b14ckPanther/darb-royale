import * as THREE from 'three';
import type { Game } from './game';
import { Bot, type Persona } from '../entities/bot';
import type { Combatant } from '../entities/combatant';
import { audio } from '../audio/audio';
import { MOVE } from '../config/tuning';
import { clamp, damp } from '../core/math';

export interface MatchStats {
  result: 'victory' | 'defeat';
  place: number;
  total: number;
  kills: number;
  damage: number;
  accuracy: number;
  headshots: number;
  time: number;
  distance: number;
  killedBy: string;
  zoneBuilding: string;
}

const DROP_FALL = 34;
const DROP_GLIDE = 8.5;
const DROP_STEER = 2.7;
const _v = new THREE.Vector3();

/** Owns the match loop: bots, drop-in, zone pressure, win/lose and restart. */
export class Match {
  bots: Bot[] = [];
  elapsed = 0;
  headshots = 0;
  distance = 0;
  killedBy = '';
  ended = false;
  stats: MatchStats | null = null;
  private endTimer = -1;
  private pendingResult: 'victory' | 'defeat' | null = null;
  private zoneTick = 0;
  private placeAtDeath = 0;
  private lastPlayerPos = new THREE.Vector3();
  private orbitT = 0;
  private dropT = 0;
  /** After touchdown the camera eases from looking down to looking ahead (until the player moves the view). */
  private levelOut = 0;
  onEnd: ((s: MatchStats) => void) | null = null;
  onPlay: (() => void) | null = null;

  constructor(private g: Game) {
    g.events.on('damage', ({ victim, attacker, head }) => {
      if (attacker === g.player && victim !== g.player && head) this.headshots++;
      if (victim instanceof Bot && victim.alive) victim.notifyDamaged(attacker, g);
    });
    g.events.on('kill', ({ victim, attacker, cause }) => {
      if (victim === g.player) {
        this.killedBy = cause === 'zone' ? 'the zone' : attacker ? attacker.name : 'the island';
        this.placeAtDeath = g.combatants.filter((c) => c.alive).length + 1;
      }
      if (victim instanceof Bot) victim.hideArmor();
    });
    g.onFixed.push((dt) => this.fixed(dt));
    g.onFrame.push((dt) => this.frame(dt));
  }

  createBots(count = 12) {
    const g = this.g;
    const personas: Persona[] = ['hunter', 'guard', 'marksman', 'scavenger'];
    for (let i = 0; i < count; i++) {
      const b = new Bot(g.physics, g.assets, g.engine.scene, i);
      // a spread of skill: a few sharp ones, most average, a few clumsy
      const skill = clamp(0.2 + (i / (count - 1)) * 0.68 + (g.rng.next() - 0.5) * 0.1, 0.15, 0.92);
      b.configure(skill, personas[i % personas.length]);
      b.thinkT = (i / count) * 0.1;
      b.rig.setVisible(false);
      b.motor.setEnabled(false);
      b.alive = false;
      this.bots.push(b);
      g.combatants.push(b);
    }
  }

  // ---------------------------------------------------------------- menu

  showMenu() {
    const g = this.g;
    g.phase = 'menu';
    g.hud.setVisible(false);
    g.player.rig.setVisible(false);
    g.zone?.hide();
    audio.setMusic('menu', 0.3);
    g.cam.override = (cam, dt) => {
      this.orbitT += dt * 0.045;
      const r = 118, h = 46;
      cam.position.set(Math.sin(this.orbitT) * r, h + Math.sin(this.orbitT * 0.7) * 6, -14 + Math.cos(this.orbitT) * r);
      cam.lookAt(0, 6, -10);
      if (cam.fov !== 50) { cam.fov = 50; cam.updateProjectionMatrix(); }
    };
  }

  // ---------------------------------------------------------------- start

  start() {
    const g = this.g;
    g.sandbox = false;
    g.clearSandbox();
    g.resetWorld();
    this.elapsed = 0;
    this.headshots = 0;
    this.distance = 0;
    this.killedBy = '';
    this.ended = false;
    this.stats = null;
    this.endTimer = -1;
    this.pendingResult = null;
    this.zoneTick = 0;
    this.dropT = 0;
    g.replay.reset();
    g.loot.spawnInitial(g.district.loot);

    // zone closes on a random project building
    const bi = g.rng.int(0, g.district.buildings.length - 1);
    g.zone!.begin(g.district.buildings[bi].center, bi, g.rng);
    const zoneName = g.district.buildings[bi].name;

    // everyone drops in from the night sky
    const heading = g.rng.next() * Math.PI * 2;
    const p = g.player;
    p.resetLoadout();
    const px = Math.cos(heading) * 70, pz = -14 + Math.sin(heading) * 70;
    this.beginDrop(p, px, 168, pz);
    g.cam.override = null;
    g.cam.firstPerson = false;
    g.cam.yaw = Math.atan2(px, pz + 14); // face the island centre
    g.cam.pitch = -0.95;
    g.cam.distScale = 2.3;
    p.aimYaw = g.cam.yaw;
    p.rig.snap(g.cam.yaw);
    this.lastPlayerPos.copy(p.pos);

    // landing spots: farthest-point sampling so nobody lands on top of anyone else
    const open = g.district.openPoints.slice();
    g.rng.shuffle(open);
    const spots: THREE.Vector3[] = [];
    const taken: THREE.Vector3[] = [new THREE.Vector3(px, 0, pz)];
    for (let n = 0; n < this.bots.length; n++) {
      let best = open[0], bd = -1;
      for (const o of open) {
        let d = Infinity;
        for (const t of taken) d = Math.min(d, Math.hypot(t.x - o.x, t.z - o.z));
        d += g.rng.next() * 12;
        if (d > bd) { bd = d; best = o; }
      }
      spots.push(best);
      taken.push(best);
    }
    this.bots.forEach((b, i) => {
      b.resetLoadout();
      b.resetAI();
      const spot = spots[i];
      const a = heading + ((i + 1) / (this.bots.length + 1)) * Math.PI * 2;
      const r = 20 + g.rng.next() * 70;
      // start part of the way towards the landing spot, at staggered heights so landings are spread out
      const sx = (Math.cos(a) * r + spot.x) / 2, sz = (-14 + Math.sin(a) * r + spot.z) / 2;
      this.beginDrop(b, sx, 110 + g.rng.next() * 60, sz);
      b.goal = { kind: 'drop', pos: spot.clone() };
      b.aimYaw = Math.atan2(-(spot.x - sx), -(spot.z - sz));
      b.rig.snap(b.aimYaw);
    });

    g.phase = 'drop';
    g.hud.reset();
    g.hud.setVisible(true);
    audio.reset();
    audio.play('match_start');
    audio.play('drop_deploy');
    audio.setMusic('match', 0.05);
    g.events.emit('announce', { text: 'Drop in', sub: `The zone will close on ${zoneName}`, tone: 'gold' });
    g.events.emit('phase', { phase: 'drop' });
  }

  private beginDrop(c: Combatant, x: number, y: number, z: number) {
    c.teleport(x, y, z, c.aimYaw);
    c.dropping = true;
    c.motor.grounded = false;
    c.motor.maxFall = DROP_FALL;
    c.motor.speedScale = DROP_STEER;
    c.motor.vel.set(0, -DROP_FALL * 0.6, 0);
    c.motor.setEnabled(true);
    c.rig.setVisible(true);
    c.rig.setDissolve(0);
  }

  private land(c: Combatant, speed: number) {
    const g = this.g;
    c.dropping = false;
    c.motor.maxFall = MOVE.terminal;
    c.motor.speedScale = 1;
    g.fx.groundRing(c.pos, 0xffc45e, 0.6, 0.6, 5);
    g.fx.puff(c.pos, 0xffd27a, 18, 3.2, 0.14);
    if (c === g.player) {
      audio.play('drop_land', { intensity: clamp(speed / 12, 0.3, 1) });
      g.cam.land(Math.max(8, speed));
      g.cam.shake(0.45);
      g.cam.distScale = 1;
      this.levelOut = 0.9;
      g.phase = 'play';
      g.events.emit('announce', { text: 'Find a weapon', sub: 'The best loot is inside the project buildings', tone: 'mint' });
      g.events.emit('phase', { phase: 'play' });
      this.onPlay?.();
    } else if (c.distToCam < 60) audio.play('drop_land', { position: c.pos, intensity: 0.5 });
  }

  botLanded(b: Bot, speed: number) {
    this.land(b, speed);
    b.goal = { kind: 'none' };
    b.aimPitch = 0;
  }

  // ---------------------------------------------------------------- per step / frame

  private fixed(dt: number) {
    const g = this.g;
    if (g.phase !== 'drop' && g.phase !== 'play' && g.phase !== 'end') return;
    if (g.sandbox) return;
    // glider deploys near the ground
    for (const c of g.combatants) {
      if (!c.dropping || !c.alive) continue;
      const alt = c.pos.y - g.physics.groundY(c.pos.x, c.pos.z, c.pos.y + 0.5);
      const want = alt < 46 ? DROP_GLIDE : DROP_FALL;
      c.motor.maxFall = damp(c.motor.maxFall, want, 2.2, dt);
      if (c.motor.vel.y < -c.motor.maxFall) c.motor.vel.y = -c.motor.maxFall;
    }
    const p = g.player;
    if (p.dropping && p.alive && (p.motor.grounded || p.motor.swimming)) this.land(p, -p.motor.vel.y);
    for (const b of this.bots) {
      if (!b.alive) continue;
      b.thinkT -= dt;
      if (b.thinkT <= 0) { b.think(g, 0.1); b.thinkT += 0.1; }
      b.fixed(g, dt);
    }
  }

  private frame(dt: number) {
    const g = this.g;
    if (g.sandbox || g.phase === 'menu' || g.phase === 'boot') return;
    const p = g.player;
    const z = g.zone!;
    if (!this.ended) {
      this.elapsed += dt;
      if (p.alive && !p.dropping) {
        this.distance += Math.hypot(p.pos.x - this.lastPlayerPos.x, p.pos.z - this.lastPlayerPos.z);
      }
      this.lastPlayerPos.copy(p.pos);
    }
    if (this.levelOut > 0) {
      this.levelOut -= dt;
      if (Math.abs(g.input.intents.lookY) > 0.002) this.levelOut = 0;
      else g.cam.pitch = damp(g.cam.pitch, -0.1, 5, dt);
    }
    z.update(dt, g.engine.camera.position);
    g.playerOutside = p.alive && !p.dropping && z.outside(p.pos);

    // drop comet trails
    if (g.phase === 'drop' || this.dropT < 30) {
      this.dropT += dt;
      for (const c of g.combatants) {
        if (!c.dropping || !c.alive) continue;
        _v.copy(c.renderPos);
        _v.y += 1.2;
        g.fx.mote(_v, 0xffc45e, c === p ? 0.13 : 0.3, c === p ? 0.5 : 1.4, 0.3);
        if (c !== p) g.fx.mote(_v, 0xfff0c0, 0.2, 0.7, 0.15);
      }
      if (p.dropping) {
        const alt = p.pos.y - g.physics.groundY(p.pos.x, p.pos.z, p.pos.y + 0.5);
        audio.setDropWind(clamp(-p.motor.vel.y / DROP_FALL, 0.15, 1));
        g.cam.distScale = damp(g.cam.distScale, alt < 46 ? 1.5 : 2.3, 2, dt);
      } else audio.setDropWind(0);
    }

    // zone damage, in half-second ticks
    this.zoneTick += dt;
    if (this.zoneTick >= 0.5) {
      this.zoneTick -= 0.5;
      for (const c of g.combatants) {
        if (!c.alive || c.dropping) continue;
        if (z.outside(c.pos)) g.combat.damage(c, z.dps * 0.5, null, { cause: 'zone' });
      }
    }

    // music follows the pressure
    if (!this.ended) {
      const alive = g.combatants.reduce((n, c) => n + (c.alive ? 1 : 0), 0);
      const few = 1 - clamp((alive - 2) / 10, 0, 1);
      const inFight = g.time - p.lastDamageT < 6 || p.aimHold > 0 ? 0.15 : 0;
      audio.setMusic('match', clamp(z.progress() * 0.75 + few * 0.3 + inFight, 0.05, 1));

      // win / lose
      if (this.endTimer < 0) {
        if (!p.alive) { this.pendingResult = 'defeat'; this.endTimer = 1.7; }
        else if (alive <= 1 && g.phase === 'play') { this.pendingResult = 'victory'; this.endTimer = 1.5; }
      } else {
        this.endTimer -= dt;
        if (this.endTimer <= 0) this.finish(this.pendingResult!);
      }
    }
  }

  private finish(result: 'victory' | 'defeat') {
    const g = this.g;
    const p = g.player;
    this.ended = true;
    g.phase = 'end';
    const total = this.bots.length + 1;
    this.stats = {
      result,
      place: result === 'victory' ? 1 : clamp(this.placeAtDeath, 2, total),
      total,
      kills: p.kills,
      damage: Math.round(p.damageDealt),
      accuracy: p.shotsFired ? Math.round((p.shotsHit / p.shotsFired) * 100) : 0,
      headshots: this.headshots,
      time: this.elapsed,
      distance: Math.round(this.distance),
      killedBy: this.killedBy,
      zoneBuilding: g.district.buildings[g.zone!.targetBuilding].name,
    };
    audio.setDropWind(0);
    g.hud.setVisible(false);
    g.input.exitLock();
    if (this.replayEnabled && g.replay.available()) g.replay.play(() => this.showResult(result));
    else this.showResult(result);
  }

  /** Set false to skip the final-elimination replay (tests). */
  replayEnabled = true;

  private showResult(result: 'victory' | 'defeat') {
    const g = this.g;
    const p = g.player;
    audio.play(result === 'victory' ? 'win' : 'lose');
    audio.setMusic(result, 1);
    // slow orbit around where it ended
    const focus = p.pos.clone();
    let a = g.cam.yaw + Math.PI;
    g.cam.override = (cam, dt) => {
      a += dt * 0.12;
      cam.position.set(focus.x + Math.sin(a) * 9, focus.y + 4.2, focus.z + Math.cos(a) * 9);
      cam.lookAt(focus.x, focus.y + 1.2, focus.z);
      if (cam.fov !== 55) { cam.fov = 55; cam.updateProjectionMatrix(); }
    };
    this.onEnd?.(this.stats!);
  }
}
