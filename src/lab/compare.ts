import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { Game } from '../game/game';
import { CharacterRig } from '../entities/character';
import { loadAnimSet } from '../entities/danm';

/**
 * Source-vs-retarget comparison for the animation lab. Three figures play the same clip at the same moment:
 *   - the SOURCE animation on its own skeleton (the CC0 Mesh2Motion rig, drawn as a stick figure - the files carry
 *     no mesh), scaled so its legs are as long as our character's;
 *   - our character with the PLAIN RETARGET of that clip (source timing, nothing altered);
 *   - our character with the GAME CLIP (the gait rebuilt for the game's speed).
 * The source stick figure can also be laid over the two characters. Every frame the same body measurements are
 * taken from all three and listed side by side; `report` runs a whole cycle and lists every difference.
 */

const SRC_URL = './tools/anim-src/mesh2motion/';
/** Our bone -> source bone. */
const MAP: Record<string, string> = {
  Hips: 'pelvis', Spine: 'spine_01', Chest: 'spine_03', Neck: 'neck_01', Head: 'head',
  ArmL: 'upperarm_l', ForeArmL: 'lowerarm_l', HandL: 'hand_l', ArmR: 'upperarm_r', ForeArmR: 'lowerarm_r', HandR: 'hand_r',
  ThighL: 'thigh_l', ShinL: 'calf_l', FootL: 'foot_l', LeftToeBase: 'ball_l', ThighR: 'thigh_r', ShinR: 'calf_r', FootR: 'foot_r', RightToeBase: 'ball_r',
};
const SPACING = 1.5;
const GOLD = 0xffc45e;

export interface Measure { key: string; label: string; unit: 'cm' | 'deg'; source: number; plain: number; game: number }
export interface DiffRow {
  key: string; label: string; unit: string;
  /** Range over the cycle on each figure. */
  sourceRange: number; plainRange: number; gameRange: number;
  /** Largest difference to the source at the same moment, after removing the average offset; and that offset. */
  plainDiff: number; plainOffset: number; gameDiff: number; gameOffset: number;
}

type Getter = (name: string) => THREE.Vector3;
const deg = (r: number) => (r * 180) / Math.PI;

/** The same measurements from any of the three figures. `p(name)` = joint position relative to the figure's spot. */
function measure(p: Getter, k: number): Record<string, number> {
  const out: Record<string, number> = {};
  const hipL = p('ThighL'), hipR = p('ThighR');
  const hj = hipL.clone().add(hipR).multiplyScalar(0.5);
  out.hipHeight = hj.y * k * 100;
  out.hipSide = hj.x * k * 100;
  out.headHeight = p('Head').y * k * 100;
  const neck = p('Neck');
  out.lean = deg(Math.atan2(neck.z - hj.z, neck.y - hj.y));
  for (const s of ['L', 'R']) {
    const hip = s === 'L' ? hipL : hipR, knee = p(`Shin${s}`), ankle = p(`Foot${s}`), toe = p(s === 'L' ? 'LeftToeBase' : 'RightToeBase');
    out[`footFwd${s}`] = (ankle.z - hj.z) * k * 100;
    out[`footUp${s}`] = ankle.y * k * 100;
    out[`footSide${s}`] = ankle.x * k * 100;
    out[`toeUp${s}`] = toe.y * k * 100;
    out[`knee${s}`] = 180 - deg(hip.clone().sub(knee).angleTo(ankle.clone().sub(knee)));
    out[`footPitch${s}`] = deg(Math.atan2(toe.y - ankle.y, toe.z - ankle.z));
    const sh = p(`Arm${s}`), el = p(`ForeArm${s}`), hand = p(`Hand${s}`);
    out[`elbow${s}`] = 180 - deg(sh.clone().sub(el).angleTo(hand.clone().sub(el)));
    out[`armSwing${s}`] = deg(Math.atan2(el.z - sh.z, sh.y - el.y)); // upper arm forward (+) / back (-) of straight down
    out[`armOut${s}`] = deg(Math.atan2(Math.abs(el.x - sh.x), sh.y - el.y)); // upper arm away from the body
    out[`handFwd${s}`] = (hand.z - sh.z) * k * 100;
  }
  return out;
}

