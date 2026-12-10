import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { decodeVanm, type VanmFile, type VanmClip } from './vanm';
import { solveTwoBone, rotateWorld, setWorldQuaternion } from './ik';
import { clamp, damp, dampAngle, angleDelta, lerp } from '../core/math';

/** Rest hip heights of the rig the clips were authored on vs. this model. */
const HIP_RETARGET = 0.9856 / 0.9129;

export interface CharacterAssets {
  scene: THREE.Object3D;
  anims: VanmFile;
  height: number;
}

export async function loadCharacterAssets(onProgress?: (f: number) => void): Promise<CharacterAssets> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const [gltf, animBuf] = await Promise.all([
    loader.loadAsync('./models/character.glb', (e) => onProgress?.(e.total ? e.loaded / e.total : 0)),
    fetch('./models/character-anims.bin').then((r) => {
      if (!r.ok) throw new Error('character animations missing');
      return r.arrayBuffer();
    }),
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
  return { scene, anims: decodeVanm(animBuf, HIP_RETARGET), height: box.max.y - box.min.y };
}

export type Gait = 'idle' | 'walk' | 'run' | 'air' | 'swim' | 'sit' | 'drop' | 'land';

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
  'ThighL', 'ShinL', 'FootL', 'ThighR', 'ShinR', 'FootR'] as const;
type BoneName = (typeof BONES)[number];

const UP = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const _e = new THREE.Euler();
const _cF = new THREE.Vector3(), _cL = new THREE.Vector3(), _cT = new THREE.Vector3(), _cP = new THREE.Vector3(), _cK = new THREE.Vector3(), _cC = new THREE.Vector3();
const _cQ = new THREE.Quaternion();

/** Weapon hold description, supplied by the weapon definition. */
export interface HoldSpec {
  /** Local grip / support-hand points on the weapon model (weapon space: -Z forward, +Y up). */
  grip: THREE.Vector3;
  fore: THREE.Vector3;
  /** Offset of the weapon origin from the chest anchor in aim space when shouldered. */
  aimOffset: THREE.Vector3;
  /** First-person offset from the camera. */
  fpOffset: THREE.Vector3;
}

const DEFAULT_MUZZLE = new THREE.Vector3(0, 0.03, -0.55);
/**
 * Hand bone orientation relative to the weapon. In this rig's rest pose the arms hang down, so a hand's
 * local -Y is the finger direction and +Z the thumb. Map fingers -> barrel forward (-Z), thumb -> up.
 */
const HAND_GRIP_Q = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0)),
).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.35, 0, 0)));
/**
 * Where a held object sits in the palm, in hand-bone space (from the rig's own metadata: `extras.rig.grip`).
 * The right palm faces +X, the left one -X.
 */
const PALM_R = new THREE.Vector3(0.03, -0.0937, 0.0207);
const PALM_L = new THREE.Vector3(-0.03, -0.0937, 0.0207);
const HAND_FORE_Q = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0)),
).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.15, -0.9, 0)));

/**
 * Animated character: plays the model's clips for locomotion and layers procedural crouch,
 * upper-body aiming and hand IK on top (the clip set has no crouch/aim/strafe animations).
 */
