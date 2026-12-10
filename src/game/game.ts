import * as THREE from 'three';
import { Engine, QUALITIES, type Quality } from '../core/engine';
import { Input, type Intents } from '../core/input';
import { Emitter } from '../core/events';
import { Physics, FILTER, GROUP, RAPIER, type Solid, type Surface } from '../physics/physics';
import { buildDistrict, type District } from '../world/district';
import { hideInstance, restoreInstance } from '../world/kit';
import { Nav } from './nav';
import { Zone } from './zone';
import { Match } from './match';
import { Replay } from './replay';
import type { Bot } from '../entities/bot';
import { Sky } from '../world/sky';
import { Water } from '../world/water';
import { LightPool } from '../world/lights';
import { Weather } from '../world/weather';
import { DistrictFx } from '../world/districtFx';
import { wetUniforms } from '../world/materials';
import { loadCharacterAssets, type CharacterAssets } from '../entities/character';
import { Player } from '../entities/player';
import { Combatant } from '../entities/combatant';
import { CameraRig } from '../entities/camera';
import { Rng } from '../core/math';
import { Fx } from '../fx/fx';
import { Combat } from './combat';
import { LootSystem, type Cache, type LootDrop } from './loot';
import { Hud } from '../ui/hud';
import { installFeedback } from './feedback';
import { audio } from '../audio/audio';
import type { GameEvents } from './events';
import { makeWeapon, AMMO_INFO, type AmmoType } from './weapons';
import { HEALS, HEAL_IDS, bestHeal, type HealId } from './items';
import { WORLD } from '../config/tuning';
import { streetAt, nearestProject } from '../world/dressing';
import { PLAZA } from '../world/layout';
import { PLAZA_NAME, PROJECTS } from '../config/projects';
import { Vehicle, loadCarAssets, CAR_NAME, type CarAssets } from '../entities/vehicle';

export type Phase = 'boot' | 'menu' | 'drop' | 'play' | 'end';

const _eye = new THREE.Vector3(), _dir = new THREE.Vector3(), _aimPoint = new THREE.Vector3(), _o = new THREE.Vector3();
const _v = new THREE.Vector3();

interface Dying { c: Combatant; t: number }

export class Game {
  engine!: Engine;
  input!: Input;
  physics!: Physics;
  district!: District;
  sky!: Sky;
  water!: Water;
  lights!: LightPool;
  weather!: Weather;
  districtFx!: DistrictFx;
  assets!: CharacterAssets;
  player!: Player;
  cam!: CameraRig;
  fx!: Fx;
  combat!: Combat;
  loot!: LootSystem;
  hud!: Hud;
  nav = new Nav();
  match!: Match;
  replay!: Replay;
  /** >1 makes bots less accurate against the human player. */
  botAimHandicap = 1.3;
  /** Scales how long rivals take to open fire on the human player. */
  botReactionScale = 1;
  events = new Emitter<GameEvents>();
  rng = new Rng(20241);
  phase: Phase = 'boot';
  paused = false;
  /** Freeze simulation but keep rendering (screenshot captures). */
  frozen = false;
  /** Everyone who can shoot or be shot. */
  combatants: Combatant[] = [];
  zone: Zone | null = null;
  vehicle: Vehicle | null = null;
  carAssets: CarAssets | null = null;
  invulnerable = false;
  playerOutside = false;
  aliveCount = 1;
  interior = 0;
  rainAmount = 0.55;
  time = 0;
  /** Sandbox: targets respawn, no match rules. */
  sandbox = false;
  private heroLight!: THREE.PointLight;
  private dying: Dying[] = [];
  private respawns: { c: Combatant; t: number; x: number; z: number }[] = [];
  private acc = 0;
  private last = 0;
  /** Simulate without drawing (fast-forward in automated tests). */
  skipRender = false;
  /** Playback speed of the real-time loop (the animation lab's slow motion; 0 = paused). */
  timeScale = 1;
  private running = false;
  private aiming = false;
  private interactTarget: { kind: 'loot'; drop: LootDrop } | { kind: 'cache'; cache: Cache } | { kind: 'vehicle' } | null = null;
  private autoPickTimer = 0;
  /** The inventory screen is up: the mouse is free, movement keys still work, everything else goes to the screen. */
  inventoryOpen = false;
  private fullNoticeId = -1;
  private fullNoticeT = -99;
  readonly worldRoot = new THREE.Group();
  /** Extra per-frame systems (feedback, match, weather...). */
  onFrame: ((dt: number) => void)[] = [];
  /** Extra fixed-step systems (bots, vehicle...). */
  onFixed: ((dt: number) => void)[] = [];
  /** Hook for systems that take over player control (vehicle, drop). Return true to skip on-foot control. */
  controlOverride: ((i: Intents, dt: number) => boolean) | null = null;

