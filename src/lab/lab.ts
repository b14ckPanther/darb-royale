import * as THREE from 'three';
import type { Game } from '../game/game';
import { Combatant } from '../entities/combatant';
import { GROUP } from '../physics/physics';
import { makeWeapon, WEAPONS, type WeaponId } from '../game/weapons';
import type { Intents } from '../core/input';
import { CAR_NAME, type Vehicle } from '../entities/vehicle';
import type { LightMode } from '../entities/carMaterials';
import { MOVE } from '../config/tuning';
import { Compare } from './compare';
import './lab.css';

/**
 * Animation lab (/lab). The real game runs underneath - same player, motor, rig, weapons, camera and car - but on
 * a flat, evenly lit studio floor far outside the district, with a button for every movement state, a slow-motion
 * control and an orbit camera. Nothing here is a mock-up: what moves in the lab is what moves in a match.
 */

/** Studio floor: centre, size. The grid is 1 m (bold every 5 m) so foot sliding is easy to see. */
const STAGE = { x: 600, z: 0, width: 80, length: 640 };

export type LabState = 'idle' | 'walk' | 'run' | 'sprint' | 'crouch' | 'crouch-walk' | 'jump' | 'aim' | 'aim-walk' | 'reload';
export type CarMode = 'parked' | 'turntable' | 'circle' | 'slalom' | 'stop-go' | 'bounce';
export type CarView = 'orbit' | 'front' | 'photo' | 'cabin';

/**
 * Where the owner's photo of the real car was taken from, worked out from the photo itself (1672 x 941 px):
 *  - the body is 870 px wide at the front arches (1.814 m) and the mirrors, 0.7 m further back, span 853 px
 *    (2.017 m): 479.6 against 422.9 px per metre, so the arches are 5.2 m from the lens and the nose 4.3 m;
 *  - that makes the focal length 2,494 px: 21.4 degrees top to bottom (a 50 mm lens);
 *  - the tyres' contact line (y = 835) and the mirrors (1.02 m up, y = 362) then put the lens 0.73 m above the
 *    ground with the horizon through the middle of the frame, which also lands the roof edge where it is (y = 228).
 */
const PHOTO = { height: 0.73, distance: 4.3, fovY: 21.4, aspect: 1672 / 941, url: './lab/octavia-photo.jpg' };

const STATES: { id: LabState; label: string; armedOnly?: boolean }[] = [
  { id: 'idle', label: 'Idle' }, { id: 'walk', label: 'Walk' }, { id: 'run', label: 'Run' }, { id: 'sprint', label: 'Sprint' },
  { id: 'crouch', label: 'Crouch' }, { id: 'crouch-walk', label: 'Crouch-walk' }, { id: 'jump', label: 'Jump' },
  { id: 'aim', label: 'Aim', armedOnly: true }, { id: 'aim-walk', label: 'Aim + walk', armedOnly: true }, { id: 'reload', label: 'Reload', armedOnly: true },
];
const DIRECTIONS: { id: string; label: string; x: number; y: number }[] = [
  { id: 'fwd', label: '↑ Forward', x: 0, y: 1 }, { id: 'back', label: '↓ Back', x: 0, y: -1 },
  { id: 'left', label: '← Left', x: -1, y: 0 }, { id: 'right', label: '→ Right', x: 1, y: 0 },
  { id: 'fwd-left', label: '↖', x: -1, y: 1 }, { id: 'fwd-right', label: '↗', x: 1, y: 1 },
];
const SPEEDS = [1, 0.5, 0.25, 0.1, 0];
/** Clips that can be compared with their source animation. */
const COMPARE_CLIPS = ['walk', 'jog', 'run', 'sprint', 'crouchWalk', 'rifleWalk', 'rifleRun', 'idle', 'rifleIdle', 'crouchIdle'];
const CAR_MODES: { id: CarMode; label: string }[] = [
  { id: 'turntable', label: 'Turntable' }, { id: 'parked', label: 'Parked' }, { id: 'circle', label: 'Circle' }, { id: 'slalom', label: 'Slalom' }, { id: 'stop-go', label: 'Stop / go' }, { id: 'bounce', label: 'Bounce' },
];