const LABELS: [string, string, 'cm' | 'deg'][] = [
  ['hipHeight', 'hip joints, height', 'cm'], ['hipSide', 'hip joints, side to side', 'cm'], ['headHeight', 'head, height', 'cm'], ['lean', 'torso lean forward', 'deg'],
  ['footFwdL', 'left ankle, ahead of hips', 'cm'], ['footUpL', 'left ankle, height', 'cm'], ['footSideL', 'left ankle, sideways', 'cm'], ['toeUpL', 'left toe joint, height', 'cm'], ['kneeL', 'left knee bend', 'deg'], ['footPitchL', 'left foot pitch', 'deg'],
  ['footFwdR', 'right ankle, ahead of hips', 'cm'], ['footUpR', 'right ankle, height', 'cm'], ['footSideR', 'right ankle, sideways', 'cm'], ['toeUpR', 'right toe joint, height', 'cm'], ['kneeR', 'right knee bend', 'deg'], ['footPitchR', 'right foot pitch', 'deg'],
  ['elbowL', 'left elbow bend', 'deg'], ['armSwingL', 'left upper arm, forward of down', 'deg'], ['armOutL', 'left upper arm, out from body', 'deg'], ['handFwdL', 'left hand, ahead of shoulder', 'cm'],
  ['elbowR', 'right elbow bend', 'deg'], ['armSwingR', 'right upper arm, forward of down', 'deg'], ['armOutR', 'right upper arm, out from body', 'deg'], ['handFwdR', 'right hand, ahead of shoulder', 'cm'],
];

interface Source {
  file: string;
  holder: THREE.Group;
  mixer: THREE.AnimationMixer;
  duration: number;
  bones: Map<string, THREE.Object3D>;
  pairs: [THREE.Object3D, THREE.Object3D][];
  /** World position of every joint at the moment being shown. */
  pos: Map<THREE.Object3D, THREE.Vector3>;
}

export class Compare {
  active = false;
  clip = 'walk';
  /** Position in the game clip's cycle, 0..1. */
  phase = 0;
  overlay = true;
  readonly center = new THREE.Vector3();
  private group = new THREE.Group();
  private rigGame: CharacterRig;
  private rigPlain: CharacterRig | null = null;
  private plainLabel = 'plain retarget';
  private source: Source | null = null;
  private sources = new Map<string, Source>();
  private lines: THREE.LineSegments;
  private overlays: THREE.LineSegments[] = [];
  private joints: THREE.Points;
  /** Source leg length -> ours. */
  private scale = 1;
  private labels: THREE.Sprite[] = [];
  private loader = new GLTFLoader();