  constructor(public canvas: HTMLCanvasElement) {}

  async init(progress: (f: number, note: string) => void, quality: Quality = QUALITIES.high, onlyBuilding: number | null = null) {
    progress(0.05, 'Starting physics…');
    this.physics = await Physics.create();
    this.engine = new Engine(this.canvas, quality);
    this.input = new Input(this.canvas);
    this.engine.scene.add(this.worldRoot);

    progress(0.2, 'Loading your character…');
    [this.assets, this.carAssets] = await Promise.all([
      loadCharacterAssets(),
      loadCarAssets().catch((err) => { console.warn('[vehicle] the car failed to load', err); return null; }),
    ]);

    progress(0.45, 'Building the district…');
    await nextFrame();
    this.district = await buildDistrict({ scene: this.worldRoot, physics: this.physics }, 7, onlyBuilding);
    // one step so the broad phase knows every static collider before the first queries
    this.physics.step();

    progress(0.75, 'Lighting the night…');
    await nextFrame();
    this.sky = new Sky(this.engine.scene, this.engine.renderer, quality.shadowSize);
    this.water = new Water(this.engine.scene, this.sky.moonDir);
    this.lights = new LightPool(this.engine.scene, this.district.lights, quality.lights);
    this.water.setGlows(this.district.lights.filter((l) => l.kind === 'street' && l.pos.z > 88).slice(0, 6).map((l) => l.pos));

    this.districtFx = new DistrictFx(this.engine.scene, this.district.buildings);
    this.weather = new Weather(this.engine.scene);
    this.weather.amount = this.rainAmount;
    this.nav.build(this.physics);
    this.fx = new Fx(this.engine.scene, this.engine.camera);
    this.combat = new Combat(this);
    this.loot = new LootSystem(this);
    this.player = new Player(this.physics, this.assets, this.engine.scene);
    this.combatants.push(this.player);
    this.cam = new CameraRig(this.engine.camera, this.physics);
    // Soft key light that travels with the camera so characters never sink into pure silhouette at night.
    this.heroLight = new THREE.PointLight(0xcfeee2, 5.5, 13, 1.6);
    this.engine.scene.add(this.heroLight);
    this.hud = new Hud(document.getElementById('ui')!, this);
    this.zone = new Zone(this.engine.scene);
    this.zone.onEvent = (type, stage) => this.events.emit('zone', { type, stage });
    installFeedback(this);
    Combatant.onUseCancelled = (c, item) => this.events.emit('heal', { who: c, phase: 'cancel', item });
    this.events.on('kill', ({ victim }) => this.onKill(victim));
    this.match = new Match(this);
    this.match.createBots(12);
    this.replay = new Replay(this);
    if (this.carAssets) {
      this.vehicle = new Vehicle(this, this.carAssets);
      const cs = this.district.carSpawn;
      this.vehicle.setSpawn(cs.x, cs.z, cs.yaw);
      this.controlOverride = (i, dt) => {
        const v = this.player.vehicle as Vehicle | null;
        if (!v || this.phase !== 'play') return false;
        this.aiming = false;
        this.cam.forceFP = false;
        this.hud.setPrompt(Math.abs(v.speed) < 6 ? '<kbd>E</kbd> &nbsp;Get out' : null);
        this.combat.update(this.player, dt, false, false, _o, _dir);
        return v.control(i, dt);
      };
    }
    window.addEventListener('resize', () => { this.fx.setViewport(window.innerHeight); this.weather.setViewport(window.innerHeight); });
    this.fx.setViewport(window.innerHeight);
    this.weather.setViewport(window.innerHeight);
    this.spawnPlayerAt(-30, 0.2, 30, Math.PI);
    progress(1, 'Ready');
  }

  /** Shot raycast used by weapons and by the collision suite. Returns the hit distance. */
  fireRay(origin: THREE.Vector3, dir: THREE.Vector3, max: number): number {
    const hit = this.combat.shotRay(origin, dir, max, null);
    return hit ? hit.dist : Infinity;
  }

  spawnPlayerAt(x: number, y: number, z: number, yaw = 0) {
    this.player.teleport(x, y, z, yaw);
    this.cam.yaw = yaw;
    this.cam.pitch = -0.12;
  }

  onBotLanded(b: Bot, speed: number) {
    this.match.botLanded(b, speed);
  }

