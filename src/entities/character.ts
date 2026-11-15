import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { loadAnimSet, type AnimSet, type ClipMeta } from './danm';
import { solveTwoBone, solveLegInPlace, rotateWorld, setWorldQuaternion } from './ik';
import { clamp, damp, dampAngle, angleDelta, lerp, smoothstep } from '../core/math';

export interface CharacterAssets {
  scene: THREE.Object3D;
  /** CC0 shooter animation set retargeted onto this skeleton (see scripts/bake-anims.mjs and CREDITS.md). */
  anims: AnimSet;
  height: number;
  /** How a long gun sits in the hands, measured once from the set's shouldered pose (see calibrateGrip). */
  grip?: { mountQ: THREE.Quaternion; leftQ: THREE.Quaternion };
}

export async function loadCharacterAssets(onProgress?: (f: number) => void): Promise<CharacterAssets> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const [gltf, anims] = await Promise.all([
    loader.loadAsync('./models/character.glb', (e) => onProgress?.(e.total ? e.loaded / e.total : 0)),
    loadAnimSet(),
  ]);
  const scene = gltf.scene;
  scene.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (m.isMesh) {
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mt of mats as THREE.MeshStandardMaterial[]) {
        mt.envMapIntensity = 0.9;
        if (mt.map) mt.map.anisotropy = 4;
      }
    }
  });
  const box = new THREE.Box3().setFromObject(scene);
  return { scene, anims, height: box.max.y - box.min.y };
}

export interface PoseInput {
  dt: number;
  /** Horizontal speed (m/s) and world move direction yaw. */
  speed: number;
  moveYaw: number;
  /** Where the character is looking/aiming (world yaw + pitch, pitch up positive). */
  aimYaw: number;
  aimPitch: number;
  grounded: boolean;
  swimming: boolean;
  crouch: boolean;
  sprint: boolean;
  /** Upper body in combat stance: face aim yaw and hold a weapon. */
  armed: boolean;
  /** 0 = low ready, 1 = shouldered and aiming. */
  aim: number;
  seated: boolean;
  dropping: boolean;
  vy: number;
  /** Recoil kick 0..1 (decays outside). */
  recoil: number;
  /** First-person: hide the head and anchor the weapon to the camera. */
  firstPerson: boolean;
  /** Camera world position/quaternion for first-person weapon anchoring. */
  camPos?: THREE.Vector3;
  camQuat?: THREE.Quaternion;
  reloadT: number; // 0..1 progress, 0 when not reloading
  healing: boolean;
}

const BONES = ['Hips', 'Spine', 'Spine1', 'Chest', 'Neck', 'Head', 'ArmL', 'ForeArmL', 'HandL', 'ArmR', 'ForeArmR', 'HandR',
  'ThighL', 'ShinL', 'FootL', 'ThighR', 'ShinR', 'FootR', 'LeftToeBase', 'RightToeBase'] as const;
type BoneName = (typeof BONES)[number];

const UP = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion(), _q4 = new THREE.Quaternion();
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const _e = new THREE.Euler();
const _cF = new THREE.Vector3(), _cP = new THREE.Vector3(), _cK = new THREE.Vector3();
const _cQ = new THREE.Quaternion();
const IDENTITY = new THREE.Quaternion();

/** Weapon hold description, supplied by the weapon definition. */
export interface HoldSpec {
  /** Local grip / support-hand points on the weapon model (weapon space: -Z forward, +Y up). */
  grip: THREE.Vector3;
  fore: THREE.Vector3;
  /** Offset of the weapon origin from the chest anchor in aim space when shouldered (unused by the clip-driven hold). */
  aimOffset: THREE.Vector3;
  /** First-person offset from the camera. */
  fpOffset: THREE.Vector3;
}

const DEFAULT_MUZZLE = new THREE.Vector3(0, 0.03, -0.55);
/**
 * Where a held object sits in the palm, in hand-bone space (from the rig's own metadata: `extras.rig.grip`).
 * The right palm faces +X, the left one -X.
 */
const PALM_R = new THREE.Vector3(0.03, -0.0937, 0.0207);
const PALM_L = new THREE.Vector3(-0.03, -0.0937, 0.0207);

/** Clips that follow the gait cycle (their time comes from the shared stride phase, so feet stay in step). */
const GAIT = new Set(['walk', 'jog', 'run', 'sprint', 'crouchWalk', 'rifleWalk', 'rifleRun']);
/** Furthest a planted foot may be held away from where the clip has it (metres) before it is let go. */
const MAX_PLANT_PULL = 0.22;
/** How hard the floor takes hold of a foot that is put down while still moving over it (m/s^2). */
const PLANT_GRIP = 150;
/** How fast a hold runs out after the foot lifts (1/s). */
const PLANT_RELEASE = 16;
/** Upper-body clips placed by hand each frame instead of by the cross-fader. */
const AIM_POSE = 'rifleFire', RELOAD = 'rifleReload';

interface Player {
  meta: ClipMeta;
  lower: THREE.AnimationAction;
  upper: THREE.AnimationAction;
  /** Smoothed and target weights for the lower (legs) and upper (torso, arms) halves. */
  wl: number; wu: number; tl: number; tu: number;
  /** Rate of change of the smoothed weights (they follow their targets like a critically damped spring). */
  vl: number; vu: number;
  time: number;
}

/**
 * Animated character. Legs and torso are driven by the retargeted CC0 shooter set:
 *   - legs: one gait clip chosen by ground speed (see legMix). Unarmed: walk (built for 1.5 m/s) - jog (2.8) - run
 *     (5.0) - sprint (7.4). Armed: rifle walk (1.5) - rifle jog (2.6, the aim-and-move speed) - then the run / sprint
 *     legs under the rifle torso (no CC0 rifle clip runs that fast). Every clip is built for its speed
 *     (scripts/bake-anims.mjs); at other speeds cadence and stride length are both adjusted so that one stride covers
 *     exactly the ground travelled, and a planted foot is held on its spot in the world with leg IK until it lifts;
 *   - torso and arms: the same clips when unarmed, the rifle set (idle / walk / run / shouldered / reload) when armed;
 *   - on top: the spine turns and pitches the upper body towards the camera's aim, the weapon (a child of the right
 *     hand) is lined up with the aim, and the left hand is held on the weapon with IK.
 */