export class Lab {
  state: LabState = 'idle';
  weapon: WeaponId | null = null;
  dir = DIRECTIONS[0];
  car: CarMode = 'circle';
  focus: 'character' | 'car' = 'character';
  view: 'orbit' | 'first-person' = 'orbit';
  aimPitch = 0;
  /** Backpack level worn (0 = none). */
  pack = 0;
  // orbit camera (radians / metres), looking at the focus
  orbitYaw = 2.35;
  orbitPitch = 0.22;
  orbitDist = 4.6;
  private t = 0;
  private jumpT = 0;
  private carT = 0;
  private driver: Combatant | null = null;
  private panel!: HTMLElement;
  private readout!: HTMLElement;
  private target = new THREE.Vector3();
  /** Car on the turntable: lights (null = whatever the car itself would show), steering, wheel spin, detail level, camera. */
  lights: LightMode | null = null;
  brake = false;
  reverse = false;
  steer = 0;
  spin = 0;
  lod: number | null = null;
  carView: CarView = 'orbit';
  /** Lit like the photo (sun and sky) instead of the lab's even studio light. */
  daylight = false;
  private studio: { env: THREE.Texture | null; envI: number; bg: THREE.Color | THREE.Texture | null; hemi: number; hemiC: number; hemiG: number; key: number; keyC: number; dir: THREE.Vector3 } | null = null;
  private dayEnv: THREE.Texture | null = null;
  private turnYaw = 0;
  private turntable: THREE.Mesh | null = null;
  private photoEl: HTMLElement | null = null;
  /** Source-vs-retarget comparison (three figures playing one clip). */
  compare!: Compare;
  /** Extra per-frame text for the readout, supplied by whoever knows more (animation debug). */
  extraReadout: (() => string) | null = null;

  constructor(private g: Game) {}

  start() {
    const g = this.g;
    g.startSandbox();
    g.clearSandbox();
    g.loot.reset();
    g.invulnerable = true;
    g.hud.setVisible(false);
    this.buildStage();
    this.placeCharacter();
    this.placeCar();
    this.compare = new Compare(g);
    this.buildPanel();
    this.bindOrbit();
    g.onFrame.push((dt) => this.frame(dt));
    this.apply();
  }

  // ------------------------------------------------------------------ stage