  /** Put the world back to its pristine state (match restart). */
  resetWorld() {
    this.loot.reset();
    this.combat.reset();
    this.dying.length = 0;
    this.respawns.length = 0;
    for (const s of this.physics.solids) {
      if (s.destroyed && s.meta.propSet) restoreInstance({ scene: this.worldRoot, physics: this.physics }, this.district.props[s.meta.propSet as keyof District['props']], s);
    }
    this.vehicle?.reset();
    this.setInventory(false, false);
    this.playerOutside = false;
    this.paused = false;
    this.physics.step();
  }

  /**
   * A straight, unobstructed north-south stretch of street at least `len` metres long. `z` is its south end;
   * it runs north (towards -z). Used by the firing range and by tests, so neither depends on where props landed.
   */
  clearLane(len = 70): { x: number; z: number; len: number } {
    const box = new RAPIER.Cuboid(1.6, 0.7, len / 2);
    for (const x of [-48 - 2.6, -48 + 2.6, 48 - 2.6, 48 + 2.6, -48, 48]) {
      for (let z = 72; z - len >= -118; z -= 3) {
        let hit = false;
        this.physics.world.intersectionsWithShape({ x, y: 1.0, z: z - len / 2 }, { x: 0, y: 0, z: 0, w: 1 }, box, () => { hit = true; return false; }, undefined, FILTER.staticAndDyn);
        if (!hit) return { x, z, len };
      }
    }
    return len > 30 ? this.clearLane(len - 8) : { x: -48, z: 60, len: 0 };
  }

  private sandboxTargets: Combatant[] = [];

  clearSandbox() {
    for (const c of this.sandboxTargets) {
      c.dispose();
      const i = this.combatants.indexOf(c);
      if (i >= 0) this.combatants.splice(i, 1);
    }
    this.sandboxTargets.length = 0;
  }

  // ---------------------------------------------------------------- sandbox (phase 2 proving ground)

  startSandbox() {
    this.sandbox = true;
    this.phase = 'play';
    this.clearSandbox();
    this.zone?.hide();
    this.cam.override = null;
    this.player.rig.setVisible(true);
    this.loot.reset();
    this.loot.spawnInitial(this.district.loot);
    const p = this.player;
    p.resetLoadout();
    // The firing range sets up on the longest clear stretch of street (the lots all hold buildings now).
    const lane = this.clearLane(64);
    const lx = lane.x, lz = lane.z;
    this.spawnPlayerAt(lx, 0.1, lz - 2, 0);
    // a small arsenal at the player's feet
    const ids = ['carbine', 'scatter', 'lance'] as const;
    ids.forEach((id, i) => {
      const x = lx - 1.2 + i * 1.2, z = lz - 6;
      this.loot.spawn({ kind: 'weapon', weapon: makeWeapon(id) }, new THREE.Vector3(x, 0.02, z));
      this.loot.spawn({ kind: 'ammo', type: makeWeapon(id).def.ammoType, amount: 120 }, new THREE.Vector3(x, 0.02, z - 1.2));
    });
    this.loot.spawn({ kind: 'heal', id: 'bandage', count: 2 }, new THREE.Vector3(lx - 1.2, 0.02, lz - 8.6));
    this.loot.spawn({ kind: 'heal', id: 'aid', count: 1 }, new THREE.Vector3(lx, 0.02, lz - 8.6));
    this.loot.spawn({ kind: 'heal', id: 'med', count: 1 }, new THREE.Vector3(lx - 2.4, 0.02, lz - 8.6));
    this.loot.spawn({ kind: 'pack', level: 1 }, new THREE.Vector3(lx + 2.4, 0.02, lz - 8.6));
    this.loot.spawn({ kind: 'armor', amount: 50 }, new THREE.Vector3(lx + 1.2, 0.02, lz - 8.6));
    // standing targets at mixed ranges up the street
    const spots: [number, number][] = [[lx - 1.1, lz - 20], [lx + 1.1, lz - 26], [lx - 1.1, lz - 32], [lx + 1.1, lz - 38], [lx - 1.1, lz - 46], [lx + 1.1, lz - 54]];
    spots.forEach(([x, z], i) => {
      const c = new Combatant(this.physics, this.assets, this.engine.scene, GROUP.BOT);
      c.name = `Target ${i + 1}`;
      c.teleport(x, 0.1, z, Math.PI);
      c.armor = i % 2 ? 50 : 0;
      c.giveWeapon(makeWeapon(i % 2 ? 'carbine' : 'scatter'));
      c.aimYaw = 0;
      this.combatants.push(c);
      this.sandboxTargets.push(c);
    });
    this.hud.setVisible(true);
  }