export class CharacterRig {
  readonly root = new THREE.Group();
  readonly model: THREE.Object3D;
  readonly bones = {} as Record<BoneName, THREE.Bone>;
  readonly meshes: THREE.SkinnedMesh[] = [];
  readonly mixer: THREE.AnimationMixer;
  /**
   * Parent for the held weapon model. It is a child of the right-hand bone, so the weapon goes wherever that hand
   * goes; the left hand is then brought to the weapon with IK (see poseWeapon).
   */
  readonly weaponMount = new THREE.Group();
  private readonly wantPos = new THREE.Vector3();
  private readonly wantQuat = new THREE.Quaternion();
  private readonly armRestL = new THREE.Vector3();
  private readonly armRestR = new THREE.Vector3();
  /** Diagnostics for tests and the lab: palm-to-grip and left-palm-to-target distances after the last update (metres). */
  readonly holdError = { right: 0, left: 0 };
  /** Where the left hand is being held this frame, in weapon space (the fore-end, or the magazine during a reload). */
  readonly leftTarget = new THREE.Vector3();
  /** Every bone of the skeleton and the pose the clips gave it this frame (see the note in update). */
  private allBones: THREE.Bone[] = [];
  private clean: Float32Array;
  private players = new Map<string, Player>();
  private list: Player[] = [];
  /** Position in the stride cycle, 0..1 (0 = left foot about to plant, 0.5 = right foot). */
  gaitPhase = 0;
  /** Seconds per stride cycle chosen for the current speed (diagnostics). */
  gaitPeriod = 1;
  /** Scale on the feet's fore-aft reach this frame: with the cadence it makes the stride cover the ground travelled. */
  strideWarp = 1;
  /** Which gait the legs are in (switched with hysteresis, see legMix). */
  private gear = { jog: false, run: false, sprint: false, free: false };
  /** Share of the legs' pose that comes from gait clips (the rest is an idle). */
  private gaitShare = 0;
  /** Foot planting: the world spot of the sole point that carries each planted foot, that point (foot space), and how far the ankle is held from where the clip has it. */
  private readonly feet = (['L', 'R'] as const).map((key) => ({ key, thigh: `Thigh${key}` as BoneName, shin: `Shin${key}` as BoneName, foot: `Foot${key}` as BoneName, toe: (key === 'L' ? 'LeftToeBase' : 'RightToeBase') as BoneName, lock: new THREE.Vector3(), point: new THREE.Vector3(), off: new THREE.Vector3(), vel: new THREE.Vector3(), locked: false }));
  private readonly lastRoot = new THREE.Vector3();
  /** Diagnostics: is each foot planted this frame, and the largest pull applied (metres). */
  readonly plant = { L: false, R: false, pull: 0 };
  private legYaw = 0;
  private backward = false;
  private aimAmt = 0;
  private armedAmt = 0;
  private landT = 0;
  private lean = 0;
  private headScale = 1;
  private prevGrounded = true;
  private fresh = true;
  private fresh2 = true;
  /** Set when a foot plants; consumed by gameplay for footstep audio. */
  footstep = false;
  hold: HoldSpec | null = null;
  /** Muzzle position in weapon space. */
  muzzleLocal = DEFAULT_MUZZLE.clone();
  /** World position of the weapon muzzle after the last update. */
  readonly muzzle = new THREE.Vector3();
  readonly headPos = new THREE.Vector3();
  yaw = 0;
  private dissolveUniform = { value: 0 };
  lodFar = false;
  private grip: { mountQ: THREE.Quaternion; leftQ: THREE.Quaternion };

  /** `partial`: accept a clip file that lacks some clips (the lab plays older clip files with playClip only). */
  constructor(assets: CharacterAssets, partial = false) {
    this.model = SkeletonUtils.clone(assets.scene);
    this.root.add(this.model);
    this.model.traverse((o) => {
      if ((o as THREE.Bone).isBone) this.allBones.push(o as THREE.Bone);
      if ((o as THREE.Bone).isBone && (BONES as readonly string[]).includes(o.name)) this.bones[o.name as BoneName] = o as THREE.Bone;
      const sm = o as THREE.SkinnedMesh;
      if (sm.isSkinnedMesh) {
        this.meshes.push(sm);
        // Per-instance materials so dissolve / tint never leak between characters.
        sm.material = Array.isArray(sm.material) ? sm.material.map((m) => m.clone()) : sm.material.clone();
      }
    });
    this.clean = new Float32Array(this.allBones.length * 4 + 3);
    this.saveClean();
    this.mixer = new THREE.AnimationMixer(this.model);
    for (const [name, c] of assets.anims.clips) {
      const mk = (clip: THREE.AnimationClip) => {
        const a = this.mixer.clipAction(clip);
        a.setLoop(THREE.LoopRepeat, Infinity);
        a.timeScale = 0; // clip time is set explicitly every frame (see update)
        a.weight = 0;
        a.play();
        return a;
      };
      const p: Player = { meta: c.meta, lower: mk(c.lower), upper: mk(c.upper), wl: 0, wu: 0, tl: 0, tu: 0, vl: 0, vu: 0, time: 0 };
      this.players.set(name, p);
      this.list.push(p);
    }
    for (const need of ['idle', 'walk', 'jog', 'run', 'sprint', 'crouchIdle', 'crouchWalk', 'air', 'fall', 'swim', 'tread', 'drive', 'rifleIdle', 'rifleWalk', 'rifleRun', AIM_POSE, RELOAD]) {
      if (!this.players.has(need) && !partial) throw new Error(`animation set is missing the "${need}" clip`);
    }
    this.armRestL.copy(this.bones.ArmL.position);
    this.armRestR.copy(this.bones.ArmR.position);
    this.grip = assets.grip ?? (assets.grip = this.calibrateGrip());
    this.installDissolve();
    this.weaponMount.name = 'weaponMount';
    this.weaponMount.visible = false;
    this.bones.HandR.add(this.weaponMount);
    this.setPoseNow('idle');
  }