  private buildStage() {
    const g = this.g;
    const scene = g.engine.scene;
    // Hide the district and its effects; keep the camera, the two scene lights, the player and the car.
    const keep = new Set<THREE.Object3D>([g.engine.camera, g.sky.hemi, g.sky.moon, g.sky.moon.target, g.player.rig.root]);
    if (g.vehicle) keep.add(g.vehicle.root);
    for (const o of scene.children) if (!keep.has(o)) o.visible = false;
    g.lights.gain = 0;
    g.weather.amount = 0;
    g.rainAmount = 0;
    scene.fog = null;
    scene.background = new THREE.Color(0x1b2523);
    // even studio light: a strong sky fill and one key light that still casts the character's shadow
    g.sky.hemi.color.set(0xdfe9e6);
    g.sky.hemi.groundColor.set(0x5a625f);
    g.sky.hemi.intensity = 1.5;
    g.sky.moon.color.set(0xfff4e2);
    g.sky.moon.intensity = 2.4;
    g.sky.moonDir.set(-0.45, 0.8, 0.4).normalize();
    g.engine.grade.u('uVignette').value = 0.25;

    const geo = new THREE.BoxGeometry(STAGE.width, 1, STAGE.length);
    const matrix = new THREE.Matrix4().makeTranslation(STAGE.x, -0.5, STAGE.z);
    const solid = g.physics.createSolid('lab-floor', 'ground');
    g.physics.addStaticPart(solid, { geometry: geo, matrix, hint: 'box', surface: 'concrete' });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(STAGE.width, STAGE.length), gridMaterial());
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(STAGE.x, 0, STAGE.z);
    floor.receiveShadow = true;
    floor.name = 'lab-floor';
    scene.add(floor);
    g.physics.step();
  }

  private placeCharacter() {
    const g = this.g;
    g.spawnPlayerAt(STAGE.x - 6, 0.05, STAGE.z + STAGE.length / 2 - 20, 0);
    g.cam.yaw = 0;
    g.cam.pitch = 0;
  }

  private placeCar() {
    const g = this.g;
    const v = g.vehicle;
    if (!v) return;
    v.setSpawn(STAGE.x + 12, STAGE.z + STAGE.length / 2 - 30, 0);
    // a seated driver, so the car can be driven and the driving pose can be judged too
    const d = (this.driver = new Combatant(g.physics, g.assets, g.engine.scene, GROUP.BOT));
    d.name = 'Lab driver';
    d.teleport(STAGE.x + 10, 0.05, STAGE.z + STAGE.length / 2 - 30, 0);
    g.combatants.push(d);
    g.fastForward(0.6);
    v.tryEnter(d);
  }

  // ------------------------------------------------------------------ controls

  setState(s: LabState) {
    const def = STATES.find((x) => x.id === s);
    if (!def) throw new Error(`unknown lab state ${s}`);
    if (def.armedOnly && !this.weapon) this.setWeapon('carbine');
    this.state = s;
    this.jumpT = 0;
    this.apply();
  }

  setWeapon(id: WeaponId | null) {
    const p = this.g.player;
    this.weapon = id;
    p.resetLoadout();
    if (id) { p.giveWeapon(makeWeapon(id)); p.addAmmo(WEAPONS[id].ammoType, 400); }
    if (!id && STATES.find((x) => x.id === this.state)?.armedOnly) this.state = 'idle';
    p.setPack(this.pack);
    this.apply();
  }

  setDirection(id: string) { this.dir = DIRECTIONS.find((d) => d.id === id) ?? DIRECTIONS[0]; this.apply(); }
  setSlow(scale: number) { this.g.timeScale = scale; this.apply(); }
  setCar(mode: CarMode) {
    this.car = mode;
    this.carT = 0;
    if (mode === 'turntable') { this.focus = 'car'; this.orbitDist = Math.max(this.orbitDist, 7.5); this.parkOnTurntable(); }
    else { this.spin = 0; this.steer = 0; if (this.carView !== 'orbit' && this.carView !== 'cabin') this.setCarView('orbit'); }
    if (this.turntable) this.turntable.visible = mode === 'turntable';
    this.apply();
  }
  /** Lamps: 'off' | 'parked' | 'on', or null to let the car decide (on while driven, parked otherwise). */
  setLights(mode: LightMode | null) { this.lights = mode; this.apply(); }
  setBrake(on: boolean) { this.brake = on; this.apply(); }
  setReverse(on: boolean) { this.reverse = on; this.apply(); }
  /** Steering on the turntable: -1 full left, 0 straight, 1 full right. */
  setSteer(s: number) { this.steer = Math.max(-1, Math.min(1, s)); this.apply(); }
  /** Wheel spin on the turntable, in turns per second (0 = still). */
  setSpin(turnsPerSecond: number) { this.spin = turnsPerSecond; this.apply(); }
  /** Level of detail: 0 close-up, 1 middle, 2 far, null = by distance as in a match. */
  setLod(k: number | null) { this.lod = k; this.apply(); }
  /**
   * Camera on the car: 'orbit' (drag), 'front' (from where the owner's photo was taken), 'photo' (the same view next
   * to the photo), 'cabin' (the driver's eyes).
   */
  setCarView(view: CarView) {
    this.carView = view;
    if (view !== 'orbit') { this.focus = 'car'; this.view = 'orbit'; }
    if (view === 'front' || view === 'photo') { this.setDaylight(true); if (this.car !== 'turntable') { this.car = 'turntable'; this.parkOnTurntable(); if (this.turntable) this.turntable.visible = true; } this.turnYaw = 0; this.setTurn(false); }
    if (this.photoEl) this.photoEl.hidden = view !== 'photo';
    // nobody sits in the car in the photo
    this.driver?.rig.setVisible(view !== 'front' && view !== 'photo');
    this.apply();
  }
  /**
   * Daylight: a sun from the front left and a blue sky to reflect, as in the owner's photo. The game itself is
   * always night; this is only for judging paint, carbon and glass against the photo.
   */
  setDaylight(on: boolean) {
    const g = this.g, scene = g.engine.scene;
    if (on === this.daylight) return;
    this.daylight = on;
    if (on) {
      this.studio = { env: scene.environment, envI: scene.environmentIntensity, bg: scene.background as THREE.Color, hemi: g.sky.hemi.intensity, hemiC: g.sky.hemi.color.getHex(), hemiG: g.sky.hemi.groundColor.getHex(), key: g.sky.moon.intensity, keyC: g.sky.moon.color.getHex(), dir: g.sky.moonDir.clone() };
      this.dayEnv ??= daylightEnvironment(g.engine.renderer);
      scene.environment = this.dayEnv;
      scene.environmentIntensity = 1;
      scene.background = new THREE.Color(0x6f8fb4);
      g.sky.hemi.color.set(0xdfeaff); g.sky.hemi.groundColor.set(0x77736a); g.sky.hemi.intensity = 1.6;
      g.sky.moon.color.set(0xfff0d8); g.sky.moon.intensity = 5.2;
      g.sky.moonDir.set(0.55, 0.72, -0.42).normalize();
    } else if (this.studio) {
      const st = this.studio;
      scene.environment = st.env; scene.environmentIntensity = st.envI; scene.background = st.bg;
      g.sky.hemi.color.set(st.hemiC); g.sky.hemi.groundColor.set(st.hemiG); g.sky.hemi.intensity = st.hemi;
      g.sky.moon.color.set(st.keyC); g.sky.moon.intensity = st.key; g.sky.moonDir.copy(st.dir);
    }
    this.apply();
  }
  /** Stop or start the turntable. */
  turning = true;
  setTurn(on: boolean) { this.turning = on; this.apply(); }
  /** Turn the car on the turntable to face a heading (degrees; 0 = nose towards the photo camera). */
  setTurnAngle(deg: number) { this.turnYaw = (deg * Math.PI) / 180; this.turning = false; this.apply(); }
  setFocus(f: 'character' | 'car') { this.focus = f; if (f === 'car') this.orbitDist = Math.max(this.orbitDist, 7); else this.orbitDist = Math.min(this.orbitDist, 5); this.apply(); }
  setView(v: 'orbit' | 'first-person') { this.view = v; this.apply(); }
  setAimPitch(deg: number) { this.aimPitch = (deg * Math.PI) / 180; this.apply(); }
  /** Wear a backpack (0 = none, 1-3 = level). */
  setPack(level: number) {
    this.pack = level;
    this.g.player.setPack(level);
    this.apply();
  }

  /** Start using a healing item (null = cancel). Health is lowered first so that the item has something to do. */
  useItem(id: 'bandage' | 'aid' | 'med' | null) {
    const g = this.g, p = g.player;
    g.combat.cancelUse(p);
    if (id) {
      if (this.state === 'sprint') this.state = 'run'; // sprinting cancels a use
      p.hp = 30;
      p.giveItem(id, 1);
      g.combat.startUse(p, id);
    }
    this.apply();
  }

  /**
   * Show the source animation on its own skeleton next to our character playing the same clip (null = back to the
   * game character). Starts in slow motion, side-on. `plainUrl` puts another clip file on the middle figure.
   */
  async setCompare(clip: string | null, plainUrl?: string) {
    const g = this.g, p = g.player;
    if (!clip) {
      this.compare.hide();
      p.rig.setVisible(true);
      this.apply();
      return;
    }
    const first = !this.compare.active;
    this.state = 'idle';
    await this.compare.show(clip, _v.set(p.pos.x, 0, p.pos.z + 6), plainUrl);
    p.rig.setVisible(false);
    if (first) {
      if (g.timeScale === 1) g.timeScale = 0.25;
      this.focus = 'character';
      this.view = 'orbit';
      this.orbitYaw = Math.PI / 2; this.orbitPitch = 0.05; this.orbitDist = 6.4;
    }
    this.apply();
  }
  setOverlay(on: boolean) { this.compare.overlay = on; this.compare.pose(); this.apply(); }

  /** One frame at normal speed while paused. */
  stepOnce() { this.g.frame(1 / 60); }

  /** Intents the game's own player control reads this frame. */
  private intents(): Partial<Intents> {
    const s = this.state, d = this.dir;
    const len = Math.hypot(d.x, d.y) || 1;
    const move = (k: number) => ({ moveX: (d.x / len) * k, moveY: (d.y / len) * k });
    switch (s) {
      case 'walk': return move((this.g.player.rig.clipMeta('walk')?.speed ?? 1.5) / MOVE.run); // walking pace (1.5 m/s, a third of the stick); aiming while moving is 2.6 m/s
      case 'run': return move(1);
      case 'sprint': return { ...move(1), sprint: true };
      case 'crouch-walk': return move(1);
      case 'aim': return { aim: true };
      case 'aim-walk': return { ...move(1), aim: true };
      default: return {};
    }
  }

  private frame(dt: number) {
    const g = this.g, p = g.player;
    this.t += dt;
    // movement state -> the same intents a keyboard would produce
    g.input.script = this.intents();
    p.crouchToggle = this.state === 'crouch' || this.state === 'crouch-walk';
    g.cam.yaw = 0;
    g.cam.pitch = this.aimPitch;
    if (this.state === 'jump') {
      this.jumpT -= dt;
      if (this.jumpT <= 0 && p.motor.grounded) { g.input.scriptOnce = { jumpPressed: true }; this.jumpT = 1.7; }
    }
    if (this.state === 'reload' && p.weapon && p.reloadLeft <= 0) {
      p.weapon.mag = Math.max(1, Math.floor(p.weapon.def.mag / 2));
      this.jumpT -= dt;
      if (this.jumpT <= 0) { g.combat.startReload(p); this.jumpT = 0.6; }
    }
    // keep the character on the stage: step back by a whole number of grid cells when it nears an end
    const half = STAGE.length / 2 - 12;
    if (Math.abs(p.pos.z - STAGE.z) > half || Math.abs(p.pos.x - (STAGE.x - 6)) > 26) {
      const z = Math.abs(p.pos.z - STAGE.z) > half ? STAGE.z - Math.sign(p.pos.z - STAGE.z) * (half - 20) : p.pos.z;
      p.teleport(STAGE.x - 6, p.pos.y, z, 0);
    }
    this.driveCar(dt);
    this.compare.frame(dt);
    g.cam.firstPerson = this.view === 'first-person';
    g.cam.override = this.view === 'orbit' ? (cam) => this.orbitCamera(cam) : null;
    if (this.readout) this.readout.textContent = this.readoutText();
  }

  private readonly tablePos = new THREE.Vector3(STAGE.x + 12, 0, STAGE.z + STAGE.length / 2 - 30);

  private parkOnTurntable() {
    const g = this.g, v = g.vehicle;
    if (!v) return;
    const d = this.driver;
    v.setSpawn(this.tablePos.x, this.tablePos.z, this.turnYaw);
    g.fastForward(0.8);
    if (d) v.tryEnter(d);
    if (!this.turntable) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(3.3, 3.3, 0.02, 72), new THREE.MeshStandardMaterial({ color: 0x2c3331, roughness: 0.55, metalness: 0.2 }));
      m.position.set(this.tablePos.x, 0.011, this.tablePos.z);
      m.receiveShadow = true;
      m.name = 'lab-turntable';
      const ring = new THREE.Mesh(new THREE.RingGeometry(3.12, 3.2, 72), new THREE.MeshBasicMaterial({ color: 0xffc45e }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.012;
      m.add(ring);
      g.engine.scene.add(m);
      this.turntable = m;
    }
  }

  private driveCar(dt: number) {
    const v = this.g.vehicle as Vehicle | null;
    if (!v || v.destroyed) return;
    this.carT += dt;
    const t = this.carT;
    v.lightOverride = this.lights || this.brake || this.reverse ? { ...(this.lights ? { mode: this.lights } : {}), ...(this.brake ? { brake: true } : {}), ...(this.reverse ? { reverse: true } : {}) } : null;
    v.lodOverride = this.lod;
    v.cabinView = this.carView === 'cabin';
    v.demoSpin = this.car === 'turntable' ? this.spin * Math.PI * 2 : 0;
    if (this.car === 'turntable') {
      // the car stands on its own wheels and suspension; the turntable carries it round
      if (this.turning) this.turnYaw += dt * 0.35;
      const tr = v.body.translation();
      _q.setFromAxisAngle(_up, this.turnYaw);
      v.body.setTranslation({ x: this.tablePos.x, y: tr.y, z: this.tablePos.z }, true);
      v.body.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true);
      v.body.setLinvel({ x: 0, y: v.body.linvel().y, z: 0 }, true);
      v.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      if (this.turntable) this.turntable.rotation.y = this.turnYaw;
      v.drive(0, this.steer, true);
      return;
    }
    let throttle = 0, steer = 0, hand = false;
    if (this.car === 'circle') { throttle = Math.abs(v.speed) < 7 ? 0.5 : 0.12; steer = 0.75; }
    else if (this.car === 'slalom') { throttle = Math.abs(v.speed) < 8 ? 0.55 : 0.1; steer = Math.sin(t * 1.5) * 0.85; }
    else if (this.car === 'stop-go') { const ph = t % 6; throttle = ph < 2.4 ? 1 : ph < 3.6 ? -1 : 0; hand = ph >= 3.6; }
    else if (this.car === 'bounce') {
      hand = true;
      if (t % 2.2 < dt) v.body.applyImpulse({ x: 0, y: 1250 * 3.4, z: 0 }, true);
    } else hand = true;
    v.drive(throttle, steer, hand);
    // stay on the stage: bring the car back when a pattern wanders off
    const cx = STAGE.x + 12, cz = STAGE.z + STAGE.length / 2 - 60;
    if (Math.abs(v.pos.x - cx) > 24 || Math.abs(v.pos.z - cz) > 70) {
      const d = this.driver;
      v.setSpawn(cx, cz + 30, 0);
      this.g.fastForward(0.3);
      if (d) v.tryEnter(d);
    }
  }

  // ------------------------------------------------------------------ camera

  private orbitCamera(cam: THREE.PerspectiveCamera) {
    const g = this.g;
    const v = g.vehicle;
    if (v && this.carView !== 'orbit' && !this.compare.active) { this.carCamera(cam, v); return; }
    if (cam.view) cam.clearViewOffset();
    const want = this.compare.active ? _v.copy(this.compare.center).setY(1.0)
      : this.focus === 'car' && v ? _v.copy(v.root.position).setY(v.root.position.y + 0.7) : _v.copy(g.player.renderPos).setY(g.player.renderPos.y + 1.0);
    if (this.target.lengthSq() === 0 || this.target.distanceTo(want) > 6) this.target.copy(want);
    this.target.lerp(want, 0.35);
    const cp = Math.cos(this.orbitPitch);
    cam.position.set(
      this.target.x + Math.sin(this.orbitYaw) * cp * this.orbitDist,
      Math.max(0.12, this.target.y + Math.sin(this.orbitPitch) * this.orbitDist),
      this.target.z + Math.cos(this.orbitYaw) * cp * this.orbitDist,
    );
    cam.lookAt(this.target);
    if (cam.fov !== 42) { cam.fov = 42; cam.updateProjectionMatrix(); }
  }

  /** Fixed cameras on the car: the photo's viewpoint (alone or beside the photo) and the driver's eyes. */
  private carCamera(cam: THREE.PerspectiveCamera, v: Vehicle) {
    const W = this.g.canvas.clientWidth || 1, H = this.g.canvas.clientHeight || 1;
    if (this.carView === 'cabin') {
      if (cam.view) cam.clearViewOffset();
      // just ahead of the driver's eyes, so the lab driver's own head is behind the lens
      cam.position.copy(v.eye).add(_v.set(0, 0, -0.1)).applyQuaternion(v.root.quaternion).add(v.root.position);
      cam.quaternion.copy(v.root.quaternion).multiply(_q.setFromAxisAngle(_right, -0.27));
      if (cam.fov !== 72) { cam.fov = 72; cam.updateProjectionMatrix(); }
      return;
    }
    // the photo's camera, in front of the turntable (the car faces it at turntable angle 0: nose towards -Z)
    const nose = v.car.half.z;
    cam.position.set(this.tablePos.x, PHOTO.height, this.tablePos.z - nose - PHOTO.distance);
    cam.quaternion.setFromAxisAngle(_up, Math.PI);
    // the photo's frame is fitted into the right half of the screen (or the whole of it), exactly as the photo is
    // fitted into the left half, so the two can be compared edge for edge
    // (and both keep clear of the control panel on the left)
    const rect = this.panel?.getBoundingClientRect(); // (a hidden panel has no width)
    const left = rect && rect.width > 0 ? rect.right + 12 : 0;
    const area = W - left;
    const boxW = this.carView === 'photo' ? area / 2 : area;
    const shownH = Math.min(H, boxW / PHOTO.aspect);
    const fov = (2 * Math.atan(Math.tan((PHOTO.fovY * Math.PI) / 360) * (H / shownH)) * 180) / Math.PI;
    if (Math.abs(cam.fov - fov) > 1e-4) { cam.fov = fov; cam.updateProjectionMatrix(); }
    // move the middle of the picture to the middle of its box
    const centre = this.carView === 'photo' ? left + area * 0.75 : left + area / 2;
    cam.setViewOffset(W, H, W / 2 - centre, 0, W, H);
    if (this.photoEl && this.carView === 'photo') {
      this.photoEl.style.left = `${left}px`;
      this.photoEl.style.width = `${area / 2}px`;
      this.photoEl.style.setProperty('--lab-photo-left', `${left}px`);
      this.photoEl.style.setProperty('--lab-photo-half', `${area / 2}px`);
    }
  }

  private bindOrbit() {
    const c = this.g.canvas;
    let drag = false, lx = 0, ly = 0;
    c.addEventListener('pointerdown', (e) => { drag = true; lx = e.clientX; ly = e.clientY; c.setPointerCapture(e.pointerId); });
    c.addEventListener('pointerup', () => { drag = false; });
    c.addEventListener('pointermove', (e) => {
      if (!drag) return;
      this.orbitYaw -= (e.clientX - lx) * 0.006;
      this.orbitPitch = Math.min(1.45, Math.max(-0.05, this.orbitPitch + (e.clientY - ly) * 0.005));
      lx = e.clientX; ly = e.clientY;
    });
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.orbitDist = Math.min(18, Math.max(1.4, this.orbitDist * Math.exp(e.deltaY * 0.0012))); }, { passive: false });
  }

  // ------------------------------------------------------------------ panel

  private buildPanel() {
    const el = (this.panel = document.createElement('aside'));
    el.className = 'lab';
    const group = (title: string, body: string) => `<section><h2>${title}</h2><div class="row">${body}</div></section>`;
    const btn = (kind: string, id: string | number, label: string) => `<button data-kind="${kind}" data-id="${id}">${label}</button>`;
    el.innerHTML = `
      <header><h1>Animation lab</h1><p>Real game character, weapon and ${CAR_NAME} on a flat floor. Drag to orbit, scroll to zoom.</p></header>
      ${group(`${CAR_NAME}: on the turntable or driving`, CAR_MODES.map((m) => btn('car', m.id, m.label)).join('') + btn('turn', '1', 'Turntable turning'))}
      ${group('Car camera', btn('carview', 'orbit', 'Orbit') + btn('carview', 'front', 'Front, as in the photo') + btn('carview', 'photo', 'Side by side with the photo') + btn('carview', 'cabin', 'Driver\'s seat'))}
      ${group('Light on the car', btn('daylight', '0', 'Studio') + btn('daylight', '1', 'Daylight, as in the photo'))}
      ${group('Lights', btn('lights', '', 'As the car decides') + btn('lights', 'off', 'Off') + btn('lights', 'parked', 'Parked') + btn('lights', 'day', 'Daytime (as in the photo)') + btn('lights', 'on', 'On (night)') + btn('brake', '1', 'Brake') + btn('reverse', '1', 'Reverse'))}
      ${group('Steering (turntable)', btn('steer', '-1', 'Left') + btn('steer', '0', 'Straight') + btn('steer', '1', 'Right'))}
      ${group('Wheel spin (turntable)', btn('spin', '0', 'Still') + btn('spin', '0.25', 'Slow') + btn('spin', '2', 'Fast'))}
      ${group('Detail level', btn('lod', '', 'By distance') + btn('lod', '0', 'Close-up') + btn('lod', '1', 'Middle') + btn('lod', '2', 'Far'))}
      <p class="hint">The photo view puts the camera where the photo was taken from (0.73 m up, 4.3 m from the nose, a 50 mm lens) and lights the car with daylight. The phone numbers on the plate frame in the photo are blurred.</p>
      ${group('State', STATES.map((s) => btn('state', s.id, s.label)).join(''))}
      <p class="hint">Every state works with or without a weapon, except aim and reload, which pick up the Pulse Carbine.</p>
      ${group('Compare with the source animation', COMPARE_CLIPS.map((c) => btn('compare', c, c)).join('') + btn('overlay', '1', 'Overlay source') + btn('compare', '', 'Close'))}
      <p class="hint">Left: the source clip on its own skeleton. Middle: plain retarget onto your character. Right: the clip the game plays. Same moment in all three; use slow motion or Pause + Step frame.</p>
      ${group('Weapon', btn('weapon', '', 'No weapon') + (Object.keys(WEAPONS) as WeaponId[]).map((id) => btn('weapon', id, WEAPONS[id].name)).join(''))}
      ${group('Backpack', ['None', 'Level 1', 'Level 2', 'Level 3'].map((l, i) => btn('pack', i, l)).join(''))}
      ${group('Use a healing item', btn('use', 'bandage', 'Bandage') + btn('use', 'aid', 'First aid kit') + btn('use', 'med', 'Med kit') + btn('use', '', 'Cancel'))}
      <p class="hint">Works standing, walking and with a weapon. Sprint or shooting cancels a use, as in a match.</p>
      ${group('Move direction (relative to aim)', DIRECTIONS.map((d) => btn('dir', d.id, d.label)).join(''))}
      ${group('Speed', SPEEDS.map((s) => btn('slow', s, s === 1 ? 'Normal' : s === 0 ? 'Pause' : `${s}×`)).join('') + '<button data-kind="step" data-id="1">Step frame</button>')}
      ${group('Camera', btn('view', 'orbit', 'Orbit') + btn('view', 'first-person', 'First person') + btn('focus', 'character', 'Look at character') + btn('focus', 'car', `Look at the ${CAR_NAME}`))}
      <section><h2>Aim pitch <output id="lab-pitch-out">0°</output></h2><input id="lab-pitch" type="range" min="-60" max="60" value="0" step="1" /></section>
      <pre class="readout"></pre>`;
    document.body.appendChild(el);
    const photo = (this.photoEl = document.createElement('figure'));
    photo.className = 'lab-photo';
    photo.hidden = true;
    photo.innerHTML = `<img src="${PHOTO.url}" alt="The owner's photo of the real car, from the front" /><figcaption><span>Your photo</span><span>The game, same viewpoint</span></figcaption>`;
    document.body.appendChild(photo);
    this.readout = el.querySelector('.readout')!;
    el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      const { kind, id } = b.dataset as { kind: string; id: string };
      if (kind === 'state') { if (this.compare.active) void this.setCompare(null); this.setState(id as LabState); }
      else if (kind === 'weapon') this.setWeapon((id || null) as WeaponId | null);
      else if (kind === 'dir') this.setDirection(id);
      else if (kind === 'slow') this.setSlow(Number(id));
      else if (kind === 'step') this.stepOnce();
      else if (kind === 'view') this.setView(id as 'orbit' | 'first-person');
      else if (kind === 'focus') this.setFocus(id as 'character' | 'car');
      else if (kind === 'car') this.setCar(id as CarMode);
      else if (kind === 'carview') this.setCarView(id as CarView);
      else if (kind === 'lights') this.setLights((id || null) as LightMode | null);
      else if (kind === 'brake') this.setBrake(!this.brake);
      else if (kind === 'reverse') this.setReverse(!this.reverse);
      else if (kind === 'steer') this.setSteer(Number(id));
      else if (kind === 'spin') this.setSpin(Number(id));
      else if (kind === 'lod') this.setLod(id === '' ? null : Number(id));
      else if (kind === 'turn') this.setTurn(!this.turning);
      else if (kind === 'daylight') this.setDaylight(id === '1');
      else if (kind === 'compare') void this.setCompare(id || null);
      else if (kind === 'pack') this.setPack(Number(id));
      else if (kind === 'use') this.useItem((id || null) as 'bandage' | 'aid' | 'med' | null);
      else if (kind === 'overlay') this.setOverlay(!this.compare.overlay);
      b.blur();
    });
    const pitch = el.querySelector<HTMLInputElement>('#lab-pitch')!;
    pitch.addEventListener('input', () => this.setAimPitch(Number(pitch.value)));
  }

  /** Reflect the current settings in the panel. */
  private apply() {
    if (!this.panel) return;
    const cur: Record<string, string> = {
      state: this.state, weapon: this.weapon ?? '', pack: String(this.pack), use: this.g.player.useItem ?? '-', dir: this.dir.id, slow: String(this.g.timeScale), view: this.view, focus: this.focus, car: this.car,
      carview: this.carView, lights: this.lights ?? '', steer: String(this.steer), spin: String(this.spin), lod: this.lod === null ? '' : String(this.lod),
      brake: this.brake ? '1' : '0', reverse: this.reverse ? '1' : '0', turn: this.turning && this.car === 'turntable' ? '1' : '0', daylight: this.daylight ? '1' : '0',
    };
    for (const b of this.panel.querySelectorAll<HTMLButtonElement>('button[data-kind]')) {
      const k = b.dataset.kind!;
      if (k in cur) b.setAttribute('aria-pressed', String(cur[k] === b.dataset.id));
      else if (k === 'compare') b.setAttribute('aria-pressed', String(this.compare.active ? this.compare.clip === b.dataset.id : false));
      else if (k === 'overlay') b.setAttribute('aria-pressed', String(this.compare.overlay));
    }
    this.panel.querySelector('#lab-pitch-out')!.textContent = `${Math.round((this.aimPitch * 180) / Math.PI)}°`;
    this.panel.querySelector<HTMLInputElement>('#lab-pitch')!.value = String(Math.round((this.aimPitch * 180) / Math.PI));
  }

  private readoutText(): string {
    const g = this.g, p = g.player, v = g.vehicle;
    if (this.compare.active) return this.compare.readout();
    const lines = [
      `character  ${p.motor.horizontalSpeed().toFixed(2)} m/s  ${p.motor.grounded ? 'grounded' : 'airborne'}${p.motor.crouched ? '  crouched' : ''}`,
      p.weapon ? `weapon     ${p.weapon.def.name}  grip ${(p.rig.holdError.right * 1000).toFixed(1)} mm  fore-end ${(p.rig.holdError.left * 1000).toFixed(1)} mm` : 'weapon     none',
    ];
    lines.push(p.rig.describe());
    lines.push(`backpack   ${this.pack ? `level ${this.pack}` : 'none'}, carrying ${p.load}/${p.capacity}`);
    if (p.useItem) lines.push(`using      ${p.useItem} ${(p.useProgress * 100).toFixed(0)}%  (${p.useLeft.toFixed(1)} s left), health ${p.hp.toFixed(0)}`);
    if (this.extraReadout) lines.push(this.extraReadout());
    if (v) {
      const L = v.assets.look.lampLevels, st = v.lightState();
      lines.push(`car        ${(v.speed * 3.6).toFixed(0)} km/h  ${v.wheelReadout()}`);
      lines.push(`           detail level ${v.lod} (${Math.round(v.assets.levels[v.lod].triangles).toLocaleString('en-US')} triangles)`);
      lines.push(`           lights ${st.mode}${st.brake ? ' + brake' : ''}${st.reverse ? ' + reverse' : ''}: strip ${L.drl.toFixed(1)} beam ${L.head.toFixed(1)} amber ${L.amber.toFixed(1)} tail ${L.tail.toFixed(1)} brake ${L.brake.toFixed(1)} reverse ${L.reverse.toFixed(1)}`);
    }
    return lines.join('\n');
  }
}