  constructor(private g: Game) {
    this.loader.setMeshoptDecoder(MeshoptDecoder);
    this.group.visible = false;
    g.engine.scene.add(this.group);
    this.rigGame = new CharacterRig(g.assets);
    this.group.add(this.rigGame.root);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(80 * 6), 3));
    const mat = (opacity: number) => new THREE.LineBasicMaterial({ color: GOLD, transparent: true, opacity, depthTest: false });
    this.lines = new THREE.LineSegments(geo, mat(1));
    this.joints = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xffffff, size: 5, sizeAttenuation: false, depthTest: false, transparent: true }));
    for (const o of [this.lines, this.joints]) { o.frustumCulled = false; o.renderOrder = 20; this.group.add(o); }
    for (let i = 0; i < 2; i++) {
      const o = new THREE.LineSegments(geo, mat(0.75));
      o.frustumCulled = false; o.renderOrder = 20;
      this.overlays.push(o);
      this.group.add(o);
    }
  }

  /** The figures stand in a file along their walking direction (+Z), so a side-on camera sees them in a row. */
  private zOf(i: number) { return this.center.z - (i - 1) * SPACING; }

  private async loadSource(file: string): Promise<Source> {
    const had = this.sources.get(file);
    if (had) return had;
    const gltf = await this.loader.loadAsync(`${SRC_URL}${file}.glb`);
    const holder = new THREE.Group();
    holder.add(gltf.scene);
    holder.visible = false; // only its skeleton is used; the stick figure is drawn from the joint positions
    const bones = new Map<string, THREE.Object3D>();
    gltf.scene.traverse((o) => bones.set(o.name === 'Head' ? 'head' : o.name, o));
    const pairs: [THREE.Object3D, THREE.Object3D][] = [];
    const root = bones.get('pelvis')!;
    root.traverse((o) => { if (o !== root && o.parent && !/_0[234]|leaf|thumb|index|middle|ring|pinky/.test(o.name)) pairs.push([o.parent, o]); });
    const mixer = new THREE.AnimationMixer(gltf.scene);
    mixer.clipAction(gltf.animations[0]).play();
    this.group.add(holder);
    const pos = new Map<THREE.Object3D, THREE.Vector3>();
    root.traverse((o) => pos.set(o, new THREE.Vector3()));
    const src: Source = { file, holder, mixer, duration: gltf.animations[0].duration, bones, pairs, pos };
    this.sources.set(file, src);
    return src;
  }

  /** Start comparing `clip` at `where`. `plainUrl` swaps the middle figure's clip file (e.g. an older retarget). */
  async show(clip: string, where: THREE.Vector3, plainUrl?: string) {
    const meta = this.rigGame.clipMeta(clip);
    if (!meta?.source) throw new Error(`no source recorded for clip ${clip}`);
    this.center.copy(where);
    if (!this.rigPlain || plainUrl) {
      const anims = await loadAnimSet(plainUrl ?? './models/shooter-anims-raw.bin');
      if (this.rigPlain) this.rigPlain.dispose();
      this.rigPlain = new CharacterRig({ ...this.g.assets, anims, grip: undefined }, true);
      this.plainLabel = plainUrl ? 'previous retarget' : 'plain retarget';
      this.group.add(this.rigPlain.root);
    }
    // rest measurements: leg lengths on both skeletons give the scale between them
    const src = await this.loadSource(meta.source);
    src.mixer.setTime(0);
    src.holder.position.set(0, 0, 0); src.holder.scale.setScalar(1); src.holder.updateMatrixWorld(true);
    const d = (a: string, b: string) => src.bones.get(a)!.getWorldPosition(new THREE.Vector3()).distanceTo(src.bones.get(b)!.getWorldPosition(new THREE.Vector3()));
    const legS = d('thigh_l', 'calf_l') + d('calf_l', 'foot_l');
    const b = this.rigGame.bones;
    const legT = b.ShinL.position.length() + b.FootL.position.length();
    this.scale = legT / legS;
    this.source = src;
    this.clip = clip;
    this.active = true;
    this.group.visible = true;
    this.buildLabels();
    this.pose();
  }

  hide() {
    this.active = false;
    this.group.visible = false;
  }

  private buildLabels() {
    for (const s of this.labels) { this.group.remove(s); s.material.map?.dispose(); s.material.dispose(); }
    this.labels = [];
    const texts = ['source skeleton', this.plainLabel, 'game clip'];
    texts.forEach((t, i) => {
      const c = document.createElement('canvas');
      c.width = 384; c.height = 64;
      const x = c.getContext('2d')!;
      x.font = '600 30px ui-sans-serif, system-ui, sans-serif';
      x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillStyle = i === 0 ? '#ffc45e' : '#f1f5f3';
      x.fillText(t, 192, 32);
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true }));
      sp.scale.set(1.2, 0.2, 1);
      sp.position.set(this.center.x, 2.05, this.zOf(i));
      sp.renderOrder = 21;
      this.labels.push(sp);
      this.group.add(sp);
    });
  }

  /** Source-clip phase that corresponds to the game clip's phase `u` (the gaits are re-timed inside the cycle). */
  private sourcePhase(u: number): number {
    const map = this.rigGame.clipMeta(this.clip)?.phaseMap;
    if (!map) return u;
    const x = Math.min(31.999, Math.max(0, (((u % 1) + 1) % 1) * 32)), j = Math.floor(x);
    return map[j] + (map[j + 1] - map[j]) * (x - j);
  }

  /** Put all three figures at the current phase. */
  pose() {
    const src = this.source, plain = this.rigPlain;
    if (!src || !plain) return;
    const meta = this.rigGame.clipMeta(this.clip)!;
    const loop = meta.loop, u = loop ? this.phase : Math.min(0.999, this.phase);
    const ph = this.sourcePhase(u);
    const period = meta.sourcePeriod ?? src.duration;
    const wrapped = loop ? ((ph % 1) + 1) % 1 : Math.min(1, Math.max(0, ph));
    src.holder.position.set(this.center.x, this.center.y, this.zOf(0));
    src.holder.scale.setScalar(this.scale);
    const sample = (t: number, mix: number) => {
      src.mixer.setTime(Math.min(Math.max(t, 0), src.duration - 1e-4));
      src.holder.updateMatrixWorld(true);
      for (const [o, v] of src.pos) { if (mix >= 1) v.setFromMatrixPosition(o.matrixWorld); else v.lerp(_a.setFromMatrixPosition(o.matrixWorld), mix); }
    };
    const t = wrapped * period;
    sample(t, 1);
    // the source files leave out a loop's closing frame: between the last key and the start, ease from one to the other
    if (loop && t > src.duration && period > src.duration) sample(0, (t - src.duration) / (period - src.duration));
    // the middle figure's clips are source-timed; a gait clip in the plain set starts at the same left-foot plant
    const pm = plain.clipMeta(this.clip);
    plain.root.position.set(this.center.x, this.center.y, this.zOf(1));
    plain.root.rotation.y = 0;
    if (pm) plain.playClip(this.clip, pm.phaseMap ? ph - pm.phaseMap[0] : ph);
    plain.root.visible = !!pm;
    this.rigGame.root.position.set(this.center.x, this.center.y, this.zOf(2));
    this.rigGame.root.rotation.y = 0;
    this.rigGame.playClip(this.clip, u);
    // stick figure
    const pos = this.lines.geometry.getAttribute('position') as THREE.BufferAttribute;
    let i = 0;
    for (const [a, c] of src.pairs) {
      if (i >= pos.count - 1) break;
      const pa = src.pos.get(a)!, pb = src.pos.get(c)!;
      pos.setXYZ(i++, pa.x, pa.y, pa.z); pos.setXYZ(i++, pb.x, pb.y, pb.z);
    }
    this.lines.geometry.setDrawRange(0, i);
    pos.needsUpdate = true;
    this.overlays.forEach((o, k) => {
      o.visible = this.overlay;
      o.position.set(0, 0, -(k + 1) * SPACING);
    });
  }

  frame(dt: number) {
    if (!this.active) return;
    const meta = this.rigGame.clipMeta(this.clip)!;
    this.phase = (this.phase + dt / meta.duration) % 1;
    this.pose();
  }

  private getters(): { source: Getter; plain: Getter; game: Getter } {
    const src = this.source!;
    const from = (z: number, get: (n: string) => THREE.Object3D) => (name: string) => get(name).getWorldPosition(new THREE.Vector3()).sub(_o.set(this.center.x, this.center.y, z));
    return {
      source: (name: string) => src.pos.get(src.bones.get(MAP[name])!)!.clone().sub(_o.set(this.center.x, this.center.y, this.zOf(0))),
      plain: from(this.zOf(1), (n) => (this.rigPlain!.bones as any)[n]),
      game: from(this.zOf(2), (n) => (this.rigGame.bones as any)[n]),
    };
  }

  /** Measurements of the three figures as they stand now (the source is already drawn at our leg length). */
  measureNow(): Measure[] {
    const g = this.getters();
    const s = measure(g.source, 1), p = this.rigPlain!.root.visible ? measure(g.plain, 1) : null, q = measure(g.game, 1);
    return LABELS.map(([key, label, unit]) => ({ key, label, unit, source: s[key], plain: p ? p[key] : NaN, game: q[key] }));
  }

  /** A whole cycle, sampled `n` times: for every measurement, how the two characters differ from the source. */
  report(n = 96): { clip: string; source: string; middle: string; rows: DiffRow[] } {
    const keep = this.phase;
    const series: Measure[][] = [];
    for (let i = 0; i < n; i++) { this.phase = i / n; this.pose(); series.push(this.measureNow()); }
    this.phase = keep;
    this.pose();
    const rows = LABELS.map(([key, label, unit], r) => {
      const col = (k: 'source' | 'plain' | 'game') => series.map((m) => m[r][k]);
      const range = (a: number[]) => Math.max(...a) - Math.min(...a);
      const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
      const s = col('source'), p = col('plain'), q = col('game');
      const diff = (a: number[]) => { const off = mean(a) - mean(s); return { off, max: Math.max(...a.map((v, i) => Math.abs(v - off - s[i]))) }; };
      const dp = diff(p), dq = diff(q);
      return { key, label, unit, sourceRange: range(s), plainRange: range(p), gameRange: range(q), plainDiff: dp.max, plainOffset: dp.off, gameDiff: dq.max, gameOffset: dq.off };
    });
    return { clip: this.clip, source: this.source!.file, middle: this.plainLabel, rows };
  }

  /** Text for the lab's readout panel. */
  readout(): string {
    if (!this.active || !this.source) return '';
    const meta = this.rigGame.clipMeta(this.clip)!;
    const m = this.measureNow();
    const f = (v: number) => (Number.isFinite(v) ? v.toFixed(1) : '-').padStart(7);
    const lines = [
      `comparing  ${this.clip}  (source file ${this.source.file}.glb)`,
      `phase      ${this.phase.toFixed(3)} of the game clip = ${(((this.sourcePhase(this.phase) % 1) + 1) % 1).toFixed(3)} of the source`,
      `lengths    game clip ${meta.duration.toFixed(2)} s, source ${(meta.sourcePeriod ?? 0).toFixed(2)} s`,
      '',
      `${''.padEnd(27)}${'source'.padStart(7)}${'plain'.padStart(7)}${'game'.padStart(7)}`,
    ];
    for (const r of m) lines.push(`${`${r.label} (${r.unit})`.padEnd(27).slice(0, 27)}${f(r.source)}${f(r.plain)}${f(r.game)}`);
    return lines.join('\n');
  }
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _o = new THREE.Vector3();
