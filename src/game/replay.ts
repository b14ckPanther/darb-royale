import * as THREE from 'three';
import type { Game } from './game';
import type { Combatant } from '../entities/combatant';
import type { PoseInput } from '../entities/character';
import { WEAPONS, weaponModel, type WeaponId } from './weapons';
import { audio } from '../audio/audio';
import { angleDelta, clamp, damp, lerp } from '../core/math';
import { Vehicle } from '../entities/vehicle';

const RATE = 30; // snapshots per second
const SECONDS = 7;
const FRAMES = RATE * SECONDS;
const STRIDE = 12; // per combatant: x y z aimYaw aimPitch moveYaw speed aim flags weapon recoil vy
const CAR_BASE = 8; // x y z qx qy qz qw visible
const CAR_STRIDE = CAR_BASE + Vehicle.RECORD; // ... then what the wheels and lamps were doing
const IDS = Object.keys(WEAPONS) as WeaponId[];
const F_GROUND = 1, F_CROUCH = 2, F_ARMED = 4, F_ALIVE = 8, F_SPRINT = 16, F_SWIM = 32, F_SEATED = 64, F_DROP = 128;

interface ShotRec { t: number; shooter: number; from: THREE.Vector3; to: THREE.Vector3; weapon: WeaponId }

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _look = new THREE.Vector3();
const _carQ = new THREE.Quaternion();

/**
 * Final-elimination replay. While the match runs, a short ring buffer records every combatant's pose and every
 * shot. When the match is decided, the last seconds are played back from a cinematic camera, slowing down at
 * the moment of the elimination, before the results screen appears.
 */
export class Replay {
  active = false;
  private count = 0; // combatants per frame
  private data = new Float32Array(0);
  /** The car per frame: position, rotation, and whether it was there to be seen (it can be destroyed mid-recording). */
  private car = new Float32Array(FRAMES * CAR_STRIDE);
  private times = new Float64Array(FRAMES);
  private head = 0; // next write index
  private size = 0;
  private acc = 0;
  private shots: ShotRec[] = [];
  private lastKill: { t: number; victim: number; attacker: number; pos: THREE.Vector3 } | null = null;
  // playback
  private t = 0;
  private tEnd = 0;
  private tKill = 0;
  private shotI = 0;
  /** Who the replay is about (set while it plays). */
  victim: Combatant | null = null;
  private killer: Combatant | null = null;
  private done: (() => void) | null = null;
  private temp: { c: Combatant; model: THREE.Object3D }[] = [];
  private pose: PoseInput = {
    dt: 0, speed: 0, moveYaw: 0, aimYaw: 0, aimPitch: 0, grounded: true, swimming: false, crouch: false, sprint: false,
    armed: false, aim: 0, seated: false, dropping: false, vy: 0, recoil: 0, firstPerson: false, reloadT: 0, healing: false,
  };
  private wasSeated = new Uint8Array(64);
  private camPos = new THREE.Vector3();
  private camMode: 'shoulder' | 'victim' = 'shoulder';
  private dissolved = false;
  private overlay: HTMLElement;
  private label: HTMLElement;
  private skip = false;
  private orbit = 0;

  constructor(private g: Game) {
    g.events.on('shot', ({ shooter, weapon, from, to }) => {
      if (this.active) return;
      this.shots.push({ t: g.time, shooter: g.combatants.indexOf(shooter), from: from.clone(), to: to.clone(), weapon: weapon.def.id });
      if (this.shots.length > 400) this.shots.splice(0, 100);
    });
    g.events.on('kill', ({ victim, attacker, pos }) => {
      if (this.active) return;
      // Once the player has been eliminated, that is the kill to show; rivals who go on fighting during the
      // moments before the replay starts must not replace it.
      if (this.lastKill && g.combatants[this.lastKill.victim]?.isPlayer) return;
      this.lastKill = { t: g.time, victim: g.combatants.indexOf(victim), attacker: attacker ? g.combatants.indexOf(attacker) : -1, pos: pos.clone() };
    });
    this.overlay = document.createElement('div');
    this.overlay.className = 'replay';
    this.overlay.innerHTML = '<div class="lb top"></div><div class="lb bottom"></div><div class="tag"><b>Final elimination</b><span></span></div><div class="skip">Press any key to skip</div>';
    this.label = this.overlay.querySelector('span')!;
    document.getElementById('ui')!.appendChild(this.overlay);
    const skip = () => { if (this.active && this.t > this.tKill - 2.6) this.skip = true; };
    window.addEventListener('keydown', skip);
    window.addEventListener('pointerdown', skip);
  }

  reset() {
    this.size = 0;
    this.head = 0;
    this.shots.length = 0;
    this.lastKill = null;
  }

