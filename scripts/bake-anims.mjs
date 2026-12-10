// Retargets the CC0 Mesh2Motion human animation set onto this game's character skeleton and writes one compact file.
//   node scripts/bake-anims.mjs            -> public/models/shooter-anims.bin
//   node scripts/bake-anims.mjs --report   -> also prints per-clip stride / ground-speed measurements
//
// Source clips: tools/anim-src/mesh2motion/*.glb (CC0, see CREDITS.md). Their rig is a 66-joint T-pose skeleton with
// rolled bones; ours is a 52-joint skeleton whose bones all have identity rest rotation and whose arms hang down.
// Method (world-space delta retarget):
//   1. Reference pose: rotate our limbs so every limb bone points the way the source bone points in its rest pose
//      (arms out to a T, same leg splay; hands matched on two axes). Spine, head and feet keep their own rest.
//   2. Per frame, per bone: delta = sourceWorld(t) * sourceRestWorld^-1 ; ourWorld = delta * ourReferenceWorld.
//      Working in world space folds the source's clavicle motion into our upper arm (we have no clavicles).
//   3. Hips translation is scaled by the ratio of hip heights.
// Loops are closed properly: the source files drop the duplicated last frame, so the wrap segment is rebuilt.
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const SRC = 'tools/anim-src/mesh2motion';
const OUT = 'public/models/shooter-anims.bin';
const FPS = 30;
const report = process.argv.includes('--report');

/** name in game, source file, loops?, travel axis for the stride measurement ('z' forward, 'x' sideways, '' none) */
const CLIPS = [
  ['idle', 'idle-a', true, ''],
  ['walk', 'walk', true, 'z'],
  ['run', 'jog', true, 'z'],
  ['sprint', 'sprint', true, 'z'],
  ['crouchIdle', 'crouch-idle', true, ''],
  ['crouchWalk', 'crouch-walk', true, 'z'],
  ['air', 'jump-air', true, ''],
  ['fall', 'freefall', true, ''],
  ['rifleIdle', 'rifle-idle', true, ''],
  ['rifleWalk', 'rifle-walk', true, 'z'],
  ['rifleRun', 'rifle-run', true, 'z'],
  ['rifleFire', 'rifle-fire', false, ''],
  ['rifleReload', 'rifle-reload', false, ''],
  ['swim', 'swim-fwd', true, ''],
  ['tread', 'swim-idle', true, ''],
  ['drive', 'driving', true, ''],
];

/**
 * Metres travelled per loop on the source rig: the authored root-motion distance of the same clips in the Universal
 * Animation Library (walk 1.3, jog 5.0, sprint 5.5, crouch 1.5), times a correction measured on this character with
 * `node tests/animation-test.mjs --calibrate` (our legs are proportioned differently, so the planted foot covers a
 * little less ground than hip-height scaling predicts).
 */
const KNOWN_STRIDE = { walk: 1.3 * 0.946, jog: 5.0 * 0.976, sprint: 5.5 * 0.92, 'crouch-walk': 1.5 * 0.885 };

// ---------------------------------------------------------------- target skeleton (from the GLB's JSON chunk)
function readGlbJson(file) {
  const b = fs.readFileSync(file);
  return JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString());
}
const tj = readGlbJson('public/models/character.glb');
const tBones = new Map();
for (const n of tj.nodes) {
  const o = new THREE.Bone();
  o.name = n.name;
  if (n.translation) o.position.fromArray(n.translation);
  if (n.rotation) o.quaternion.fromArray(n.rotation);
  if (n.scale) o.scale.fromArray(n.scale);
  tBones.set(n.name, o);
}
tj.nodes.forEach((n) => (n.children || []).forEach((c) => tBones.get(n.name).add(tBones.get(tj.nodes[c].name))));
const tRoot = tBones.get('Character');
const JOINTS = tj.skins[0].joints.map((j) => tj.nodes[j].name); // parents come before children
tRoot.updateMatrixWorld(true);