const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0), _right = new THREE.Vector3(1, 0, 0);

/** Flat floor with a 1 m grid (bold every 5 m), drawn in the shader so it stays crisp at any distance. */
function gridMaterial(): THREE.Material {
  const m = new THREE.MeshStandardMaterial({ color: 0x8b9692, roughness: 0.92, metalness: 0 });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLabPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLabPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vLabPos;
        float labLine(vec2 p, float cell, float width) {
          vec2 g = abs(fract(p / cell - 0.5) - 0.5) * cell;
          vec2 w = fwidth(p) * width;
          vec2 l = smoothstep(w, vec2(0.0), g);
          return max(l.x, l.y);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float fine = labLine(vLabPos.xz, 1.0, 1.1) * 0.28;
        float bold = labLine(vLabPos.xz, 5.0, 1.6) * 0.55;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.12, 0.17, 0.15), max(fine, bold));`);
  };
  return m;
}

/** A plain clear-sky environment for reflections: blue overhead, pale at the horizon, a sun, warm ground. */
function daylightEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const W = 512, H = 256;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  const sky = g.createLinearGradient(0, 0, 0, H / 2);
  sky.addColorStop(0, '#2f63c4'); sky.addColorStop(0.7, '#7ea8de'); sky.addColorStop(1, '#b4c8e2');
  g.fillStyle = sky; g.fillRect(0, 0, W, H / 2);
  const ground = g.createLinearGradient(0, H / 2, 0, H);
  ground.addColorStop(0, '#6e6b64'); ground.addColorStop(1, '#4a4842');
  g.fillStyle = ground; g.fillRect(0, H / 2, W, H / 2);
  // the sun
  const sx = W * 0.62, sy = H * 0.2;
  const sun = g.createRadialGradient(sx, sy, 0, sx, sy, 46);
  sun.addColorStop(0, 'rgba(255,252,240,1)'); sun.addColorStop(0.18, 'rgba(255,246,220,0.95)'); sun.addColorStop(1, 'rgba(255,240,200,0)');
  g.fillStyle = sun; g.fillRect(sx - 46, sy - 46, 92, 92);
  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  const pm = new THREE.PMREMGenerator(renderer);
  const env = pm.fromEquirectangular(tex).texture;
  pm.dispose();
  tex.dispose();
  return env;
}

export function startLab(game: Game): Lab {
  const lab = new Lab(game);
  lab.start();
  return lab;
}