  /** Call once per rendered frame while the match is being played. */
  record(dt: number) {
    const g = this.g;
    this.acc += dt;
    if (this.acc < 1 / RATE) return;
    this.acc = 0;
    const n = g.combatants.length;
    if (n !== this.count) {
      this.count = n;
      this.data = new Float32Array(FRAMES * n * STRIDE);
      this.size = 0;
      this.head = 0;
    }
    const f = this.head;
    this.times[f] = g.time;
    let o = f * n * STRIDE;
    for (const c of g.combatants) {
      const m = c.motor;
      const d = this.data;
      d[o] = c.renderPos.x; d[o + 1] = c.renderPos.y; d[o + 2] = c.renderPos.z;
      d[o + 3] = c.aimYaw; d[o + 4] = c.aimPitch; d[o + 5] = c.moveYaw;
      d[o + 6] = m.horizontalSpeed();
      d[o + 7] = Math.max(c.aimAmount, c.aimHold > 0 ? 1 : 0);
      d[o + 8] = (m.grounded ? F_GROUND : 0) | (m.crouched ? F_CROUCH : 0) | (c.armed ? F_ARMED : 0) | (c.alive ? F_ALIVE : 0)
        | (c.sprinting ? F_SPRINT : 0) | (m.swimming ? F_SWIM : 0) | (c.seated ? F_SEATED : 0) | (c.dropping ? F_DROP : 0);
      d[o + 9] = c.weapon ? IDS.indexOf(c.weapon.def.id) : -1;
      d[o + 10] = c.recoil;
      d[o + 11] = m.vel.y;
      o += STRIDE;
    }
    const v = g.vehicle;
    if (v) {
      const r = v.root;
      this.car.set([r.position.x, r.position.y, r.position.z, r.quaternion.x, r.quaternion.y, r.quaternion.z, r.quaternion.w, r.visible && !v.destroyed ? 1 : 0], f * CAR_STRIDE);
      v.record(this.car, f * CAR_STRIDE + CAR_BASE);
    }
    this.head = (f + 1) % FRAMES;
    this.size = Math.min(FRAMES, this.size + 1);
  }

  /** Is there a recorded elimination recent enough to show? */
  available(): boolean {
    const k = this.lastKill;
    return !!k && this.size > RATE * 2 && this.g.time - k.t < 4.5 && k.victim >= 0;
  }

  play(done: () => void) {
    const g = this.g;
    const k = this.lastKill!;
    this.active = true;
    this.done = done;
    this.skip = false;
    this.dissolved = false;
    this.tKill = k.t;
    const oldest = this.times[(this.head - this.size + FRAMES) % FRAMES];
    this.t = Math.max(oldest + 0.05, k.t - 3.4);
    this.tEnd = k.t + 1.25;
    this.victim = g.combatants[k.victim];
    this.killer = k.attacker >= 0 ? g.combatants[k.attacker] : null;
    this.shotI = this.shots.findIndex((s) => s.t >= this.t);
    if (this.shotI < 0) this.shotI = this.shots.length;
    (this.victim as any).showArmor?.();
    this.label.textContent = this.killer ? `${this.killer.name}  ▸  ${this.victim.name}` : `${this.victim.name} lost to the zone`;
    this.overlay.classList.add('on');
    g.loot.setVisible(false);
    // everyone back on stage, with the weapon they held at the time
    const first = this.frameAt(this.t).i0;
    g.combatants.forEach((c, ci) => {
      const o = (first * this.count + ci) * STRIDE;
      const alive = (this.data[o + 8] & F_ALIVE) !== 0;
      c.rig.setDissolve(0);
      c.rig.setVisible(alive);
      c.rig.lodFar = false;
      c.rig.snap(this.data[o + 5]); // start from the recorded pose, not a blend out of whatever the rig was doing
      c.usePose.hide(); // the recording has no item use: put any prop away
      c.showPack(c.alive ? c.pack : c.packAtDeath); // the eliminated wear the backpack they dropped again
      this.wasSeated[ci] = (this.data[o + 8] & F_SEATED) !== 0 ? 1 : 0;
      const wi = this.data[o + 9];
      if (alive && wi >= 0 && !c.weapon) {
        const id = IDS[wi];
        const model = weaponModel(id);
        c.rig.weaponMount.add(model);
        c.rig.setHold(WEAPONS[id].hold, WEAPONS[id].muzzle);
        this.temp.push({ c, model });
      }
    });
    // camera plan, judged at the moment of the elimination
    const kf = this.frameAt(k.t - 0.05).i0;
    const vp = this.posAt(kf, k.victim, _a).clone();
    this.camMode = 'victim';
    if (this.killer) {
      const kp = this.posAt(kf, k.attacker, _b).clone();
      const dist = kp.distanceTo(vp);
      if (dist < 26 && dist > 1.5) {
        const dir = _c.subVectors(vp, kp).setY(0).normalize();
        const cam = kp.clone().addScaledVector(dir, -2.7).add(new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(1.3));
        cam.y += 1.95;
        if (g.physics.lineClear(cam, vp.clone().setY(vp.y + 1.1)) && g.physics.lineClear(cam, kp.clone().setY(kp.y + 1.5))) this.camMode = 'shoulder';
      }
    }
    this.orbit = this.killer ? Math.atan2(this.posAt(kf, k.attacker, _b).x - vp.x, _b.z - vp.z) + 0.75 : g.cam.yaw;
    this.camPos.set(0, -999, 0);
    audio.setDropWind(0);
    audio.setHeartbeat(0);
  }