const side = (l, r) => (s) => (s === 'L' ? l : r);
const MAP = { Hips: 'pelvis', Spine: 'spine_01', Spine1: 'spine_02', Chest: 'spine_03', Neck: 'neck_01', Head: 'head' };
for (const s of ['L', 'R']) {
  const u = s.toLowerCase();
  Object.assign(MAP, { [`Arm${s}`]: `upperarm_${u}`, [`ForeArm${s}`]: `lowerarm_${u}`, [`Hand${s}`]: `hand_${u}`, [`Thigh${s}`]: `thigh_${u}`, [`Shin${s}`]: `calf_${u}`, [`Foot${s}`]: `foot_${u}` });
  const long = side('Left', 'Right')(s);
  MAP[`${long}ToeBase`] = `ball_${u}`;
  for (const f of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) for (const k of [1, 2, 3]) MAP[`${long}Hand${f}${k}`] = `${f.toLowerCase()}_0${k}_${u}`;
}
/** Limb bones whose direction is matched to the source rest pose, with the child that defines the direction. */
const AIM = {};
for (const s of ['L', 'R']) {
  const long = side('Left', 'Right')(s);
  Object.assign(AIM, { [`Arm${s}`]: `ForeArm${s}`, [`ForeArm${s}`]: `Hand${s}`, [`Thigh${s}`]: `Shin${s}`, [`Shin${s}`]: `Foot${s}` });
  for (const f of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) { AIM[`${long}Hand${f}1`] = `${long}Hand${f}2`; AIM[`${long}Hand${f}2`] = `${long}Hand${f}3`; }
}

// ---------------------------------------------------------------- source loading
const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
async function loadSource(file) {
  const buf = fs.readFileSync(path.join(SRC, `${file}.glb`));
  const gltf = await new Promise((res, rej) => loader.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', res, rej));
  const bones = new Map();
  gltf.scene.traverse((o) => bones.set(o.name === 'Head' ? 'head' : o.name, o));
  return { scene: gltf.scene, clip: gltf.animations[0], bones };
}

const wpos = (o, out = new THREE.Vector3()) => out.setFromMatrixPosition(o.matrixWorld);
const wquat = (o, out = new THREE.Quaternion()) => o.getWorldQuaternion(out);
function setWorldQuat(bone, q) {
  const pq = bone.parent.getWorldQuaternion(new THREE.Quaternion());
  bone.quaternion.copy(pq.invert()).multiply(q);
  bone.updateMatrixWorld(true);
}

// ---------------------------------------------------------------- 1. reference pose
const first = await loadSource(CLIPS[0][1]);
first.scene.updateMatrixWorld(true); // rest pose (no mixer applied yet)
const sRest = new Map();
for (const [t, s] of Object.entries(MAP)) {
  if (!first.bones.get(s)) throw new Error(`source bone missing: ${s}`);
  sRest.set(t, { q: wquat(first.bones.get(s)), p: wpos(first.bones.get(s)) });
}
const handFrame = (get, s) => {
  const long = side('Left', 'Right')(s);
  const w = get(`Hand${s}`), m = get(`${long}HandMiddle1`), i = get(`${long}HandIndex1`), p = get(`${long}HandPinky1`);
  const dir = m.clone().sub(w).normalize();
  const normal = i.clone().sub(w).cross(p.clone().sub(w)).normalize();
  const sideways = new THREE.Vector3().crossVectors(normal, dir).normalize();
  normal.crossVectors(dir, sideways).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(sideways, normal, dir));
};
for (const name of JOINTS) {
  const bone = tBones.get(name);
  if (AIM[name]) {
    const dirT = wpos(tBones.get(AIM[name])).sub(wpos(bone)).normalize();
    const dirS = sRest.get(AIM[name]).p.clone().sub(sRest.get(name).p).normalize();
    setWorldQuat(bone, new THREE.Quaternion().setFromUnitVectors(dirT, dirS).multiply(wquat(bone)));
  } else if (name === 'HandL' || name === 'HandR') {
    const s = name.slice(-1);
    const fT = handFrame((n) => wpos(tBones.get(n)), s), fS = handFrame((n) => sRest.get(n).p, s);
    setWorldQuat(bone, fS.multiply(fT.invert()).multiply(wquat(bone)));
  }
}
tRoot.updateMatrixWorld(true);
const tRef = new Map(JOINTS.map((n) => [n, wquat(tBones.get(n))]));
const tRefLocal = new Map(JOINTS.map((n) => [n, tBones.get(n).quaternion.clone()]));
const tHipRest = tBones.get('Hips').position.clone();
const hipScale = tHipRest.y / sRest.get('Hips').p.y;
if (report) {
  const span = wpos(tBones.get('HandL')).distanceTo(wpos(tBones.get('HandR')));
  console.log(`reference pose: hand span ${span.toFixed(2)} m, hands at y ${wpos(tBones.get('HandL')).y.toFixed(2)}, hip scale ${hipScale.toFixed(3)}`);
}