export class CharacterRig {
  readonly root = new THREE.Group();
  readonly model: THREE.Object3D;
  readonly bones = {} as Record<BoneName, THREE.Bone>;
  readonly meshes: THREE.SkinnedMesh[] = [];
  readonly mixer: THREE.AnimationMixer;
  /**
   * Parent for the held weapon model. It is a child of the right-hand bone, so the weapon goes wherever that hand
   * goes; the left hand is then brought to the weapon's fore-end with IK (see poseWeapon).
   */
  readonly weaponMount = new THREE.Group();
  /** Desired weapon pose in world space for the current frame (what the right hand is steered towards). */
  private readonly wantPos = new THREE.Vector3();
  private readonly wantQuat = new THREE.Quaternion();
  private readonly armRestL = new THREE.Vector3();
  private readonly armRestR = new THREE.Vector3();
  /** Diagnostics for tests and the lab: palm-to-grip and palm-to-fore-end distances after the last update (metres). */
  readonly holdError = { right: 0, left: 0 };
  private actions = new Map<string, THREE.AnimationAction>();
  private clips: Map<string, VanmClip>;
  private current = '';
  private gait: Gait = 'idle';
  private legYaw = 0;
  private crouchAmt = 0;
  private aimAmt = 0;
  private armedAmt = 0;
  private landT = 0;
  private lean = 0;
  private bob = 0;
  private headScale = 1;
  private prevGrounded = true;
  private footPhase = 0;
  /** Set when a foot plants; consumed by gameplay for footstep audio. */
  footstep = false;
  hold: HoldSpec | null = null;
  /** Muzzle position in weapon space. */
  muzzleLocal = DEFAULT_MUZZLE.clone();

  /** Choose the weapon being held (null = unarmed) and seat it in the right hand. */
  setHold(hold: HoldSpec | null, muzzle?: THREE.Vector3) {
    this.hold = hold;
    if (muzzle) this.muzzleLocal.copy(muzzle);
    if (!hold) return;
    // hand = weapon * [grip, HAND_GRIP_Q]  =>  weapon in hand space = inverse of that, with the grip in the palm
    const m = this.weaponMount;
    m.quaternion.copy(HAND_GRIP_Q).invert();
    m.position.copy(PALM_R).sub(_v.copy(hold.grip).applyQuaternion(m.quaternion));
  }
  /** World position of the weapon muzzle after the last update. */
  readonly muzzle = new THREE.Vector3();
  readonly headPos = new THREE.Vector3();
  yaw = 0;
  private dissolveUniform = { value: 0 };
  private fpHidden = false;
  lodFar = false;

  constructor(assets: CharacterAssets) {
    this.model = SkeletonUtils.clone(assets.scene);
    this.root.add(this.model);
    this.model.traverse((o) => {
      if ((o as THREE.Bone).isBone && (BONES as readonly string[]).includes(o.name)) this.bones[o.name as BoneName] = o as THREE.Bone;
      const sm = o as THREE.SkinnedMesh;
      if (sm.isSkinnedMesh) {
        this.meshes.push(sm);
        // Per-instance materials so dissolve / tint never leak between characters.
        sm.material = Array.isArray(sm.material) ? sm.material.map((m) => m.clone()) : sm.material.clone();
      }
    });
    this.clips = assets.anims.clips;
    this.mixer = new THREE.AnimationMixer(this.model);
    for (const name of ['idle', 'walk', 'run', 'back', 'jump', 'fallIdle', 'land', 'swim', 'tread', 'sit', 'fall', 'runJump']) {
      const c = this.clips.get(name);
      if (!c) continue;
      const a = this.mixer.clipAction(c.clip);
      a.enabled = true;
      a.setEffectiveWeight(0);
      a.play();
      this.actions.set(name, a);
    }
    this.play('idle', 0);
    this.installDissolve();
    this.armRestL.copy(this.bones.ArmL.position);
    this.armRestR.copy(this.bones.ArmR.position);
    this.weaponMount.name = 'weaponMount';
    this.weaponMount.visible = false;
    this.bones.HandR.add(this.weaponMount);
  }