  /**
   * three.js only writes a bone when the blended clip value differs from the one it wrote last frame. Everything done
   * to the skeleton after the clips (aim, IK, landing) would therefore pile up frame after frame whenever the clip
   * pose stands still, as the shouldered pose does. So the clip pose is recorded right after the mixer runs and put
   * back before it runs again.
   */
  private saveClean() {
    const c = this.clean;
    for (let i = 0; i < this.allBones.length; i++) this.allBones[i].quaternion.toArray(c, i * 4);
    this.bones.Hips.position.toArray(c, this.allBones.length * 4);
  }

  private restoreClean() {
    const c = this.clean;
    for (let i = 0; i < this.allBones.length; i++) this.allBones[i].quaternion.fromArray(c, i * 4);
    this.bones.Hips.position.fromArray(c, this.allBones.length * 4);
  }

  /** Put one clip on the whole body at time 0 and evaluate it (construction, calibration). */
  private setPoseNow(name: string) {
    for (const p of this.list) {
      const w = p.meta.name === name ? 1 : 0;
      p.wl = p.wu = p.tl = p.tu = w;
      p.vl = p.vu = 0;
      p.lower.weight = p.upper.weight = w;
      p.lower.time = p.upper.time = p.time = 0;
    }
    this.restoreClean();
    this.mixer.update(0);
    this.saveClean();
    this.root.updateMatrixWorld(true);
  }