// ---------------------------------------------------------------- 2. per-clip retarget
function sampleSource(src, mixer, t) {
  mixer.setTime(Math.min(Math.max(t, 0), src.clip.duration - 1e-4));
  src.scene.updateMatrixWorld(true);
  const q = new Map();
  for (const [tn, sn] of Object.entries(MAP)) q.set(tn, wquat(src.bones.get(sn)));
  return { q, hip: wpos(src.bones.get('pelvis')) };
}

const out = [];
const meta = [];
for (const [name, file, loop, axis] of CLIPS) {
  const src = file === CLIPS[0][1] ? first : await loadSource(file);
  const mixer = new THREE.AnimationMixer(src.scene);
  const action = mixer.clipAction(src.clip);
  action.play(); // repeating; sample times are kept just inside the clip so the mixer never wraps or finishes
  const times = src.clip.tracks.find((t) => t.name === 'pelvis.quaternion').times;
  const keyDt = times.length > 1 ? (times[times.length - 1] - times[0]) / (times.length - 1) : 1 / 24;
  const dur = src.clip.duration;
  // a loop's true period includes the dropped closing frame
  const firstPose = sampleSource(src, mixer, 0), lastPose = sampleSource(src, mixer, dur);
  let closeGap = 0;
  for (const n of Object.keys(MAP)) closeGap = Math.max(closeGap, firstPose.q.get(n).angleTo(lastPose.q.get(n)));
  const wrap = loop && closeGap > 0.02 ? keyDt : 0;
  const period = dur + wrap;
  const frames = Math.max(2, Math.round(period * FPS) + 1);
  const hips = new Float32Array(frames * 3);
  const quats = new Int16Array(frames * JOINTS.length * 4);
  const feet = [];
  for (let f = 0; f < frames; f++) {
    const t = Math.min(period, (f / (frames - 1)) * period);
    let s;
    if (loop && f === frames - 1) s = sampleSource(src, mixer, 0);
    else if (t <= dur) s = sampleSource(src, mixer, t);
    else {
      const k = (t - dur) / wrap;
      s = { q: new Map(), hip: lastPose.hip.clone().lerp(firstPose.hip, k) };
      for (const n of Object.keys(MAP)) s.q.set(n, lastPose.q.get(n).clone().slerp(firstPose.q.get(n), k));
    }
    // world delta from the source rest pose, applied to our reference pose
    for (let j = 0; j < JOINTS.length; j++) {
      const n = JOINTS[j], bone = tBones.get(n);
      if (s.q.has(n)) {
        const delta = s.q.get(n).clone().multiply(sRest.get(n).q.clone().invert());
        setWorldQuat(bone, delta.multiply(tRef.get(n)));
      } else bone.quaternion.copy(tRefLocal.get(n));
      if (n === 'Hips') {
        const d = s.hip.clone().sub(sRest.get('Hips').p).multiplyScalar(hipScale);
        bone.position.copy(tHipRest).add(d);
      }
      bone.updateMatrixWorld(true);
    }
    const hp = tBones.get('Hips').position;
    hips.set([hp.x, hp.y, hp.z], f * 3);
    for (let j = 0; j < JOINTS.length; j++) {
      const q = tBones.get(JOINTS[j]).quaternion;
      const o = (f * JOINTS.length + j) * 4;
      // keep consecutive frames on the same hemisphere so linear interpolation takes the short way
      let sgn = 1;
      if (f > 0) { const p = o - JOINTS.length * 4; if (quats[p] * q.x + quats[p + 1] * q.y + quats[p + 2] * q.z + quats[p + 3] * q.w < 0) sgn = -1; }
      quats[o] = Math.round(q.x * 32767 * sgn); quats[o + 1] = Math.round(q.y * 32767 * sgn); quats[o + 2] = Math.round(q.z * 32767 * sgn); quats[o + 3] = Math.round(q.w * 32767 * sgn);
    }
    feet.push({ L: wpos(tBones.get('FootL')), R: wpos(tBones.get('FootR')), TL: wpos(tBones.get('LeftToeBase')), TR: wpos(tBones.get('RightToeBase')) });
  }
  // ---- stride measurement: how far the body would travel per cycle if the planted foot did not slide
  let minY = Infinity;
  const m = { name, frames, duration: +period.toFixed(4), loop };
  for (const ft of feet) minY = Math.min(minY, ft.L.y, ft.R.y);
  m.footMinY = +minY.toFixed(3);
  if (axis) {
    // A planted foot moves backwards under the body at exactly the ground speed. Take every frame step in which a
    // foot stays flat on the floor (ankle and toe both at their lowest) and use the median of those speeds.
    const dt = period / (frames - 1);
    const lows = { L: Infinity, R: Infinity, TL: Infinity, TR: Infinity };
    for (const ft of feet) for (const k of Object.keys(lows)) lows[k] = Math.min(lows[k], ft[k].y);
    const v = [];
    for (let f = 0; f < frames - 1; f++) {
      const a = feet[f], b = feet[f + 1];
      for (const [k, tk] of [['L', 'TL'], ['R', 'TR']]) {
        const flat = (x) => x[k].y < lows[k] + 0.025 && x[tk].y < lows[tk] + 0.02;
        if (flat(a) && flat(b)) v.push(-(b[k][axis] - a[k][axis]) / dt);
      }
    }
    v.sort((x, y) => x - y);
    const med = v.length ? v[Math.floor(v.length / 2)] : 0;
    m.speed = +Math.abs(med).toFixed(3);
    m.stride = +(Math.abs(med) * period).toFixed(3);
    m.plantedSamples = v.length;
    m.travel = axis === 'z' ? (med >= 0 ? 'forward' : 'backward') : med > 0 ? 'left(+x)' : 'right(-x)';
    // Authored stride where the pack publishes it (root-motion twins of the same clips, metres per cycle on the
    // source rig); otherwise the measurement, which reads about 10% short on those known clips.
    m.measuredStride = m.stride;
    m.stride = +((KNOWN_STRIDE[file] ?? (m.stride / hipScale) * 1.1) * hipScale).toFixed(3);
    m.speed = +(m.stride / period).toFixed(3);
    // sync point: the moment the left foot is furthest along the direction of travel (it is about to plant)
    let best = -Infinity, bestF = 0;
    const sgn = med >= 0 ? 1 : -1;
    for (let f = 0; f < frames - 1; f++) { const v = feet[f].L[axis] * sgn; if (v > best) { best = v; bestF = f; } }
    m.sync = +(bestF / (frames - 1)).toFixed(4);
  }
  meta.push(m);
  out.push({ hips, quats });
  mixer.stopAllAction();
  mixer.uncacheRoot(src.scene);
}