  private play(name: string, fade = 0.18) {
    if (this.current === name) return;
    const next = this.actions.get(name);
    if (!next) return;
    const prev = this.actions.get(this.current);
    next.enabled = true;
    if (name === 'land' || name === 'jump' || name === 'runJump') {
      next.reset();
      next.setLoop(THREE.LoopOnce, 1);
      next.clampWhenFinished = true;
    }
    if (prev && fade > 0) {
      next.setEffectiveWeight(1);
      next.crossFadeFrom(prev, fade, false);
    } else {
      for (const a of this.actions.values()) a.setEffectiveWeight(0);
      next.setEffectiveWeight(1);
    }
    this.current = name;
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

  // ------------------------------------------------------------- update

  update(p: PoseInput) {
    const dt = p.dt;
    const b = this.bones;

    // ---- pick the base clip
    let name = 'idle';
    let timeScale = 1;
    const moving = p.speed > 0.35;
    // Legs follow the move direction; when moving backwards relative to the aim they run in reverse.
    let targetLegYaw = this.legYaw;
    let reverse = false;
    if (p.seated) {
      name = 'sit';
      targetLegYaw = p.aimYaw;
    } else if (p.dropping) {
      name = 'fall';
      targetLegYaw = p.aimYaw;
    } else if (p.swimming) {
      name = moving ? 'swim' : 'tread';
      if (moving) targetLegYaw = p.moveYaw;
    } else if (!p.grounded) {
      name = 'fallIdle';
      if (moving && !p.armed) targetLegYaw = p.moveYaw;
    } else if (p.crouch) {
      // Crouching is fully procedural (see applyCrouch): the clip underneath is just a calm upper body.
      name = 'idle';
      if (moving) {
        if (p.armed && Math.abs(angleDelta(p.aimYaw, p.moveYaw)) > 1.75) targetLegYaw = p.moveYaw + Math.PI;
        else targetLegYaw = p.moveYaw;
      } else if (p.armed && Math.abs(angleDelta(this.legYaw, p.aimYaw)) > 0.9) targetLegYaw = p.aimYaw;
    } else if (moving) {
      if (p.armed) {
        const rel = angleDelta(p.aimYaw, p.moveYaw);
        if (Math.abs(rel) > 1.75) {
          reverse = true;
          targetLegYaw = p.moveYaw + Math.PI;
        } else targetLegYaw = p.moveYaw;
      } else targetLegYaw = p.moveYaw;
      if (p.speed < 3.3) {
        name = 'walk';
        timeScale = clamp(p.speed / 1.6, 0.6, 1.9);
      } else {
        name = 'run';
        timeScale = clamp(p.speed / 5.29, 0.75, 1.5);
      }
      if (reverse) {
        if (name === 'walk') { name = 'back'; timeScale = clamp(p.speed / 1.01, 0.8, 2.3); }
        else timeScale = -timeScale;
      }
    } else if (p.armed) targetLegYaw = this.legYaw + clamp(angleDelta(this.legYaw, p.aimYaw), -1, 1) * (Math.abs(angleDelta(this.legYaw, p.aimYaw)) > 0.9 ? 1 : 0);

    if (!this.prevGrounded && p.grounded && !p.seated && !p.swimming) this.landT = 0.22;
    this.prevGrounded = p.grounded;
    this.landT = Math.max(0, this.landT - dt);

    this.play(name, name === 'fallIdle' ? 0.12 : 0.2);
    const act = this.actions.get(this.current);
    if (act) act.timeScale = timeScale;
    if (!this.lodFar || moving || this.current !== 'idle') this.mixer.update(dt);
    // shoulders back to their rest sockets (poseWeapon may slide them to help a hand reach)
    b.ArmL.position.copy(this.armRestL);
    b.ArmR.position.copy(this.armRestR);

    // Footstep events from the gait cycle (two per loop).
    this.footstep = false;
    if (p.crouch && p.grounded) {
      // crouch steps are reported by the procedural gait
    } else if (p.grounded && moving && act && (name === 'walk' || name === 'run' || name === 'back')) {
      const ph = ((act.time / act.getClip().duration) * 2) % 1;
      if (Math.abs(ph - this.footPhase) > 0.5) this.footstep = true;
      this.footPhase = ph;
    }

    // ---- root orientation
    const turnRate = p.armed ? 14 : 11;
    this.legYaw = dampAngle(this.legYaw, targetLegYaw, turnRate, dt);
    this.yaw = this.legYaw;
    this.root.rotation.y = this.legYaw + Math.PI; // model faces +Z, world forward for yaw 0 is -Z

    // ---- smoothed layer weights
    this.crouchAmt = damp(this.crouchAmt, p.crouch && p.grounded ? 1 : 0, 12, dt);
    this.armedAmt = damp(this.armedAmt, p.armed && !p.seated && !p.swimming && !p.dropping ? 1 : 0, 12, dt);
    this.aimAmt = damp(this.aimAmt, p.aim, 16, dt);
    const targetLean = moving && p.grounded ? clamp(angleDelta(this.legYaw, targetLegYaw) * 0.5, -0.18, 0.18) : 0;
    this.lean = damp(this.lean, targetLean, 8, dt);

    if (this.lodFar) {
      // Distant characters: skip procedural layers, just place the weapon roughly.
      this.root.updateMatrixWorld(true);
      this.headPos.setFromMatrixPosition(b.Head.matrixWorld);
      if (this.hold && p.armed && !p.seated) this.poseWeapon(p, 1, true);
      else { this.weaponMount.visible = false; this.muzzle.copy(this.headPos); }
      return;
    }

    // ---- crouch: an authored procedural pose and gait (hips low, torso forward, feet stepping with IK)
    this.root.updateMatrixWorld(true);
    if (this.crouchAmt > 0.004) this.applyCrouch(p, this.crouchAmt);
    else if (this.landT > 0) {
      // landing dip: bend the knees briefly
      const footL = _v.setFromMatrixPosition(b.FootL.matrixWorld).clone();
      const footR = _v2.setFromMatrixPosition(b.FootR.matrixWorld).clone();
      b.Hips.position.y -= Math.sin((this.landT / 0.22) * Math.PI) * 0.12;
      b.Hips.updateMatrixWorld(true);
      const fwd = _v3.set(0, 0, 1).applyQuaternion(this.root.quaternion);
      solveTwoBone(b.ThighL, b.ShinL, b.FootL, footL, fwd);
      solveTwoBone(b.ThighR, b.ShinR, b.FootR, footR, fwd);
    }

    // ---- upper body: twist from leg yaw to aim yaw, pitch with the aim
    const combat = this.armedAmt;
    if (combat > 0.01 || p.firstPerson) {
      const twist = clamp(angleDelta(this.legYaw, p.aimYaw), -1.9, 1.9) * Math.max(combat, p.firstPerson ? 1 : 0);
      const pitch = p.aimPitch * (0.35 + 0.25 * this.aimAmt) * combat;
      const third = twist / 3;
      for (const bone of [b.Spine, b.Spine1, b.Chest]) {
        rotateWorld(bone, _q.setFromAxisAngle(UP, third));
        bone.updateMatrixWorld(true);
      }
      // pitch about the character's aim-right axis
      const right = _v.set(1, 0, 0).applyAxisAngle(UP, p.aimYaw);
      for (const bone of [b.Spine1, b.Chest]) {
        rotateWorld(bone, _q.setFromAxisAngle(right, pitch / 2));
        bone.updateMatrixWorld(true);
      }
    } else if (Math.abs(this.lean) > 0.005) {
      b.Spine.quaternion.multiply(_q.setFromAxisAngle(_v.set(0, 0, 1), -this.lean));
    }

    // ---- head hide for first person (scale the head bone away, keeps the body and shadow)
    const wantHead = p.firstPerson ? 0.0001 : 1;
    if (this.headScale !== wantHead) {
      this.headScale = wantHead;
      b.Head.scale.setScalar(wantHead);
    }

    b.Hips.updateMatrixWorld(true);
    this.headPos.setFromMatrixPosition(b.Head.matrixWorld);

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
   * Weapon handling. Order matters:
   *   1. work out where the weapon should be this frame (shouldered / low ready / on the first-person camera);
   *   2. steer the RIGHT HAND there with arm IK - the weapon is a child of that hand bone, so it follows the hand
   *      exactly, including whenever the arm cannot quite reach;
   *   3. bring the LEFT HAND to the weapon's fore-end with arm IK.
   * `cheap` (distant characters) skips step 3.
   */
  private poseWeapon(p: PoseInput, combat: number, cheap = false) {
    const b = this.bones;
    const hold = this.hold!;
    const mount = this.weaponMount;
    mount.visible = true;
    const aim = this.aimAmt;
    const sprintLower = p.sprint && p.speed > 5.5 && aim < 0.3 ? 1 : 0;
    this.bob = damp(this.bob, sprintLower, 10, p.dt);
    const low = (1 - aim) * (0.55 + 0.45 * this.bob);

    // ---- 1. desired weapon pose
    // Orientation: aim direction, relaxed downward/inward when at low ready.
    const pitch = p.aimPitch * (1 - low * 0.6) - low * 0.5;
    const yaw = p.aimYaw + low * 0.42 + this.bob * 0.5;
    const q = this.aimQuat(yaw, pitch, this.wantQuat);
    q.multiply(_q3.setFromAxisAngle(_v.set(1, 0, 0), p.recoil * 0.07));
    // Reload dip / heal lower
    const dip = p.reloadT > 0 ? Math.sin(p.reloadT * Math.PI) : p.healing ? 1 : 0;
    if (dip > 0) q.multiply(_q3.setFromEuler(_e.set(-0.5 * dip, 0.35 * dip, 0.5 * dip)));
    const pos = this.wantPos;
    if (p.firstPerson && p.camPos && p.camQuat) {
      // First person: the weapon is held relative to the camera so it always lines up with the crosshair.
      const cq = _q.copy(p.camQuat);
      const off = _v2.copy(hold.fpOffset);
      off.x += low * 0.05; off.y -= low * 0.09 + dip * 0.16; off.z += p.recoil * 0.05;
      pos.copy(p.camPos).add(off.applyQuaternion(cq));
      q.copy(cq).multiply(_q3.setFromEuler(_e.set(-low * 0.32 - dip * 0.5 + p.recoil * 0.05, low * 0.3 + dip * 0.3, dip * 0.4)));
    } else {
      pos.setFromMatrixPosition(b.Chest.matrixWorld);
      const off = _v2.copy(hold.aimOffset);
      off.y -= low * 0.2 + dip * 0.1; off.z += low * 0.04 + p.recoil * 0.035; off.x -= low * 0.03;
      // anchor uses yaw only so the gun does not swing wildly with spine animation
      pos.add(off.applyQuaternion(this.aimQuat(p.aimYaw, p.aimPitch * 0.75 * (1 - low * 0.5), _q)));
      pos.y += 0.1;
    }

    // ---- 2. right hand: wrist position and rotation that put the palm on the grip of that pose
    const handQ = _q.copy(q).multiply(HAND_GRIP_Q);
    const wrist = _v.copy(hold.grip).applyQuaternion(q).add(pos).sub(_v2.copy(PALM_R).applyQuaternion(handQ));
    const rightDir = _v4.set(1, 0, 0).applyAxisAngle(UP, p.aimYaw);
    const poleR = _v3.set(0, -1, 0).addScaledVector(rightDir, 0.6).normalize();
    const maxSlide = (p.firstPerson ? 0.45 : 0.07) * combat;
    this.reachAssist(b.ArmR, b.ForeArmR, b.HandR, wrist, maxSlide);
    solveTwoBone(b.ArmR, b.ForeArmR, b.HandR, wrist, poleR, combat);
    b.HandR.getWorldQuaternion(_q3);
    setWorldQuaternion(b.HandR, _q3.slerp(handQ, combat));
    b.HandR.updateMatrixWorld(true); // carries the weapon with it

    // ---- 3. left hand onto the fore-end of the weapon as it actually ended up
    if (!cheap) {
      const foreW = _v.copy(hold.fore).applyMatrix4(mount.matrixWorld);
      const mountQ = mount.getWorldQuaternion(_q2);
      const leftQ = _q.copy(mountQ).multiply(HAND_FORE_Q);
      const wristL = _v2.copy(foreW).sub(_cP.copy(PALM_L).applyQuaternion(leftQ));
      const poleL = _v3.set(0, -1, 0).addScaledVector(rightDir, -0.5).normalize();
      this.reachAssist(b.ArmL, b.ForeArmL, b.HandL, wristL, maxSlide);
      solveTwoBone(b.ArmL, b.ForeArmL, b.HandL, wristL, poleL, combat);
      b.HandL.getWorldQuaternion(_q3);
      setWorldQuaternion(b.HandL, _q3.slerp(leftQ, combat));
      b.HandL.updateMatrixWorld(true);
      this.holdError.left = _cK.copy(PALM_L).applyMatrix4(b.HandL.matrixWorld).distanceTo(foreW);
    }
    this.holdError.right = _cK.copy(PALM_R).applyMatrix4(b.HandR.matrixWorld).distanceTo(_cP.copy(hold.grip).applyMatrix4(mount.matrixWorld));
    this.muzzle.copy(this.muzzleLocal).applyMatrix4(mount.matrixWorld);
  }

  // ------------------------------------------------------------- procedural crouch

  private crouchPhase = 0;
  private crouchMove = 0;
  private crouchLastStep = 0;

  /**
   * Crouch pose and crouch-walk made in code for this game (the model's clip set has none).
   * Hips sit low and slightly back, the spine curls forward with the head lifted to look ahead, and each foot
   * runs a stance/swing cycle whose length matches the ground speed, so the feet plant instead of sliding.
   */
  private applyCrouch(p: PoseInput, w: number) {
    const b = this.bones;
    const dt = p.dt;
    const speed = p.grounded ? p.speed : 0;
    this.crouchMove = damp(this.crouchMove, speed > 0.25 ? 1 : 0, 10, dt);
    const mv = this.crouchMove;
    const STRIDE = 1.15; // metres travelled per full gait cycle
    this.crouchPhase = (this.crouchPhase + (dt * speed) / STRIDE) % 1;
    const ph = this.crouchPhase;

    // character frame in world space
    const ry = this.root.rotation.y;
    const fwd = _cF.set(Math.sin(ry), 0, Math.cos(ry));
    const left = _cL.set(Math.cos(ry), 0, -Math.sin(ry)); // the model's left side is +X
    const travel = _cT.set(-Math.sin(p.moveYaw), 0, -Math.cos(p.moveYaw));
    const base = this.root.position;

    // ---- hips: low, a touch back, with a small bob and sway in step with the feet
    const bob = Math.cos(ph * Math.PI * 4) * 0.022 * mv;
    const sway = Math.sin(ph * Math.PI * 2) * 0.035 * mv;
    const breathe = Math.sin(performance.now() * 0.0018) * 0.006 * (1 - mv);
    const hips = b.Hips;
    hips.position.x = lerp(hips.position.x, sway, w);
    hips.position.y = lerp(hips.position.y, 0.5 + bob + breathe, w);
    hips.position.z = lerp(hips.position.z, -0.06, w);
    hips.quaternion.slerp(_cQ.setFromEuler(_e.set(0.34 + mv * 0.06, -0.16 * (1 - mv), sway * 0.9, 'YXZ')), w);
    // spine curls forward, neck and head lift so the eyes stay on the horizon
    b.Spine.quaternion.slerp(_cQ.setFromEuler(_e.set(0.2, 0.06 * (1 - mv), -sway * 0.6)), w);
    b.Spine1.quaternion.slerp(_cQ.setFromEuler(_e.set(0.16, 0.05 * (1 - mv), 0)), w);
    b.Chest.quaternion.slerp(_cQ.setFromEuler(_e.set(0.06, 0.05 * (1 - mv), 0)), w);
    b.Neck.quaternion.slerp(_cQ.setFromEuler(_e.set(-0.3, 0, 0)), w);
    b.Head.quaternion.slerp(_cQ.setFromEuler(_e.set(-0.34, 0, 0)), w);
    hips.updateMatrixWorld(true);

    // ---- feet: stance (planted, sliding back under the body) then swing (lift and reach forward)
    const STANCE = 0.62;
    const sweep = Math.min(0.7, (speed * STANCE * STRIDE) / Math.max(speed, 0.6)) * mv; // distance a planted foot travels
    this.footstep = false;
    for (let i = 0; i < 2; i++) {
      const isLeft = i === 0;
      const f = (ph + (isLeft ? 0 : 0.5)) % 1;
      let along: number, lift = 0, heel = 0;
      if (f < STANCE) along = 0.5 - f / STANCE; // +0.5 -> -0.5
      else {
        const u = (f - STANCE) / (1 - STANCE);
        const e = u * u * (3 - 2 * u);
        along = -0.5 + e;
        lift = Math.sin(u * Math.PI) * 0.12 * mv;
        heel = Math.sin(u * Math.PI) * 0.5 * mv;
      }
      // combat stance when still: lead foot forward and turned out, rear foot back
      const side = isLeft ? 1 : -1;
      const stagger = (isLeft ? 0.2 : -0.16) * (1 - mv);
      const tgt = _cP.copy(base)
        .addScaledVector(left, side * (0.19 + 0.03 * (1 - mv)))
        .addScaledVector(fwd, stagger - 0.02)
        .addScaledVector(travel, along * sweep);
      tgt.y = base.y + 0.095 + lift;
      const pole = _cK.copy(fwd).addScaledVector(left, side * 0.55).normalize();
      const thigh = isLeft ? b.ThighL : b.ThighR, shin = isLeft ? b.ShinL : b.ShinR, foot = isLeft ? b.FootL : b.FootR;
      solveTwoBone(thigh, shin, foot, tgt, pole, w);
      // keep the sole flat on the ground (toes out a little), heel rising through the swing
      _cQ.setFromEuler(_e.set(heel, ry + side * (0.22 + 0.2 * (1 - mv)), 0, 'YXZ'));
      if (w > 0.6) setWorldQuaternion(foot, _cQ);
      // report a footstep when a foot touches down
      if (mv > 0.5 && f < 0.08 && this.crouchLastStep !== i + 1) { this.crouchLastStep = i + 1; this.footstep = true; }
    }

    // ---- unarmed: hands held ready in front of the chest instead of hanging
    if (!p.armed) {
      b.Chest.updateMatrixWorld(true);
      const chest = _cC.setFromMatrixPosition(b.Chest.matrixWorld);
      for (let i = 0; i < 2; i++) {
        const isLeft = i === 0, side = isLeft ? 1 : -1;
        const swing = Math.sin(ph * Math.PI * 2 + (isLeft ? Math.PI : 0)) * 0.07 * mv;
        const tgt = _cP.copy(chest).addScaledVector(fwd, 0.24 + swing).addScaledVector(left, side * 0.2);
        tgt.y -= 0.34;
        const pole = _cK.set(0, -1, 0).addScaledVector(left, side * 0.8).addScaledVector(fwd, -0.3).normalize();
        if (isLeft) solveTwoBone(b.ArmL, b.ForeArmL, b.HandL, tgt, pole, w);
        else solveTwoBone(b.ArmR, b.ForeArmR, b.HandR, tgt, pole, w);
      }
    }
  }

  /** Snap smoothing state (after teleports / respawn). */
  snap(yaw: number) {
    this.legYaw = yaw;
    this.root.rotation.y = yaw + Math.PI;
    this.crouchAmt = 0;
    this.landT = 0;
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