  // ---------------------------------------------------------------- main loop

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const loop = (now: number) => {
      if (!this.running) return;
      requestAnimationFrame(loop);
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      if (this.timeScale > 0) this.frame(dt * this.timeScale);
    };
    requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
  }

  /** Run the simulation forward without rendering. */
  fastForward(seconds: number, dt = 1 / 60) {
    this.skipRender = true;
    for (let t = 0; t < seconds; t += dt) this.frame(dt);
    this.skipRender = false;
  }

  setQuality(q: Quality) {
    this.engine.setQuality(q);
    this.sky.setShadowSize(q.shadowSize);
    this.lights.setCount(q.lights);
  }

  /** One rendered frame. */
  frame(dt: number) {
    const intents = this.input.poll(dt);
    const simulate = !this.paused && !this.frozen;
    this.input.captureTab = (this.phase === 'play' || this.phase === 'drop') && !this.paused;
    if (this.paused && this.inventoryOpen) this.setInventory(false, false);
    const camPos = this.engine.camera.position;
    if (simulate && this.replay.active) {
      // final-elimination replay: the recorded poses drive the rigs, the simulation waits
      this.replay.update(dt);
      this.fx.update(dt);
    } else if (simulate) {
      this.time += dt;
      const p = this.player;
      this.inventoryInput(intents);
      if (intents.mapPressed && (this.phase === 'play' || this.phase === 'drop') && !(p.vehicle && this.input.usingGamepad)) this.hud.bigMap = !this.hud.bigMap;
      const overridden = this.controlOverride ? this.controlOverride(intents, dt) : false;
      if (!overridden) {
        if (intents.viewPressed) this.cam.toggleView();
        this.cam.look(intents.lookX, intents.lookY);
        this.playerControl(intents, dt);
      }

      this.acc += dt;
      const fixed = this.physics.fixedDt;
      let steps = 0;
      while (this.acc >= fixed && steps < 5) {
        this.fixedUpdate(fixed);
        this.acc -= fixed;
        steps++;
      }
      if (steps === 5) this.acc = 0;
      const alpha = this.acc / fixed;

      for (const c of this.combatants) c.interp(alpha);
      const veh = this.vehicle;
      veh?.sync(alpha, dt);
      const driving = !!p.vehicle && !!veh;
      this.cam.update(dt, driving ? {
        // first person: the driver's eyes as the model's seat has them; third person: boom from above the roof line
        pos: this.cam.firstPerson ? veh!.eyeWorld(_eye) : veh!.root.position, crouched: false, speed: 0, grounded: true,
        sprinting: Math.abs(veh!.speed) > 16, swimming: false, collider: null, eye: 0, pivot: 1.55,
      } : {
        pos: p.renderPos, crouched: p.motor.crouched, speed: p.motor.horizontalSpeed(), grounded: p.motor.grounded,
        sprinting: p.sprinting, swimming: p.motor.swimming, collider: p.motor.collider,
      }, this.aiming);
      const fp = this.cam.fpBlend > 0.9;
      for (const c of this.combatants) {
        if (!c.alive && !this.dying.some((d) => d.c === c)) continue;
        c.distToCam = c.renderPos.distanceTo(camPos);
        if (c === p) {
          p.aimAmount = this.cam.aim;
          p.updateVisual(dt, fp, camPos, this.engine.camera.quaternion);
          if (fp && p.weapon?.def.scope && this.cam.aim > 0.7) p.rig.weaponMount.visible = false;
        } else {
          c.rig.lodFar = c.distToCam > 55;
          c.rig.setShadow(c.distToCam < 50);
          c.updateVisual(dt);
        }
        if (c.rig.footstep && c.distToCam < 40 && !c.vehicle) {
          audio.play('step', c === p ? { surface: this.stepSurface(c), volume: c.motor.crouched ? 0.35 : c.sprinting ? 0.95 : 0.7 }
            : { surface: this.stepSurface(c), position: c.renderPos, volume: c.motor.crouched ? 0.3 : 0.8 });
        }
      }
      veh?.afterVisual();
      if (!overridden) this.playerFire(intents, dt);
      this.combat.updateProjectiles(dt);
      this.updateDying(dt);
      this.loot.update(dt, camPos);
      this.fx.update(dt);
      this.aliveCount = this.combatants.reduce((n, c) => n + (c.alive ? 1 : 0), 0);
      for (const fn of this.onFrame) fn(dt);
      if (this.phase === 'play' && !this.sandbox) this.replay.record(dt);
      this.hud.update(dt);
    }
    this.heroLight.position.copy(camPos).addScaledVector(this.cam.forward, 1.2);
    this.heroLight.position.y += 1.1;
    this.sky.update(dt, this.player.renderPos, camPos);
    this.water.update(dt, camPos);
    this.weather.update(dt, this.interior);
    this.districtFx.update(dt);
    this.lights.update(dt, camPos, this.cam.forward);
    wetUniforms.uTime.value = this.time;
    audio.update(dt);
    if (!this.skipRender) this.engine.render(dt);
    this.publishDiagnostics();
  }

  fixedUpdate(dt: number) {
    const p = this.player;
    if (p.alive && !p.vehicle) {
      const ev = p.fixedStep(dt);
      if (ev.jumped) audio.play('jump', { volume: 0.6 });
      if (ev.vaulted) audio.play('vault', { volume: 0.8 });
      if (ev.splashed) audio.play('land', { surface: 'water', intensity: 0.8 });
      if (ev.landed > 0) {
        audio.play('land', { surface: this.stepSurface(p), intensity: Math.min(1, ev.landed / 14) });
        if (ev.landed > 4) {
          this.cam.land(ev.landed);
          this.fx.puff(p.pos, 0x6f8f7f, Math.min(14, Math.round(ev.landed)), 1.6);
        }
      }
    }
    if (this.sandbox) for (const c of this.sandboxTargets) if (c.alive) c.stepMotor(dt);
    for (const fn of this.onFixed) fn(dt);
    this.physics.step();
    const veh = this.vehicle;
    this.physics.events.drainContactForceEvents((e) => {
      if (!veh) return;
      const a = e.collider1(), b = e.collider2();
      const mineA = veh.car.owns(a), mineB = veh.car.owns(b);
      if (mineA === mineB) return;
      const other = this.physics.world.getCollider(mineA ? b : a);
      if (other) veh.onImpact(e.totalForceMagnitude(), other);
    });
    this.physics.events.drainCollisionEvents(() => {});
  }

  private stepSurface(c: Combatant): 'concrete' | 'metal' | 'wood' | 'grass' | 'water' | 'tile' {
    const s = c.motor.surface;
    return s === 'glass' || s === 'energy' ? 'concrete' : s;
  }

  // ---------------------------------------------------------------- player control

  private playerControl(i: Intents, dt: number) {
    const p = this.player;
    const active = p.alive && this.phase === 'play' && !p.vehicle;
    const w = p.weapon;
    if (this.phase === 'drop') this.cam.pitch = Math.min(this.cam.pitch, 0.2);
    this.aiming = active && i.aim && !!w && p.swapLeft <= 0 && !p.motor.swimming && !p.useItem;
    this.cam.aimFov = w ? w.def.aimFov : 50;
    this.cam.forceFP = this.aiming && !!w && w.def.scope && this.cam.aim > 0.35;
    p.readIntents(i, this.cam, this.aiming || (i.fire && !!w), active || (this.phase === 'drop' && p.alive));
    if (!active) { this.hud.setPrompt(null); return; }

    // weapon selection
    if (i.slot >= 1 && i.slot <= 2 && p.switchTo(i.slot - 1)) this.events.emit('swap', { who: p });
    else if (i.cycle !== 0 && p.weapons[0] && p.weapons[1] && p.switchTo(1 - p.slot)) this.events.emit('swap', { who: p });
    if (i.reloadPressed) this.combat.startReload(p);
    if (i.use) this.quickUse(i.use);

    // walk-over pickups (ammo, healing items, armor, a better backpack), as far as the carry limit allows
    this.autoPickTimer -= dt;
    if (this.autoPickTimer <= 0) {
      this.autoPickTimer = 0.1;
      const d = this.loot.nearest(p.pos, 1.35, (x) => x.item.kind !== 'weapon' && x.ignore !== p && this.loot.useful(x, p));
      if (d) this.loot.take(d, p, false);
      else {
        // standing on something that does not fit: say so, once per item
        const full = this.loot.nearest(p.pos, 1.35, (x) => x.ignore !== p && this.loot.refused(x, p));
        if (full && (full.id !== this.fullNoticeId || this.time - this.fullNoticeT > 5)) {
          this.fullNoticeId = full.id;
          this.fullNoticeT = this.time;
          this.events.emit('denied', { who: p, text: `Pack full ${Math.ceil(p.load - 1e-6)}/${p.capacity} · ${full.label} left` });
        }
      }
      // first weapons are picked up automatically too, so the opening seconds flow
      if (p.weapons.some((x) => !x) && !p.useItem) { // (taking a weapon would break off an item use)
        const wd = this.loot.nearest(p.pos, 1.2, (x) => x.item.kind === 'weapon' && x.ignore !== p && !p.weapons.some((h) => h && x.item.kind === 'weapon' && h.def.id === x.item.weapon.def.id));
        if (wd) this.loot.take(wd, p, false);
      }
      this.findInteract();
    }
    if (i.interactPressed && this.interactTarget) {
      const t = this.interactTarget;
      if (t.kind === 'loot') {
        // taking back something you put down means you want your things again: the rest is walk-over loot once more
        if (this.loot.take(t.drop, p, true) && t.drop.item.kind !== 'weapon') for (const d of this.loot.drops) if (d.ignore === p) d.ignore = null;
      }
      else if (t.kind === 'cache') this.loot.openCache(t.cache, p);
      else if (t.kind === 'vehicle') { this.vehicle?.tryEnter(p); this.crouchReset(); }
      this.findInteract();
    }
  }

  private crouchReset() {
    this.player.crouchToggle = false;
  }

  private findInteract() {
    const p = this.player;
    this.interactTarget = null;
    let prompt: string | null = null;
    const cache = this.loot.nearestCache(p.pos, 2.4);
    const v = this.vehicle;
    const drop = this.loot.nearest(p.pos, 2.0, (x) => x.item.kind === 'weapon');
    // something you put down yourself is not walked back into: it is picked up again with the interact key
    const own = this.loot.nearest(p.pos, 2.2, (x) => x.ignore === p && x.item.kind === 'pack' && this.loot.useful(x, p))
      ?? this.loot.nearest(p.pos, 2.2, (x) => x.ignore === p && x.item.kind !== 'weapon' && this.loot.useful(x, p));
    if (cache) {
      this.interactTarget = { kind: 'cache', cache };
      prompt = `<kbd>E</kbd> &nbsp;Open the <b>${PROJECTS[cache.building]?.cache.name ?? 'project cache'}</b>`;
    } else if (drop && drop.item.kind === 'weapon') {
      this.interactTarget = { kind: 'loot', drop };
      const full = !p.weapons.some((x) => !x);
      prompt = `<kbd>E</kbd> &nbsp;${full ? `Swap ${p.weapon?.def.name ?? ''} for` : 'Pick up'} <b>${drop.label}</b>`;
    } else if (own) {
      this.interactTarget = { kind: 'loot', drop: own };
      prompt = `<kbd>E</kbd> &nbsp;Pick up <b>${own.label}</b>`;
    } else if (v && v.canEnter(p)) {
      this.interactTarget = { kind: 'vehicle' };
      prompt = `<kbd>E</kbd> &nbsp;Drive the <b>${CAR_NAME}</b>`;
    }
    this.hud.setPrompt(prompt);
  }

  // ---------------------------------------------------------------- healing items, inventory

  /**
   * Quick-use: 1 bandage, 2 first aid kit, 3 med kit, 4 = whichever suits the current health. Pressing the key of the
   * item already in use breaks the use off. Returns true if a use started.
   */
  quickUse(n: number): boolean {
    const p = this.player;
    if (!p.alive || this.phase !== 'play') return false;
    const id: HealId | null = n === 4 ? bestHeal(p.items, p.hp) : HEAL_IDS[n - 1] ?? null;
    if (!id) {
      if (n === 4) this.events.emit('denied', { who: p, text: p.hp >= p.maxHp ? 'Health is full' : HEAL_IDS.some((h) => p.items[h] > 0) ? `Nothing carried heals above ${Math.floor(p.hp)}` : 'No healing items' });
      return false;
    }
    if (p.useItem === id) { this.combat.cancelUse(p); return false; }
    const why = this.combat.useBlocked(p, id);
    if (why) { this.events.emit('denied', { who: p, text: why }); return false; }
    return this.combat.startUse(p, id);
  }

  /** Open or close the inventory screen. The match keeps running; the pointer is released while it is open. */
  setInventory(open: boolean, relock = true) {
    if (open === this.inventoryOpen) return;
    this.inventoryOpen = open;
    this.hud.setInventory(open);
    if (open) {
      this.hud.bigMap = false;
      this.input.exitLock(true);
      audio.play('ui_click');
    } else {
      if (relock && !this.paused && (this.phase === 'play' || this.phase === 'drop')) this.input.requestLock();
      audio.play('ui_back');
    }
  }

  /**
   * An inventory button. kind/id: weapon '0' | '1', ammo <type>, heal <id>, pack ''.
   * 'use' on a healing item starts (or, if it is the one in use, cancels) the use; 'equip' selects a weapon;
   * 'drop' puts the thing on the ground in front of the player.
   */
  inventoryAction(action: 'use' | 'drop' | 'equip', kind: 'weapon' | 'ammo' | 'heal' | 'pack', id = ''): boolean {
    const p = this.player;
    if (!p.alive || this.phase !== 'play') return false;
    if (p.vehicle) { this.events.emit('denied', { who: p, text: 'Not while driving' }); return false; }
    if (action === 'use') return kind === 'heal' && this.quickUse(HEAL_IDS.indexOf(id as HealId) + 1);
    if (action === 'equip') {
      if (kind !== 'weapon' || !p.switchTo(Number(id))) return false;
      this.events.emit('swap', { who: p });
      return true;
    }
    let ok = false;
    if (kind === 'weapon') ok = this.loot.dropWeapon(p, Number(id));
    else if (kind === 'ammo' && id in AMMO_INFO) ok = this.loot.dropAmmo(p, id as AmmoType);
    else if (kind === 'heal' && id in HEALS) ok = this.loot.dropHeal(p, id as HealId);
    else if (kind === 'pack') ok = this.loot.dropPack(p) > 0;
    if (ok) audio.play('item_drop');
    return ok;
  }

  /** Inventory toggle and, while it is open, routing of the buttons to it instead of to the character. */
  private inventoryInput(i: Intents) {
    const can = this.phase === 'play' && this.player.alive;
    if (this.inventoryOpen && !can) this.setInventory(false, false);
    if (i.invPressed && can) this.setInventory(!this.inventoryOpen);
    else if (this.inventoryOpen && i.menuBack) this.setInventory(false);
    if (!this.inventoryOpen) return;
    if (i.menuUp) this.hud.inventoryMove(-1);
    if (i.menuDown) this.hud.inventoryMove(1);
    if (i.menuUse) this.hud.inventoryPress('use');
    if (i.menuDrop) this.hud.inventoryPress('drop');
    // movement stays live; shooting, aiming, jumping and weapon keys do not reach the character
    i.fire = i.firePressed = i.aim = false;
    i.jumpPressed = i.crouchPressed = i.reloadPressed = i.interactPressed = i.viewPressed = i.mapPressed = false;
    i.cycle = 0;
    i.slot = 0;
    if (this.input.usingGamepad) i.use = 0; // the d-pad is moving the selection
  }

  private playerFire(i: Intents, dt: number) {
    const p = this.player;
    const active = p.alive && this.phase === 'play' && !p.vehicle;
    if (!active) { this.combat.update(p, dt, false, false, _o, _dir); return; }
    const cam = this.engine.camera;
    const fwd = this.cam.forward;
    const w = p.weapon;
    let origin = cam.position;
    _dir.copy(fwd);
    if (w && (i.fire || i.firePressed) && this.cam.fpBlend < 0.9) {
      // Third person: find what the crosshair is on, then shoot from the character's head towards it,
      // so cover between the character and the target blocks the shot.
      p.motor.eye(_eye);
      const startDist = Math.max(0, _v.subVectors(_eye, cam.position).dot(fwd));
      _o.copy(cam.position).addScaledVector(fwd, startDist);
      const hit = this.physics.castRay(_o, fwd, w.def.range, FILTER.shot, p.motor.collider);
      _aimPoint.copy(_o).addScaledVector(fwd, hit ? hit.dist : w.def.range);
      if (_aimPoint.distanceTo(_eye) > 1.2) {
        _dir.subVectors(_aimPoint, _eye).normalize();
        origin = _eye;
      } else origin = _o;
    }
    this.combat.update(p, dt, i.fire, i.firePressed, origin, _dir);
  }

  // ---------------------------------------------------------------- eliminations & props

  private onKill(victim: Combatant) {
    victim.cancelActions();
    victim.motor.setEnabled(false);
    victim.motor.frozen = true;
    this.fx.dissolve(victim.pos, 1.75);
    this.loot.dropAll(victim);
    victim.refreshWeaponModel();
    if (victim === this.player) this.setInventory(false, false);
    this.dying.push({ c: victim, t: 0 });
    if (this.sandbox && victim !== this.player) this.respawns.push({ c: victim, t: 4, x: victim.pos.x, z: victim.pos.z });
  }

  private updateDying(dt: number) {
    for (let i = this.dying.length - 1; i >= 0; i--) {
      const d = this.dying[i];
      d.t += dt;
      d.c.rig.setDissolve(Math.min(1, d.t / 1.1));
      if (d.t >= 1.15) {
        d.c.rig.setVisible(false);
        this.dying.splice(i, 1);
      }
    }
    for (let i = this.respawns.length - 1; i >= 0; i--) {
      const r = this.respawns[i];
      r.t -= dt;
      if (r.t <= 0) {
        r.c.resetLoadout();
        r.c.teleport(r.x, 0.3, r.z, Math.PI);
        r.c.armor = this.rng.chance(0.5) ? 50 : 0;
        r.c.giveWeapon(makeWeapon('carbine'));
        this.fx.groundRing(r.c.pos, 0x7fe0b4, 0.5, 0.5, 4);
        this.respawns.splice(i, 1);
      }
    }
  }

  damageProp(solid: Solid, amount: number, point: THREE.Vector3) {
    if (!solid.destructible || solid.destroyed) return;
    solid.meta.hp = (solid.meta.hp ?? 70) - amount;
    if (solid.meta.hp > 0) return;
    solid.destroyed = true;
    const c = solid.aabb.getCenter(new THREE.Vector3());
    this.physics.removeSolidColliders(solid);
    hideInstance(solid);
    this.fx.puff(c, 0x8a7a5a, 26, 4.5, 0.2);
    this.fx.impact(c, _v.set(0, 1, 0), 0xffc45e, 1.6);
    this.events.emit('propBreak', { pos: c, kind: solid.meta.propSet ?? 'prop' });
    void point;
  }

  damagePropsInRadius(pos: THREE.Vector3, radius: number, amount: number) {
    for (const s of this.physics.solids) {
      if (!s.destructible || s.destroyed) continue;
      if (s.aabb.distanceToPoint(pos) < radius) this.damageProp(s, amount, pos);
    }
  }

  onImpact(point: THREE.Vector3, surface: Surface) {
    if (point.distanceTo(this.engine.camera.position) > 70) return;
    audio.play(surface === 'metal' ? 'impact_metal' : surface === 'glass' ? 'glass_break' : 'impact_wall', { position: point, volume: surface === 'glass' ? 0.35 : 0.7 });
  }

  /** Human-readable place name for the HUD. */
  locationName(pos: THREE.Vector3): string {
    for (const b of this.district.buildings) {
      if (pos.x > b.x0 - 1 && pos.x < b.x1 + 1 && pos.z > b.z0 - 1 && pos.z < b.z1 + 1) return b.name;
    }
    if (pos.z > WORLD.quayZ + 0.5 && pos.y < -0.5) return 'Harbour';
    const street = streetAt(pos.x, pos.z);
    if (street) return street;
    if (pos.x > PLAZA.x0 && pos.x < PLAZA.x1 && pos.z > PLAZA.z0 && pos.z < PLAZA.z1) return PLAZA_NAME;
    for (const b of this.district.buildings) {
      if (pos.x > b.lot.x0 && pos.x < b.lot.x1 && pos.z > b.lot.z0 && pos.z < b.lot.z1) return `${b.name} yard`;
    }
    return nearestProject(pos.x, pos.z).street;
  }

  publishDiagnostics() {
    const e = this.engine;
    const p = this.player;
    const w = p.weapon;
    window.__THREE_GAME_DIAGNOSTICS__ = {
      frame: e.frame,
      elapsed: this.time,
      phase: this.phase,
      fps: Math.round(e.fps),
      frameMs: +e.frameMs.toFixed(2),
      resScale: e.resScale,
      alive: this.aliveCount,
      player: {
        position: { x: +p.pos.x.toFixed(2), y: +p.pos.y.toFixed(2), z: +p.pos.z.toFixed(2) },
        speed: +p.motor.horizontalSpeed().toFixed(2),
        grounded: p.motor.grounded, crouched: p.motor.crouched, swimming: p.motor.swimming,
        firstPerson: this.cam.firstPerson,
        hp: Math.round(p.hp), armor: Math.round(p.armor), items: { ...p.items }, pack: p.pack, load: p.load, capacity: p.capacity, using: p.useItem, kills: p.kills, alive: p.alive,
        weapon: w ? w.def.id : null, mag: w ? w.mag : 0, ammo: { ...p.ammo },
        weapons: p.weapons.map((x) => (x ? x.def.id : null)),
        shotsFired: p.shotsFired, shotsHit: p.shotsHit,
      },
      zone: this.zone ? { stage: this.zone.stage, state: this.zone.state, radius: +this.zone.radius.toFixed(1), timer: +this.zone.timer.toFixed(1) } : null,
      loot: this.loot.drops.length,
      particles: this.fx.particles.alive,
      renderer: { ...e.info },
      physics: { solids: this.physics.solids.length, colliders: this.physics.world.colliders.len(), bodies: this.physics.world.bodies.len() },
      canvas: { clientWidth: this.canvas.clientWidth, clientHeight: this.canvas.clientHeight, width: this.canvas.width, height: this.canvas.height, dpr: e.renderer.getPixelRatio() },
    };
  }
}

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