// ---------------------------------------------------------------- 3. write
const header = Buffer.from(JSON.stringify({ version: 1, fps: FPS, bones: JOINTS, clips: meta, source: 'Mesh2Motion human animations (CC0), retargeted by scripts/bake-anims.mjs' }));
const pad = (n) => (4 - (n % 4)) % 4;
const parts = [Buffer.from('DANM'), Buffer.alloc(4), header, Buffer.alloc(pad(header.length))];
parts[1].writeUInt32LE(header.length);
for (const c of out) {
  const q = Buffer.from(c.quats.buffer);
  parts.push(Buffer.from(c.hips.buffer), q, Buffer.alloc(pad(q.length)));
}
fs.writeFileSync(OUT, Buffer.concat(parts));
console.log(`wrote ${OUT}: ${meta.length} clips, ${JOINTS.length} bones, ${(Buffer.concat(parts).length / 1024).toFixed(0)} KB`);
if (report) for (const m of meta) console.log(`${m.name.padEnd(12)} ${String(m.frames).padStart(4)} frames ${m.duration.toFixed(3)} s ${m.loop ? 'loop' : 'once'}  foot min y ${m.footMinY}${m.stride !== undefined ? `  stride ${m.stride} m (measured ${m.measuredStride})  ${m.speed} m/s  ${m.travel}  sync ${m.sync}` : ''}`);
