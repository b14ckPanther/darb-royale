import * as THREE from 'three';
import type { Game } from '../game/game';
import { Combatant } from '../entities/combatant';
import { GROUP } from '../physics/physics';
import { makeWeapon, WEAPONS, type WeaponId } from '../game/weapons';
import type { Intents } from '../core/input';
import type { Vehicle } from '../entities/vehicle';
import { MOVE } from '../config/tuning';
import { Compare } from './compare';
import './lab.css';

/**
 * Animation lab (/lab). The real game runs underneath - same player, motor, rig, weapons, camera and Toyota - but on
 * a flat, evenly lit studio floor far outside the district, with a button for every movement state, a slow-motion
 * control and an orbit camera. Nothing here is a mock-up: what moves in the lab is what moves in a match.
 */

/** Studio floor: centre, size. The grid is 1 m (bold every 5 m) so foot sliding is easy to see. */
const STAGE = { x: 600, z: 0, width: 80, length: 640 };

export type LabState = 'idle' | 'walk' | 'run' | 'sprint' | 'crouch' | 'crouch-walk' | 'jump' | 'aim' | 'aim-walk' | 'reload';
export type CarMode = 'parked' | 'circle' | 'slalom' | 'stop-go' | 'bounce';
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
  { id: 'parked', label: 'Parked' }, { id: 'circle', label: 'Circle' }, { id: 'slalom', label: 'Slalom' }, { id: 'stop-go', label: 'Stop / go' }, { id: 'bounce', label: 'Bounce' },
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
  setCar(mode: CarMode) { this.car = mode; this.carT = 0; this.apply(); }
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

  private driveCar(dt: number) {
    const v = this.g.vehicle as Vehicle | null;
    if (!v || v.destroyed) return;
    this.carT += dt;
    const t = this.carT;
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
      <header><h1>Animation lab</h1><p>Real game character, weapon and Toyota on a flat floor. Drag to orbit, scroll to zoom.</p></header>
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
      ${group('Camera', btn('view', 'orbit', 'Orbit') + btn('view', 'first-person', 'First person') + btn('focus', 'character', 'Look at character') + btn('focus', 'car', 'Look at Toyota'))}
      <section><h2>Aim pitch <output id="lab-pitch-out">0°</output></h2><input id="lab-pitch" type="range" min="-60" max="60" value="0" step="1" /></section>
      ${group('Toyota', CAR_MODES.map((m) => btn('car', m.id, m.label)).join(''))}
      <pre class="readout"></pre>`;
    document.body.appendChild(el);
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
    if (v) lines.push(`Toyota     ${(v.speed * 3.6).toFixed(0)} km/h  ${v.wheelReadout()}`);
    return lines.join('\n');
  }
}

const _v = new THREE.Vector3();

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

export function startLab(game: Game): Lab {
  const lab = new Lab(game);
  lab.start();
  return lab;
}