  /**
   * The rifle clips were authored around an imaginary rifle. Its barrel runs from the right palm to the left palm in
   * the shouldered pose; from that, derive how our weapon model must sit in the right hand and how the left hand is
   * turned relative to the weapon. Done once per skeleton and shared by every character.
   */
  private calibrateGrip() {
    this.root.position.set(0, 0, 0);
    this.root.quaternion.identity();
    this.setPoseNow(AIM_POSE);
    const b = this.bones;
    const palmR = PALM_R.clone().applyMatrix4(b.HandR.matrixWorld), palmL = PALM_L.clone().applyMatrix4(b.HandL.matrixWorld);
    const fwd = palmL.sub(palmR).normalize();
    const right = new THREE.Vector3().crossVectors(fwd, UP).normalize();
    const up = new THREE.Vector3().crossVectors(right, fwd).normalize();
    // weapon space: +X right, +Y up, -Z forward
    const weaponQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, fwd.clone().negate()));
    const mountQ = b.HandR.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(weaponQ);
    const leftQ = weaponQ.clone().invert().multiply(b.HandL.getWorldQuaternion(new THREE.Quaternion()));
    return { mountQ, leftQ };
  }

  /** Choose the weapon being held (null = unarmed) and seat it in the right hand. */
  setHold(hold: HoldSpec | null, muzzle?: THREE.Vector3) {
    this.hold = hold;
    if (muzzle) this.muzzleLocal.copy(muzzle);
    if (!hold) return;
    const m = this.weaponMount;
    m.quaternion.copy(this.grip.mountQ);
    m.position.copy(PALM_R).sub(_v.copy(hold.grip).applyQuaternion(m.quaternion)); // the grip sits in the palm
  }

  // ------------------------------------------------------------- dissolve (elimination)

  private installDissolve() {
    const u = this.dissolveUniform;
    for (const sm of this.meshes) {
      const mats = (Array.isArray(sm.material) ? sm.material : [sm.material]) as THREE.MeshStandardMaterial[];
      for (const m of mats) {
        m.onBeforeCompile = (shader) => {
          shader.uniforms.uDissolve = u;
          shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nvarying vec3 vDisPos;')
            .replace('#include <skinning_vertex>', '#include <skinning_vertex>\nvDisPos = transformed;');
          shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>
              varying vec3 vDisPos; uniform float uDissolve;
              float dHash(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
              float dNoise(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
                return mix(mix(mix(dHash(i), dHash(i+vec3(1,0,0)), f.x), mix(dHash(i+vec3(0,1,0)), dHash(i+vec3(1,1,0)), f.x), f.y),
                           mix(mix(dHash(i+vec3(0,0,1)), dHash(i+vec3(1,0,1)), f.x), mix(dHash(i+vec3(0,1,1)), dHash(i+vec3(1,1,1)), f.x), f.y), f.z); }`)
            .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
              float dEdge = 0.0;
              if (uDissolve > 0.0) {
                float n = dNoise(vDisPos * 9.0) * 0.7 + dNoise(vDisPos * 23.0) * 0.3;
                float th = uDissolve * 1.25 - (vDisPos.y * 0.12);
                if (n < th) discard;
                dEdge = 1.0 - smoothstep(0.0, 0.11, n - th);
              }`)
            .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
              totalEmissiveRadiance += vec3(1.0, 0.72, 0.28) * dEdge * 7.0 + vec3(1.0, 0.8, 0.4) * uDissolve * 0.6;`);
        };
        m.customProgramCacheKey = () => 'dissolve';
      }
    }
  }

  setDissolve(v: number) {
    this.dissolveUniform.value = v;
  }

  /** Flat tint for bot outfits. */
  tint(color: THREE.Color, amount: number) {
    for (const sm of this.meshes) {
      const mats = (Array.isArray(sm.material) ? sm.material : [sm.material]) as THREE.MeshStandardMaterial[];
      for (const m of mats) m.color.lerp(color, amount);
    }
  }

  private shadowOn = true;
  /** Distant characters stop casting shadows (they are outside the shadow map anyway). */
  setShadow(on: boolean) {
    if (on === this.shadowOn) return;
    this.shadowOn = on;
    for (const m of this.meshes) m.castShadow = on;
  }

  setVisible(v: boolean) {
    this.root.visible = v; // the weapon is part of the rig's hierarchy and follows
  }

  // ------------------------------------------------------------- clip selection

  private want(name: string, lower: number, upper: number) {
    const p = this.players.get(name)!;
    p.tl += lower;
    p.tu += upper;
  }

  /**
   * Which gait clip carries the legs at ground speed `v` (weight `amount`).
   * Mixing two gait clips by speed does not work: joint angles average, feet do not - the mixed foot slides, and it
   * dips under the floor or hovers over it. So a body changes gait the way a person does: it switches. At a steady
   * speed exactly one clip is on the legs, time-scaled and stride-scaled to that speed (see `strideWarp`); the switch
   * points have hysteresis, a switch waits for a foot to come down (every gait clip starts at the left foot's
   * touch-down and has the right foot's half a cycle later, so there the two are doing the same thing), and the
   * weights then cross-fade over a quarter of a second.
   *   unarmed: walk < 2.1 m/s < jog < 3.9 < run < 6.4 < sprint
   *   armed:   rifle walk < 2.1 < rifle jog < 3.4 < the unarmed run / sprint legs under the rifle torso
   */
  private legMix(v: number, crouch: boolean, armed: boolean, amount: number) {
    if (crouch) { this.want('crouchWalk', amount, 0); return; }
    const g = this.gear;
    const onStep = this.gaitShare < 0.6 || this.gaitPhase % 0.5 < 0.08;
    const flip = (on: boolean, up: number, down: number) => (!onStep ? on : v > up ? true : v < down ? false : on);
    g.jog = flip(g.jog, 2.1, 1.85);
    g.run = flip(g.run, 3.9, 3.5);
    g.sprint = flip(g.sprint, 6.4, 6.0);
    g.free = flip(g.free, 3.4, 3.0);
    if (armed && !g.free) this.want(g.jog ? 'rifleRun' : 'rifleWalk', amount, 0);
    else this.want(!g.jog ? 'walk' : !g.run ? 'jog' : g.sprint ? 'sprint' : 'run', amount, 0);
  }

  /** Is this foot planted, going by the gait clips on the legs right now (weighted vote)? */
  private stanceVote(key: 'L' | 'R'): number {
    let on = 0, all = 0;
    for (const pl of this.list) {
      const st = pl.meta.stance;
      if (!st || pl.wl <= 0) continue;
      const ph = (((this.gaitPhase + (pl.meta.sync ?? 0)) % 1) + 1) % 1, [from, to] = st[key];
      all += pl.wl;
      if ((ph >= from && ph <= to) || (ph + 1 >= from && ph + 1 <= to)) on += pl.wl;
    }
    return all > 0 ? on / all : 0;
  }

  /**
   * Legs, after the clips: (1) stride warp - the feet's fore-aft reach from the hips is scaled so the stride matches
   * the ground actually covered; (2) planting - from the moment the clips put a foot down until they lift it, the
   * part of the sole that carries the foot (heel on landing, ball once the heel is up) does not move over the ground:
   * the foot rolls over it and the body moves over the foot; on lift-off the hold is eased out. Both are applied with
   * leg IK that leaves the knee direction and the foot's own tilt as the clip had them.
   */
  private plantFeet(p: PoseInput, on: boolean) {
    const b = this.bones, root = this.root;
    if (root.position.distanceToSquared(this.lastRoot) > 1) for (const f of this.feet) { f.off.set(0, 0, 0); f.locked = false; } // teleported
    this.lastRoot.copy(root.position);
    const warp = on ? this.strideWarp : 1;
    const hipZ = (root.worldToLocal(_v.setFromMatrixPosition(b.ThighL.matrixWorld)).z + root.worldToLocal(_v2.setFromMatrixPosition(b.ThighR.matrixWorld)).z) / 2;
    this.plant.pull = 0;
    for (const f of this.feet) {
      const foot = b[f.foot];
      const anim = root.worldToLocal(_v3.setFromMatrixPosition(foot.matrixWorld));
      anim.z = hipZ + (anim.z - hipZ) * warp;
      root.localToWorld(anim);
      // The part of the sole that carries the foot this frame, in the foot's own frame: the heel when it is the lower
      // one (landing heel first), the ball of the foot when the heel is up, in between while the foot is flat.
      foot.getWorldQuaternion(_q4); // the clip's tilt of the foot; kept through the IK below
      const ball = b[f.toe].position, heel = _cF.set(0, ball.y, -0.06);
      const dy = _v.copy(ball).applyQuaternion(_q4).y - _v2.copy(heel).applyQuaternion(_q4).y;
      const carry = _cP.copy(ball).lerp(heel, clamp(0.5 + dy / 0.03, 0, 1));
      const planted = on && !p.firstPerson && this.gaitShare > 0.35 && this.stanceVote(f.key) > 0.5;
      if (planted) {
        if (f.locked) {
          // the point that carried the foot last frame has not moved over the ground: the ankle goes where that puts it
          _v.copy(f.point).applyQuaternion(_q4);
          const want = _v2.set(f.lock.x - _v.x - anim.x, 0, f.lock.z - _v.z - anim.z);
          const pull = want.length();
          if (pull > MAX_PLANT_PULL) want.multiplyScalar(MAX_PLANT_PULL / pull); // out of reach of the clip: let it drag
          // A clip that suits the speed asks for no change here. In the middle of a change of gait it can ask the foot
          // to stop dead from several metres a second; that is taken up over two or three frames instead of one.
          if (p.dt > 1e-4) {
            const du = want.sub(f.off).multiplyScalar(1 / p.dt).sub(f.vel).clampLength(0, PLANT_GRIP * p.dt);
            f.vel.add(du);
            f.off.addScaledVector(f.vel, p.dt);
          }
        }
        // from here on it is this frame's carrying point that is held (the foot rolls from heel to ball over the stance)
        f.point.copy(carry);
        _v.copy(carry).applyQuaternion(_q4);
        f.lock.set(anim.x + f.off.x + _v.x, 0, anim.z + f.off.z + _v.z);
        f.locked = true;
      } else {
        // let go: the hold runs out like a critically damped spring, starting from the speed it had - so a foot that
        // was being carried along by the floor against the clip (a change of gait in mid-stance) does not stop dead
        f.locked = false;
        f.vel.addScaledVector(f.vel, -2 * PLANT_RELEASE * p.dt).addScaledVector(f.off, -PLANT_RELEASE * PLANT_RELEASE * p.dt);
        f.off.addScaledVector(f.vel, p.dt).clampLength(0, MAX_PLANT_PULL);
      }
      this.plant[f.key] = planted;
      this.plant.pull = Math.max(this.plant.pull, f.off.length());
      if (warp === 1 && f.off.lengthSq() < 1e-8) continue;
      solveLegInPlace(b[f.thigh], b[f.shin], foot, anim.add(f.off));
      setWorldQuaternion(foot, _q4);
      foot.updateMatrixWorld(true);
    }
  }

  /** Lab: show exactly one clip at a phase (0..1) on the whole body, with nothing laid over it. */
  playClip(name: string, phase: number) {
    for (const p of this.list) {
      const w = p.meta.name === name ? 1 : 0;
      p.wl = p.wu = p.tl = p.tu = w;
      p.vl = p.vu = 0;
      p.lower.weight = p.upper.weight = w;
      if (w) p.lower.time = p.upper.time = p.time = Math.min((((phase % 1) + 1) % 1) * p.meta.duration, p.meta.duration - 1e-4);
    }
    this.restoreClean();
    this.mixer.update(0);
    this.saveClean();
    this.bones.ArmL.position.copy(this.armRestL);
    this.bones.ArmR.position.copy(this.armRestR);
    this.weaponMount.visible = false;
    this.root.updateMatrixWorld(true);
    this.fresh = true;
  }

  clipMeta(name: string): ClipMeta | undefined { return this.players.get(name)?.meta; }

  // ------------------------------------------------------------- update

  update(p: PoseInput) {
    const dt = p.dt;
    const b = this.bones;
    const moving = p.speed > 0.35;
    const special = p.seated || p.dropping || p.swimming;
    const armed = p.armed && !special;

    // ---- which way the hips face
    let targetLegYaw = this.legYaw;
    if (p.seated || p.dropping) { targetLegYaw = p.aimYaw; this.backward = false; }
    else if (p.swimming) { if (moving) targetLegYaw = p.moveYaw; this.backward = false; }
    else if (moving) {
      if (p.armed) {
        // Legs run along the direction of travel and the torso turns back towards the aim. Past a right angle the
        // legs face the other way and step backwards instead (with hysteresis so it does not flip-flop).
        const rel = Math.abs(angleDelta(p.aimYaw, p.moveYaw));
        if (this.backward ? rel < 1.4 : rel > 1.75) this.backward = !this.backward;
        targetLegYaw = this.backward ? p.moveYaw + Math.PI : p.moveYaw;
      } else { this.backward = false; targetLegYaw = p.moveYaw; }
    } else {
      this.backward = false;
      if (p.armed && Math.abs(angleDelta(this.legYaw, p.aimYaw)) > 0.9) targetLegYaw = p.aimYaw;
    }

    // ---- target clip weights
    for (const pl of this.list) pl.tl = pl.tu = 0;
    const go = smoothstep(0.1, 0.6, p.speed); // how much of the legs is gait rather than standing
    let stepping = false;
    if (p.seated) this.want('drive', 1, 1);
    else if (p.dropping) this.want('fall', 1, 1);
    else if (p.swimming) this.want(moving ? 'swim' : 'tread', 1, 1);
    else {
      // legs: unarmed and armed movement use their own clips
      if (!p.grounded) this.want('air', 1, 0);
      else {
        stepping = go > 0.5;
        this.want(p.crouch ? 'crouchIdle' : armed ? 'rifleIdle' : 'idle', 1 - go, 0);
        this.legMix(p.speed, p.crouch, armed, go);
      }
      // torso and arms
      if (armed) {
        if (!p.grounded) this.want('rifleIdle', 0, 1);
        else {
          const k = p.crouch || !this.gear.jog ? 0 : 1; // the torso changes clip with the legs
          this.want('rifleIdle', 0, 1 - go);
          this.want('rifleWalk', 0, go * (1 - k));
          this.want('rifleRun', 0, go * k);
        }
      } else for (const pl of this.list) pl.tu = pl.tl; // unarmed: the whole body plays the same clips
    }

    // ---- cross-fade and evaluate
    this.armedAmt = damp(this.armedAmt, armed ? 1 : 0, 12, dt);
    this.aimAmt = damp(this.aimAmt, p.aim, 16, dt);
    // Weights ease towards their targets like a critically damped spring: a blend starts and ends gently (about
    // a quarter of a second end to end) instead of lurching off at full speed on its first frame.
    const W = 16, h = Math.min(dt, 1 / 30);
    let sl = 0, su = 0;
    for (const pl of this.list) {
      if (this.fresh) { pl.wl = pl.tl; pl.wu = pl.tu; pl.vl = pl.vu = 0; }
      else {
        pl.vl += (W * W * (pl.tl - pl.wl) - 2 * W * pl.vl) * h;
        pl.vu += (W * W * (pl.tu - pl.wu) - 2 * W * pl.vu) * h;
        pl.wl = clamp(pl.wl + pl.vl * h, 0, 1);
        pl.wu = clamp(pl.wu + pl.vu * h, 0, 1);
        if (pl.wl < 0.002 && pl.tl === 0) { pl.wl = 0; pl.vl = 0; }
        if (pl.wu < 0.002 && pl.tu === 0) { pl.wu = 0; pl.vu = 0; }
      }
      sl += pl.wl; su += pl.wu;
    }
    this.fresh = false;
    // ---- stride: one cycle of the legs must cover exactly the ground travelled in that time. The clips on the legs
    // right now (cross-faded weights; an idle in the mix shortens the step) have a stride and a cycle time of their own;
    // the difference to the actual speed is split evenly between cadence and stride length, as a person does.
    this.footstep = false;
    let gw = 0, strideSum = 0, durSum = 0;
    for (const pl of this.list) if (pl.wl > 0 && pl.meta.stride) { gw += pl.wl; strideSum += pl.wl * pl.meta.stride; durSum += pl.wl * pl.meta.duration; }
    this.gaitShare = sl > 0 ? gw / sl : 0;
    if (gw > 0) {
      const stride = (strideSum / gw) * this.gaitShare, dur = durSum / gw, v = Math.max(p.speed, 0.05);
      const warp = clamp(Math.sqrt((v * dur) / stride), 0.6, 1.2);
      this.gaitPeriod = clamp((warp * stride) / v, dur * 0.62, dur * 1.6);
      // the warp belongs to the gait: while the legs are still mostly standing it fades out (and it never jumps)
      const want = 1 + (clamp((v * this.gaitPeriod) / stride, 0.35, 1.3) - 1) * smoothstep(0.1, 0.6, this.gaitShare);
      this.strideWarp = this.fresh2 ? want : damp(this.strideWarp, want, 18, dt);
    } else this.strideWarp = damp(this.strideWarp, 1, 18, dt);
    this.fresh2 = false;
    if (p.grounded && !special && p.speed > 0.05) {
      const before = Math.floor(this.gaitPhase * 2);
      this.gaitPhase += ((this.backward ? -1 : 1) * dt) / this.gaitPeriod;
      this.gaitPhase -= Math.floor(this.gaitPhase);
      if (stepping && Math.floor(this.gaitPhase * 2) !== before) this.footstep = true;
    }
    // shouldered pose and reload are laid over the torso directly from the aim amount / reload progress
    const reloadW = armed && p.reloadT > 0 ? smoothstep(0, 0.1, p.reloadT) * (1 - smoothstep(0.86, 1, p.reloadT)) : 0;
    const aimW = this.aimAmt * this.armedAmt * (1 - reloadW);
    const baseU = (1 - aimW) * (1 - reloadW * this.armedAmt);
    for (const pl of this.list) {
      const name = pl.meta.name;
      const wl = sl > 0 ? pl.wl / sl : 0;
      let wu = su > 0 ? (pl.wu / su) * baseU : 0;
      if (name === AIM_POSE) wu += aimW;
      else if (name === RELOAD) wu += reloadW * this.armedAmt;
      if (wl > 0 || wu > 0) {
        if (GAIT.has(name)) pl.time = (((this.gaitPhase + (pl.meta.sync ?? 0)) % 1) + 1) % 1 * pl.meta.duration;
        else if (name === AIM_POSE) pl.time = 0;
        else if (name === RELOAD) pl.time = clamp(p.reloadT, 0, 0.999) * pl.meta.duration;
        else pl.time = (pl.time + dt) % pl.meta.duration;
        pl.lower.time = pl.upper.time = Math.min(pl.time, pl.meta.duration - 1e-4);
      } else if (!pl.meta.loop) pl.time = 0;
      pl.lower.weight = wl;
      pl.upper.weight = wu;
    }
    this.restoreClean();
    this.mixer.update(0);
    this.saveClean();
    // shoulders back to their rest sockets (poseWeapon may slide them to help a hand reach)
    b.ArmL.position.copy(this.armRestL);
    b.ArmR.position.copy(this.armRestR);

    if (!this.prevGrounded && p.grounded && !special) this.landT = 0.24;
    this.prevGrounded = p.grounded;
    this.landT = Math.max(0, this.landT - dt);

    // ---- root orientation
    this.legYaw = dampAngle(this.legYaw, targetLegYaw, p.armed ? 14 : 11, dt);
    this.yaw = this.legYaw;
    this.root.rotation.y = this.legYaw + Math.PI; // model faces +Z, world forward for yaw 0 is -Z
    const targetLean = moving && p.grounded ? clamp(angleDelta(this.legYaw, targetLegYaw) * 0.5, -0.18, 0.18) : 0;
    this.lean = damp(this.lean, targetLean, 8, dt);
    this.root.updateMatrixWorld(true);

    if (this.lodFar) {
      // Distant characters: clip pose only; the weapon rides in the right hand.
      this.headPos.setFromMatrixPosition(b.Head.matrixWorld);
      this.weaponMount.visible = !!this.hold && armed;
      if (this.weaponMount.visible) this.muzzle.copy(this.muzzleLocal).applyMatrix4(this.weaponMount.matrixWorld);
      else this.muzzle.copy(this.headPos);
      return;
    }

    // ---- legs: stride length and foot planting
    this.plantFeet(p, p.grounded && !special && this.gaitShare > 0.01);

    // ---- landing: a short knee bend with the feet kept where they touched down
    if (this.landT > 0) {
      const footL = _v.setFromMatrixPosition(b.FootL.matrixWorld).clone();
      const footR = _v2.setFromMatrixPosition(b.FootR.matrixWorld).clone();
      b.Hips.position.y -= Math.sin((this.landT / 0.24) * Math.PI) * 0.13;
      b.Hips.updateMatrixWorld(true);
      const fwd = _v3.set(0, 0, 1).applyQuaternion(this.root.quaternion);
      solveTwoBone(b.ThighL, b.ShinL, b.FootL, footL, fwd);
      solveTwoBone(b.ThighR, b.ShinR, b.FootR, footR, fwd);
    }

    // ---- upper body follows the camera: turn from the hips' heading to the aim heading, and pitch with the aim
    const combat = this.armedAmt;
    const follow = Math.max(combat, p.firstPerson ? 1 : 0);
    if (follow > 0.01) {
      const twist = clamp(angleDelta(this.legYaw, p.aimYaw), -1.75, 1.75) * follow;
      const pitch = p.aimPitch * (0.45 + 0.4 * this.aimAmt) * combat;
      for (const bone of [b.Spine, b.Spine1, b.Chest]) {
        rotateWorld(bone, _q.setFromAxisAngle(UP, twist / 3));
        bone.updateMatrixWorld(true);
      }
      const right = _v.set(1, 0, 0).applyAxisAngle(UP, p.aimYaw);
      for (const bone of [b.Spine, b.Spine1, b.Chest]) {
        rotateWorld(bone, _q.setFromAxisAngle(right, pitch / 3));
        bone.updateMatrixWorld(true);
      }
    } else if (Math.abs(this.lean) > 0.005) {
      b.Spine.quaternion.multiply(_q.setFromAxisAngle(_v.set(0, 0, 1), -this.lean));
    }

    // ---- head: look where the camera aims (armed) or straight ahead (crouched: the clip stares at the floor)
    const crouchW = this.players.get('crouchIdle')!.lower.weight + this.players.get('crouchWalk')!.lower.weight;
    const look = Math.max(combat, crouchW * 0.9);
    if (look > 0.01 && !p.firstPerson) {
      const want = _v3.set(0, 0, -1).applyQuaternion(this.aimQuat(combat > 0.5 ? p.aimYaw : this.legYaw, p.aimPitch * 0.6 * combat, _q));
      for (const [bone, share] of [[b.Neck, 0.5], [b.Head, 1]] as const) {
        bone.updateWorldMatrix(true, false);
        const fwd = _v.set(0, 0, 1).transformDirection(b.Head.matrixWorld);
        const ang = fwd.angleTo(want);
        if (ang < 1e-3) break;
        // at most 55 degrees, so the head never cranes past what a neck can do
        rotateWorld(bone, _q2.setFromUnitVectors(fwd, want).slerp(IDENTITY, 1 - look * share * Math.min(1, 0.96 / ang)));
        bone.updateMatrixWorld(true);
      }
    }

    // ---- head hide for first person (scale the head bone away, keeps the body and shadow)
    const wantHead = p.firstPerson ? 0.0001 : 1;
    if (this.headScale !== wantHead) {
      this.headScale = wantHead;
      b.Head.scale.setScalar(wantHead);
    }

    b.Hips.updateMatrixWorld(true);
    this.headPos.setFromMatrixPosition(b.Head.matrixWorld);
    if (p.firstPerson && p.camPos) {
      // First person: the camera sits at a fixed eye height, the clips move the head (a crouch leans it well forward).
      // Slide the whole body so its head is where the camera is, otherwise the view ends up inside the chest.
      this.root.position.x += p.camPos.x - this.headPos.x;
      this.root.position.z += p.camPos.z - this.headPos.z;
      this.root.position.y += p.camPos.y + 0.04 - this.headPos.y;
      this.root.updateMatrixWorld(true);
      this.headPos.setFromMatrixPosition(b.Head.matrixWorld);
    }

    // ---- weapon + arms
    if (this.hold && combat > 0.02) this.poseWeapon(p, combat);
    else {
      this.weaponMount.visible = false;
      this.muzzle.copy(this.headPos);
    }
  }

  private aimQuat(yaw: number, pitch: number, out: THREE.Quaternion) {
    return out.setFromEuler(_e.set(pitch, yaw, 0, 'YXZ'));
  }

  /**
   * If `target` is further from the shoulder than the arm is long, slide the shoulder towards it (at most `maxSlide`)
   * so the hand can arrive. A person does the same by rolling the shoulder forward; this rig has no clavicle to do it.
   */
  private reachAssist(arm: THREE.Bone, fore: THREE.Bone, hand: THREE.Bone, target: THREE.Vector3, maxSlide: number) {
    arm.updateWorldMatrix(true, false);
    const shoulder = _cK.setFromMatrixPosition(arm.matrixWorld);
    const length = (fore.position.length() + hand.position.length()) * 0.985;
    const dist = shoulder.distanceTo(target);
    if (dist <= length) return;
    const slide = Math.min(dist - length, maxSlide);
    const dir = _cF.subVectors(target, shoulder).multiplyScalar(slide / dist);
    arm.parent!.getWorldQuaternion(_cQ).invert();
    arm.position.add(dir.applyQuaternion(_cQ));
    arm.updateMatrixWorld(true);
  }

  /**
   * Weapon handling. The weapon is a child of the right-hand bone, so it is carried by whatever moves that hand:
   *   third person - the rifle clips (carry, run, shoulder, reload); the barrel is then lined up with the aim by
   *                  turning the chest and the right shoulder, never by moving the weapon in the hand;
   *   first person - arm IK steers the hand so the weapon sits in front of the camera.
   * Last, the left hand is brought onto the weapon with IK: on the fore-end, or on the magazine during a reload.
   */
  private poseWeapon(p: PoseInput, combat: number) {
    const b = this.bones;
    const hold = this.hold!;
    const mount = this.weaponMount;
    mount.visible = true;
    const aim = this.aimAmt;
    const rightDir = _v4.set(1, 0, 0).applyAxisAngle(UP, p.aimYaw);
    const maxSlide = (p.firstPerson ? 0.6 : 0.16) * combat;

    if (p.firstPerson && p.camPos && p.camQuat) {
      // ---- first person: wanted weapon pose relative to the camera, then the right hand goes there
      const low = (1 - aim) * 0.55;
      const dip = p.reloadT > 0 ? Math.sin(p.reloadT * Math.PI) : p.healing ? 1 : 0;
      const cq = _q.copy(p.camQuat);
      const off = _v2.copy(hold.fpOffset);
      off.x += low * 0.05; off.y -= low * 0.09 + dip * 0.16; off.z += p.recoil * 0.05;
      const pos = this.wantPos.copy(p.camPos).add(off.applyQuaternion(cq));
      const q = this.wantQuat.copy(cq).multiply(_q3.setFromEuler(_e.set(-low * 0.32 - dip * 0.5 + p.recoil * 0.05, low * 0.3 + dip * 0.3, dip * 0.4)));
      const handQ = _q.copy(q).multiply(_q2.copy(mount.quaternion).invert());
      const wrist = _v.copy(hold.grip).applyQuaternion(q).add(pos).sub(_v2.copy(PALM_R).applyQuaternion(handQ));
      const poleR = _v3.set(0, -1, 0).addScaledVector(rightDir, 0.6).normalize();
      this.reachAssist(b.ArmR, b.ForeArmR, b.HandR, wrist, maxSlide);
      solveTwoBone(b.ArmR, b.ForeArmR, b.HandR, wrist, poleR, combat);
      b.HandR.getWorldQuaternion(_q3);
      setWorldQuaternion(b.HandR, _q3.slerp(handQ, combat));
      b.HandR.updateMatrixWorld(true);
    } else {
      // ---- third person: line the barrel up with the aim. Half the correction turns the chest, the rest the
      // right shoulder; both are ancestors of the weapon, so the barrel turns by exactly the same rotation.
      const w = aim * combat;
      if (w > 0.001) {
        const want = _v3.set(0, 0, -1).applyQuaternion(this.aimQuat(p.aimYaw, p.aimPitch, _q));
        b.Chest.updateMatrixWorld(true);
        let barrel = _v.set(0, 0, -1).transformDirection(mount.matrixWorld);
        rotateWorld(b.Chest, _q2.setFromUnitVectors(barrel, want).slerp(IDENTITY, 1 - 0.5 * w));
        b.Chest.updateMatrixWorld(true);
        barrel = _v.set(0, 0, -1).transformDirection(mount.matrixWorld);
        rotateWorld(b.ArmR, _q2.setFromUnitVectors(barrel, want).slerp(IDENTITY, 1 - w));
        b.ArmR.updateMatrixWorld(true);
      }
      if (p.recoil > 0.001) {
        rotateWorld(b.ArmR, _q2.setFromAxisAngle(rightDir, p.recoil * 0.05));
        b.ArmR.updateMatrixWorld(true);
      }
    }

    // ---- left hand: on the fore-end; during a reload it goes to the magazine, draws it down, seats a new one
    const tgt = this.leftTarget.copy(hold.fore);
    if (p.reloadT > 0) {
      const t = p.reloadT;
      const toMag = smoothstep(0.1, 0.28, t) * (1 - smoothstep(0.66, 0.86, t));
      const pull = smoothstep(0.28, 0.4, t) * (1 - smoothstep(0.5, 0.64, t));
      const mag = _cP.copy(hold.grip).lerp(hold.fore, 0.3);
      mag.y -= 0.05 + pull * 0.13;
      tgt.lerp(mag, toMag);
    }
    const mountQ = mount.getWorldQuaternion(_q2);
    const foreW = _v.copy(tgt).applyMatrix4(mount.matrixWorld);
    const leftQ = _q.copy(mountQ).multiply(this.grip.leftQ);
    const wristL = _v2.copy(foreW).sub(_cP.copy(PALM_L).applyQuaternion(leftQ));
    const poleL = _v3.set(0, -1, 0).addScaledVector(rightDir, -0.5).normalize();
    this.reachAssist(b.ArmL, b.ForeArmL, b.HandL, wristL, maxSlide);
    solveTwoBone(b.ArmL, b.ForeArmL, b.HandL, wristL, poleL, combat);
    b.HandL.getWorldQuaternion(_q4);
    setWorldQuaternion(b.HandL, _q4.slerp(leftQ, combat));
    b.HandL.updateMatrixWorld(true);
    this.holdError.left = _cK.copy(PALM_L).applyMatrix4(b.HandL.matrixWorld).distanceTo(foreW);
    this.holdError.right = _cK.copy(PALM_R).applyMatrix4(b.HandR.matrixWorld).distanceTo(_cP.copy(hold.grip).applyMatrix4(mount.matrixWorld));
    this.muzzle.copy(this.muzzleLocal).applyMatrix4(mount.matrixWorld);
  }

  /** What is playing, for the lab readout and tests: clip weights on the legs and on the torso. */
  describe(): string {
    const part = (k: 'lower' | 'upper') => this.list.filter((p) => p[k].weight > 0.02).map((p) => `${p.meta.name} ${(p[k].weight * 100).toFixed(0)}%`).join(' + ') || '-';
    return `legs       ${part('lower')}\ntorso      ${part('upper')}\nstride     ${this.gaitPeriod.toFixed(2)} s cycle, length x${this.strideWarp.toFixed(2)}${this.backward ? ' (stepping backwards)' : ''}\nfeet       ${this.plant.L ? 'L planted' : 'L free   '} ${this.plant.R ? 'R planted' : 'R free   '} hold ${(this.plant.pull * 100).toFixed(1)} cm`;
  }

  /** Snap smoothing state (after teleports / respawn). */
  snap(yaw: number) {
    this.legYaw = yaw;
    this.root.rotation.y = yaw + Math.PI;
    this.landT = 0;
    this.backward = false;
    this.fresh = this.fresh2 = true;
    for (const f of this.feet) { f.off.set(0, 0, 0); f.locked = false; }
  }

  dispose() {
    this.mixer.stopAllAction();
    this.root.removeFromParent();
    for (const sm of this.meshes) {
      const mats = Array.isArray(sm.material) ? sm.material : [sm.material];
      for (const m of mats) m.dispose();
    }
  }
}