  private frameAt(t: number): { i0: number; i1: number; f: number } {
    // newest frame is head-1; walk back until its time is <= t
    let newest = (this.head - 1 + FRAMES) % FRAMES;
    let i1 = newest, i0 = newest;
    for (let k = 0; k < this.size; k++) {
      const i = (newest - k + FRAMES) % FRAMES;
      if (this.times[i] <= t) { i0 = i; i1 = k === 0 ? i : (i + 1) % FRAMES; break; }
      i0 = i; i1 = i;
    }
    const span = this.times[i1] - this.times[i0];
    return { i0, i1, f: span > 1e-5 ? clamp((t - this.times[i0]) / span, 0, 1) : 0 };
  }

  private posAt(frame: number, ci: number, out: THREE.Vector3) {
    const o = (frame * this.count + ci) * STRIDE;
    return out.set(this.data[o], this.data[o + 1], this.data[o + 2]);
  }

  /** Advance the playback. Called by the game loop instead of the normal simulation while active. */
  update(dt: number) {
    const g = this.g;
    const cam = g.engine.camera;
    // slow motion around the elimination
    const near = this.t > this.tKill - 0.5 && this.t < this.tKill + 0.4;
    const speed = near ? 0.22 : 1;
    this.t += dt * speed;
    const { i0, i1, f } = this.frameAt(this.t);
    const d = this.data;
    const p = this.pose;
    g.combatants.forEach((c, ci) => {
      const a = (i0 * this.count + ci) * STRIDE, b = (i1 * this.count + ci) * STRIDE;
      const flags = d[a + 8];
      const alive = (flags & F_ALIVE) !== 0;
      if (!alive && c !== this.victim) { if (c.rig.root.visible) c.rig.setVisible(false); return; }
      c.renderPos.set(lerp(d[a], d[b], f), lerp(d[a + 1], d[b + 1], f), lerp(d[a + 2], d[b + 2], f));
      c.rig.root.position.copy(c.renderPos);
      p.dt = dt * speed;
      p.speed = lerp(d[a + 6], d[b + 6], f);
      p.aimYaw = d[a + 3] + angleDelta(d[a + 3], d[b + 3]) * f;
      p.aimPitch = lerp(d[a + 4], d[b + 4], f);
      p.moveYaw = d[a + 5] + angleDelta(d[a + 5], d[b + 5]) * f;
      p.aim = lerp(d[a + 7], d[b + 7], f);
      p.grounded = (flags & F_GROUND) !== 0;
      p.crouch = (flags & F_CROUCH) !== 0;
      p.armed = (flags & F_ARMED) !== 0 || (d[a + 9] >= 0 && c === this.victim);
      p.sprint = (flags & F_SPRINT) !== 0;
      p.swimming = (flags & F_SWIM) !== 0;
      p.seated = (flags & F_SEATED) !== 0;
      // getting into or out of the car is a cut, not a blend (the live game snaps the rig when it teleports the body)
      if (this.wasSeated[ci] !== (p.seated ? 1 : 0)) { this.wasSeated[ci] = p.seated ? 1 : 0; c.rig.snap(p.moveYaw); }
      p.dropping = (flags & F_DROP) !== 0;
      p.recoil = d[a + 10];
      p.vy = d[a + 11];
      c.rig.update(p);
    });
    // The car is put back exactly as it was at this moment of the recording - where it stood and whether it was
    // still there. (It used to be skipped once destroyed, so a driver recorded in it was replayed sitting in thin air.)
    const v = g.vehicle;
    if (v) {
      const o = i0 * CAR_STRIDE, o1 = i1 * CAR_STRIDE, c = this.car;
      v.root.visible = c[o + 7] > 0.5;
      v.root.position.set(lerp(c[o], c[o1], f), lerp(c[o + 1], c[o1 + 1], f), lerp(c[o + 2], c[o1 + 2], f));
      v.root.quaternion.set(c[o + 3], c[o + 4], c[o + 5], c[o + 6]).slerp(_carQ.set(c[o1 + 3], c[o1 + 4], c[o1 + 5], c[o1 + 6]), f);
      // its wheels roll and steer and its lamps are lit as they were
      v.showRecorded(c, o + CAR_BASE, o1 + CAR_BASE, f, dt * speed);
      // anyone recorded in the seat sits in the car as replayed, turned the way it is turned, hands on the wheel
      g.combatants.forEach((cb, ci) => {
        if ((d[(i0 * this.count + ci) * STRIDE + 8] & F_SEATED) === 0 || !cb.rig.root.visible) return;
        cb.renderPos.copy(v.seatWorld(_a));
        v.seatRig(cb, (d[(i0 * this.count + ci) * STRIDE + 8] & F_ALIVE) !== 0);
      });
    }
    // shots that happen in this slice of time
    while (this.shotI < this.shots.length && this.shots[this.shotI].t <= this.t) {
      const s = this.shots[this.shotI++];
      const def = WEAPONS[s.weapon];
      const shooter = g.combatants[s.shooter];
      const from = shooter ? shooter.rig.muzzle : s.from;
      g.fx.tracer(from, s.to, def.color, s.weapon === 'lance' ? 0.16 : 0.08, near ? 0.5 : 0.14);
      g.fx.muzzleFlash(from, _a.subVectors(s.to, from).normalize(), def.color, 0.6, true);
      g.fx.impact(s.to, _b.set(0, 1, 0), def.color, 0.7);
      audio.play(def.sound, { position: from, volume: 0.9, pitch: near ? 0.72 : 1 });
    }
    // the elimination itself
    const vic = this.victim!;
    if (this.t >= this.tKill) {
      if (!this.dissolved) {
        this.dissolved = true;
        g.fx.dissolve(vic.renderPos, 1.75);
        audio.play('dissolve', { position: vic.renderPos });
        audio.play('kill_confirm', { volume: 0.8 });
      }
      vic.rig.setDissolve(clamp((this.t - this.tKill) / 0.9, 0, 1));
      if (this.t - this.tKill > 0.45) (vic as any).hideArmor?.();
      if (this.t - this.tKill > 0.92) vic.rig.setVisible(false);
    }
    // camera
    const vp = _a.copy(vic.renderPos);
    if (this.camMode === 'shoulder' && this.killer) {
      const kp = _b.copy(this.killer.renderPos);
      const dir = _c.subVectors(vp, kp).setY(0);
      if (dir.lengthSq() > 0.01) dir.normalize();
      const want = kp.clone().addScaledVector(dir, -2.7);
      want.x += -dir.z * 1.3; want.z += dir.x * 1.3; want.y += 1.95;
      if (this.camPos.y < -900) this.camPos.copy(want);
      this.camPos.lerp(want, 1 - Math.exp(-5 * dt));
      _look.copy(kp).lerp(vp, 0.72);
      _look.y += 1.15;
    } else {
      this.orbit += dt * 0.25;
      const r = 5.2;
      const want = vp.clone();
      want.x += Math.sin(this.orbit) * r; want.z += Math.cos(this.orbit) * r; want.y += 2.3;
      if (this.camPos.y < -900) this.camPos.copy(want);
      this.camPos.lerp(want, 1 - Math.exp(-4 * dt));
      _look.copy(vp);
      _look.y += 1.05;
    }
    cam.position.copy(this.camPos);
    cam.lookAt(_look);
    const fov = near ? 38 : 48;
    cam.fov = damp(cam.fov, fov, 5, dt);
    cam.updateProjectionMatrix();
    cam.getWorldDirection(g.cam.forward);
    audio.setListener(cam.position, g.cam.forward, cam.up);
    if (this.t >= this.tEnd || this.skip) this.finish();
  }

  private finish() {
    const g = this.g;
    this.active = false;
    this.overlay.classList.remove('on');
    g.loot.setVisible(true);
    for (const t of this.temp) { t.model.removeFromParent(); t.c.refreshWeaponModel(); }
    for (const c of g.combatants) c.showPack(c.pack);
    this.temp.length = 0;
    // the car goes back to what it is now (the replay may have shown it before it was destroyed)
    if (g.vehicle) g.vehicle.root.visible = !g.vehicle.destroyed;
    for (const c of g.combatants) {
      c.rig.root.quaternion.identity();
      c.rig.root.rotation.y = c.rig.yaw + Math.PI;
      c.rig.setVisible(c.alive);
      c.rig.setDissolve(c.alive ? 0 : 1);
      if (c.alive) { c.renderPos.copy(c.pos); c.rig.root.position.copy(c.pos); }
    }
    const done = this.done;
    this.done = null;
    done?.();
  }
}
