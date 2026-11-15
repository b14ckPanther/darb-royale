// Retargets the CC0 Mesh2Motion human animation set onto this game's character skeleton and writes one compact file.
//   node scripts/bake-anims.mjs            -> public/models/shooter-anims.bin      (the clips the game plays)
//                                             public/models/shooter-anims-raw.bin  (plain retarget, for /lab's comparison)
//   node scripts/bake-anims.mjs --report   -> also prints what was measured on the source and on the result
//
// Source clips: tools/anim-src/mesh2motion/*.glb (CC0, see CREDITS.md). Their rig is a 66-joint T-pose skeleton with
// rolled bones; ours is a 52-joint skeleton whose bones all have identity rest rotation and whose arms hang down.
//
// A. Retarget (every clip)
//   1. Reference pose: rotate our limbs so every limb bone points the way the source bone points in its rest pose
//      (arms out to a T, same leg splay; hands matched on two axes). Spine, head and feet keep their own rest.
//   2. Rotations, per frame, per bone: delta = sourceWorld(t) * sourceRestWorld^-1 ; ourWorld = delta * ourReference.
//      Working in world space folds the source's clavicle motion into our upper arm (we have no clavicles).
//   3. Hips: the point halfway between the two HIP JOINTS is what gets retargeted, scaled by the ratio of LEG LENGTHS
//      (1.01). (Until pass 4 the pelvis bone's own origin was used, scaled by the ratio of the pelvis origins' heights,
//      1.075: the two rigs put that origin in different places, so every up-down and side-to-side hip movement came
//      out 7.5% too big for these legs.)
//   4. Feet: each ankle is put where the source ankle is (leg vector scaled by leg length; height from the sole's
//      clearance over the floor, so a foot that is down on the source is down on ours), with two-bone IK on the leg.
//
// B. Gait shaping (walk, run, sprint, crouch-walk, rifle walk / run): the source loops are stylised - the jog hangs in
//    the air for 0.3 s a step and lifts the body 24 cm, the walk is a 0.8 m/s stroll. Each gait is rebuilt for the speed
//    the game actually moves at (src/config/tuning.ts):
//   - re-timed to a human cadence for that speed (rate r);
//   - the airborne lift (how far the lower foot is off the floor) is scaled by 1/r^2 - a flight that lasts 1/r as long
//     rises 1/r^2 as high - and comes off the hips and both feet alike;
//   - what is left of the up-down hip travel is limited to a few centimetres (the stance knee takes it up);
//   - side-to-side hip sway is scaled by 1/r;
//   - the stride is scaled so the planted foot moves back under the body at exactly the ground speed, and during
//     stance the foot's path is made exactly straight and even, so a planted foot cannot slide when the clip is played
//     at its own speed;
//   - unarmed arm swing is scaled to a range that suits the cadence, elbows keep a relaxed bend.
//   The clip starts where the left foot comes down; stance phases are stored for the game's foot planting.
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const SRC = 'tools/anim-src/mesh2motion';
const OUT = 'public/models/shooter-anims.bin';
const OUT_RAW = 'public/models/shooter-anims-raw.bin';
const report = process.argv.includes('--report');

/** Ground speeds the game moves at (single source: src/config/tuning.ts). */
const tuning = fs.readFileSync('src/config/tuning.ts', 'utf8');
const MOVE = (k) => Number(new RegExp(`\\b${k}:\\s*([\\d.]+)`).exec(tuning)[1]);

/**
 * name in game, source file, loops?, feet on the floor?, gait shaping:
 *   speed   ground speed the clip is built for (m/s)        period  seconds per stride cycle (two steps) at that speed
 *   bob     most the hips may rise and fall (m)             arms    scale on the unarmed arm swing
 *   torso   scale on the spine's rocking (it was animated against a 24 cm bounce that is no longer there)
 *   lift    scale on how high a swinging foot is carried    toe     how much of the swinging foot's own tilt is kept
 *   elbow   scale on the elbow bend
 *   vault   walk the hips over the planted leg: they ride as high as an almost straight leg allows, within `bob`
 *   stance  share of the cycle each foot spends on the floor (running gaits; the source jog floats for 63% of it).
 *           jog and run are two builds of the same source clip with the SAME share, so they stay in step with each
 *           other at every moment and any mix of the two (speeds from 2.8 to 5 m/s) is as clean as either
 */
const CLIPS = [
  { name: 'idle', file: 'idle-a', loop: true, ground: true },
  { name: 'walk', file: 'walk', loop: true, ground: true, gait: { speed: 1.5, period: 0.92, bob: 0.04, vault: true, lift: 0.5, toe: 0.55, elbow: 0.6, arms: 0.9 } },
  { name: 'jog', file: 'jog', loop: true, ground: true, gait: { speed: 2.8, period: 0.74, stance: 0.28, bob: 0.05, lift: 0.6, arms: 0.55, torso: 0.5 } },
  { name: 'run', file: 'jog', loop: true, ground: true, gait: { speed: MOVE('run'), period: 0.7, stance: 0.28, bob: 0.06, arms: 0.7, torso: 0.6 } },
  { name: 'sprint', file: 'sprint', loop: true, ground: true, gait: { speed: MOVE('sprint'), period: 0.56, stance: 0.23, bob: 0.055, arms: 0.85, torso: 0.7 } },
  { name: 'crouchIdle', file: 'crouch-idle', loop: true, ground: true },
  { name: 'crouchWalk', file: 'crouch-walk', loop: true, ground: true, gait: { speed: MOVE('crouch'), period: 1.0, bob: 0.035 } },
  { name: 'air', file: 'jump-air', loop: true },
  { name: 'fall', file: 'freefall', loop: true },
  { name: 'rifleIdle', file: 'rifle-idle', loop: true, ground: true },
  { name: 'rifleWalk', file: 'rifle-walk', loop: true, ground: true, gait: { speed: 1.5, period: 0.92, bob: 0.03 } },
  { name: 'rifleRun', file: 'rifle-run', loop: true, ground: true, gait: { speed: MOVE('walk'), period: 0.8, bob: 0.045, lift: 0.7 } },
  { name: 'rifleFire', file: 'rifle-fire', loop: false, ground: true },
  { name: 'rifleReload', file: 'rifle-reload', loop: false, ground: true },
  { name: 'swim', file: 'swim-fwd', loop: true },
  { name: 'tread', file: 'swim-idle', loop: true },
  { name: 'drive', file: 'driving', loop: true },
];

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
/** Our skeleton at rest (before the reference pose is built): world position and rotation of every joint. */
const tRest = new Map(JOINTS.map((n) => [n, { p: new THREE.Vector3().setFromMatrixPosition(tBones.get(n).matrixWorld), q: tBones.get(n).getWorldQuaternion(new THREE.Quaternion()) }]));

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
const first = await loadSource(CLIPS[0].file);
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
// The feet keep their own rest orientation in the reference pose (they are children of the re-aimed shins and would
// otherwise carry the shins' few degrees of roll into every frame, so a foot that is flat on the source is not flat here).
for (const n of ['FootL', 'FootR']) setWorldQuat(tBones.get(n), tRest.get(n).q);
tRoot.updateMatrixWorld(true);
const tRef = new Map(JOINTS.map((n) => [n, wquat(tBones.get(n))]));
const tRefLocal = new Map(JOINTS.map((n) => [n, tBones.get(n).quaternion.clone()]));
const tHipRest = tBones.get('Hips').position.clone();

// ---------------------------------------------------------------- proportions
const mid = (a, b) => a.clone().add(b).multiplyScalar(0.5);
const sP = (n) => sRest.get(n).p, tP = (n) => tRest.get(n).p;
const legS = sP('ThighL').distanceTo(sP('ShinL')) + sP('ShinL').distanceTo(sP('FootL'));
const legT = tP('ThighL').distanceTo(tP('ShinL')) + tP('ShinL').distanceTo(tP('FootL'));
const S = legT / legS; // leg-length ratio: the scale for everything the legs carry
const hjRestS = mid(sP('ThighL'), sP('ThighR')), hjRestT = mid(tP('ThighL'), tP('ThighR'));
/** Sole points relative to the ankle in each rig's rest pose: under the heel and under the ball of the foot. */
const soleS = { L: [], R: [] }, soleT = { L: [], R: [] };
for (const [k, long] of [['L', 'Left'], ['R', 'Right']]) {
  const aS = sP(`Foot${k}`), bS = sP(`${long}ToeBase`), aT = tP(`Foot${k}`), bT = tP(`${long}ToeBase`);
  soleS[k].push(new THREE.Vector3(0, -aS.y, -0.06), new THREE.Vector3(0, -aS.y, bS.z - aS.z));
  soleT[k].push(new THREE.Vector3(0, -aT.y, -0.06), new THREE.Vector3(0, -aT.y, bT.z - aT.z));
}
/** From our ankle to the ball of the foot (the toe joint), at rest. */
const ballT = { L: tP('LeftToeBase').clone().sub(tP('FootL')), R: tP('RightToeBase').clone().sub(tP('FootR')) };
/** ... and to a point under the heel at the same depth. */
const heelT = { L: new THREE.Vector3(0, ballT.L.y, -0.06), R: new THREE.Vector3(0, ballT.R.y, -0.06) };
/** How high the ankle is above the lowest point of the sole, for a foot turned by world rotation q from rest. */
const ankleOverSole = (pts, q) => Math.max(...pts.map((p) => -p.clone().applyQuaternion(q).y));
if (report) {
  const span = wpos(tBones.get('HandL')).distanceTo(wpos(tBones.get('HandR')));
  console.log(`reference pose: hand span ${span.toFixed(2)} m, hands at y ${wpos(tBones.get('HandL')).y.toFixed(2)}`);
  console.log(`legs: source ${legS.toFixed(3)} m, ours ${legT.toFixed(3)} m -> scale ${S.toFixed(4)}   (pelvis-origin height ratio, used before: ${(tHipRest.y / sP('Hips').y).toFixed(3)})`);
  console.log(`hip joints at rest: source y ${hjRestS.y.toFixed(3)}, ours y ${hjRestT.y.toFixed(3)}; ankles: source y ${sP('FootL').y.toFixed(3)}, ours y ${tP('FootL').y.toFixed(3)}`);
}

// ---------------------------------------------------------------- sampling the source
const POS = ['Hips', 'ThighL', 'ThighR', 'FootL', 'FootR', 'Head', 'HandL', 'HandR'];
function sampleAt(src, mixer, t) {
  mixer.setTime(Math.min(Math.max(t, 0), src.clip.duration - 1e-4));
  src.scene.updateMatrixWorld(true);
  const q = new Map(), p = new Map();
  for (const [tn, sn] of Object.entries(MAP)) q.set(tn, wquat(src.bones.get(sn)));
  for (const n of POS) p.set(n, wpos(src.bones.get(MAP[n])));
  return { q, p };
}
function mixSamples(a, b, k) {
  const q = new Map(), p = new Map();
  for (const [n, v] of a.q) q.set(n, v.clone().slerp(b.q.get(n), k));
  for (const [n, v] of a.p) p.set(n, v.clone().lerp(b.p.get(n), k));
  return { q, p };
}
/** Opens a source clip and returns a function giving the pose at a phase (0..1 of the loop, or of the clip). */
async function openClip(def) {
  const src = await loadSource(def.file);
  const mixer = new THREE.AnimationMixer(src.scene);
  mixer.clipAction(src.clip).play(); // sample times are kept just inside the clip so the mixer never wraps
  const times = src.clip.tracks.find((t) => t.name === 'pelvis.quaternion').times;
  const keyDt = times.length > 1 ? (times[times.length - 1] - times[0]) / (times.length - 1) : 1 / 24;
  const dur = src.clip.duration;
  // a loop's true period includes the closing frame the source files drop
  const first = sampleAt(src, mixer, 0), last = sampleAt(src, mixer, dur);
  let gap = 0;
  for (const n of Object.keys(MAP)) gap = Math.max(gap, first.q.get(n).angleTo(last.q.get(n)));
  const wrap = def.loop && gap > 0.02 ? keyDt : 0;
  const period = dur + wrap;
  const at = (phase) => {
    const t = (def.loop ? phase - Math.floor(phase) : Math.min(1, Math.max(0, phase))) * period;
    return t <= dur ? sampleAt(src, mixer, t) : mixSamples(last, first, (t - dur) / wrap);
  };
  return { at, period, close: () => { mixer.stopAllAction(); mixer.uncacheRoot(src.scene); } };
}

// ---------------------------------------------------------------- leg IK (keeps the knee where the retarget put it)
const _ax = new THREE.Vector3();
function rotateWorld(bone, q) { setWorldQuat(bone, q.clone().multiply(wquat(bone))); }
function legIK(up, lo, end, target) {
  const a = wpos(up), b = wpos(lo), c = wpos(end);
  const lab = a.distanceTo(b), lbc = b.distanceTo(c);
  const want = Math.min(Math.max(a.distanceTo(target), Math.abs(lab - lbc) + 1e-3), (lab + lbc) * 0.9995);
  const u = a.clone().sub(b).normalize(), w = c.clone().sub(b).normalize();
  const cur = Math.acos(Math.min(1, Math.max(-1, u.dot(w))));
  const need = Math.acos(Math.min(1, Math.max(-1, (lab * lab + lbc * lbc - want * want) / (2 * lab * lbc))));
  _ax.crossVectors(u, w);
  if (_ax.lengthSq() < 1e-8) _ax.set(-1, 0, 0); // a dead-straight leg: the knee is a hinge that folds the shin back
  rotateWorld(lo, new THREE.Quaternion().setFromAxisAngle(_ax.normalize(), need - cur));
  const c2 = wpos(end);
  rotateWorld(up, new THREE.Quaternion().setFromUnitVectors(c2.sub(a).normalize(), target.clone().sub(a).normalize()));
}

// ---------------------------------------------------------------- periodic helpers
const wrapI = (i, n) => ((i % n) + n) % n;
function smoothLoop(a, sigma) {
  const n = a.length, out = new Float64Array(n), r = Math.ceil(sigma * 3);
  for (let i = 0; i < n; i++) { let s = 0, w = 0; for (let d = -r; d <= r; d++) { const g = Math.exp(-(d * d) / (2 * sigma * sigma)); s += a[wrapI(i + d, n)] * g; w += g; } out[i] = s / w; }
  return out;
}
/** Longest run of `true` in a circular array -> [start, length]. */
function longestRun(mask) {
  const n = mask.length;
  if (mask.every(Boolean)) return [0, n];
  let best = [0, 0];
  for (let i = 0; i < n; i++) {
    if (!mask[i] || mask[wrapI(i - 1, n)]) continue;
    let len = 0; while (mask[wrapI(i + len, n)]) len++;
    if (len > best[1]) best = [i, len];
  }
  return best;
}
const smooth01 = (x) => x * x * (3 - 2 * x);

// ---------------------------------------------------------------- one clip
/**
 * Builds one clip on our skeleton. `shape` false = the plain retarget (source timing, nothing altered), true = with
 * the gait shaping described at the top of this file.
 */
async function buildClip(def, shape) {
  const clip = await openClip(def);
  const gait = shape ? def.gait : null;
  const period = gait ? gait.period : clip.period;
  const fps = gait ? 60 : 30;
  const M = Math.max(1, Math.round(period * fps)); // samples per loop (a loop's last frame repeats the first)
  const frames = M + 1;
  const count = def.loop ? M : frames;
  const info = { name: def.name };

  // ---- what the source feet do: clearance of each sole over the floor
  const footDelta = (s, k) => s.q.get(`Foot${k}`).clone().multiply(sRest.get(`Foot${k}`).q.clone().invert());
  const clearOf = (s, k) => s.p.get(`Foot${k}`).y - ankleOverSole(soleS[k], footDelta(s, k));
  const hjOf = (s) => mid(s.p.get('ThighL'), s.p.get('ThighR'));

  let plan = null;
  /** Source phase for output sample i (identity unless the gait is re-timed inside the cycle). */
  let srcPhase = (i) => (def.loop ? i / M : i / (frames - 1));
  if (def.gait) {
    // ---- analysis on a dense sampling of the source loop (always done; only applied when shaping)
    const NA = 240, dtA = clip.period / NA;
    const analyse = (phase0) => {
      const dense = Array.from({ length: NA }, (_, i) => clip.at(phase0 + i / NA));
      const clear = { L: dense.map((s) => clearOf(s, 'L')), R: dense.map((s) => clearOf(s, 'R')) };
      const rel = { L: dense.map((s) => s.p.get('FootL').z - hjOf(s).z), R: dense.map((s) => s.p.get('FootR').z - hjOf(s).z) };
      const vel = {};
      for (const k of ['L', 'R']) vel[k] = rel[k].map((z, i) => -(rel[k][wrapI(i + 2, NA)] - rel[k][wrapI(i - 2, NA)]) / (4 * dtA));
      // A foot is planted while its sole is on the floor AND it travels back under the hips at the ground speed
      // (a foot skimming forward just above the floor is not planted).
      const down = [];
      for (const k of ['L', 'R']) for (let i = 0; i < NA; i++) if (clear[k][i] < 0.03 && vel[k][i] > 0) down.push(vel[k][i]);
      down.sort((x, y) => x - y);
      const vS = down[Math.floor(down.length / 2)]; // ground speed the source clip is animated for
      const stance = {};
      for (const k of ['L', 'R']) stance[k] = longestRun(clear[k].map((c, i) => c < 0.03 && vel[k][i] > vS * 0.55));
      return { dense, clear, rel, vS, stance };
    };
    const phase0 = analyse(0).stance.L[0] / NA; // the loop starts where the left foot comes down
    const A = analyse(phase0);
    const launchA = smoothLoop(A.clear.L.map((c, i) => Math.max(0, Math.min(c, A.clear.R[i]))), 2);
    const sL = A.stance.L[1] / NA, aR = A.stance.R[0] / NA, sR = A.stance.R[1] / NA;
    const gap1 = aR - sL, gap2 = 1 - (aR + sR); // > 0: both feet off the floor between the stances
    const travel = ['L', 'R'].map((k) => A.rel[k][A.stance[k][0]] - A.rel[k][wrapI(A.stance[k][0] + A.stance[k][1] - 1, NA)]).reduce((x, y) => x + y, 0) / 2;
    const hipY = A.dense.map((s) => hjOf(s).y), headY = A.dense.map((s) => s.p.get('Head').y), hipX = A.dense.map((s) => hjOf(s).x);
    const span = (a) => Math.max(...a) - Math.min(...a);
    Object.assign(info, {
      srcPeriod: clip.period, srcSpeed: A.vS, srcStride: A.vS * clip.period, srcStanceShare: (sL + sR) / 2, srcStanceTravel: travel, srcLaunch: Math.max(...launchA),
      srcFlightShare: Math.max(0, gap1) + Math.max(0, gap2), srcHipBob: span(hipY), srcHeadBob: span(headY), srcSway: span(hipX), srcPhase0: phase0,
    });
    // ---- re-timing inside the cycle: give each stance the share of the cycle a person's foot spends on the ground at
    // this speed, and the flights what is left. W maps output phase -> source phase (measured from phase0).
    const K = 1200;
    let W = Float64Array.from({ length: K + 1 }, (_, j) => j / K);
    const flying = gap1 > 0.02 && gap2 > 0.02;
    let outStance = { L: [0, sL], R: [aR, sR] };
    if (gait && gait.stance && flying) {
      const g = 1 - 2 * gait.stance, g1 = (g * gap1) / (gap1 + gap2);
      const knotsOut = [0, gait.stance, gait.stance + g1, 2 * gait.stance + g1, 1], knotsSrc = [0, sL, aR, aR + sR, 1];
      let rho = new Float64Array(K);
      for (let j = 0; j < K; j++) {
        const u = (j + 0.5) / K;
        let seg = 0; while (seg < 3 && u >= knotsOut[seg + 1]) seg++;
        rho[j] = (knotsSrc[seg + 1] - knotsSrc[seg]) / (knotsOut[seg + 1] - knotsOut[seg]);
      }
      rho = smoothLoop(rho, K * 0.012);
      const total = rho.reduce((x, y) => x + y, 0) / K;
      W = new Float64Array(K + 1);
      for (let j = 0; j < K; j++) W[j + 1] = W[j] + rho[j] / total / K;
      const inv = (v) => { let j = 0; while (j < K && W[j + 1] < v) j++; return (j + (v - W[j]) / Math.max(1e-9, W[j + 1] - W[j])) / K; };
      outStance = { L: [0, inv(sL)], R: [inv(aR), inv(aR + sR) - inv(aR)] };
    }
    const warp = (u) => { const x = Math.min(K - 1e-9, Math.max(0, u * K)), j = Math.floor(x); return W[j] + (W[j + 1] - W[j]) * (x - j); };
    if (shape) srcPhase = (i) => phase0 + warp(i / M);
    else srcPhase = (i) => phase0 + i / M;
    const n = count;
    const rate = gait ? clip.period / gait.period : 1;
    const stanceOut = (outStance.L[1] + outStance.R[1]) / 2; // share of the output cycle a foot is planted
    const flightOut = Math.max(0, 1 - 2 * stanceOut) / 2, flightSrc = (Math.max(0, gap1) + Math.max(0, gap2)) / 2;
    // a flight that lasts k times as long rises k^2 as high
    const keep = !gait ? 1 : flying ? Math.min(1, ((flightOut * period) / (flightSrc * clip.period)) ** 2) : Math.min(1, 1 / (rate * rate));
    const toRun = ([a, len]) => { const i0 = Math.ceil(a * n - 1e-6), i1 = Math.floor((a + len) * n + 1e-6); return [wrapI(i0, n), Math.max(2, i1 - i0 + 1)]; };
    plan = { n, dt: period / n, rate, keep, vS: A.vS,
      stance: { L: toRun(outStance.L), R: toRun(outStance.R) },
      launchAt: (i) => { const x = wrapI(Math.round((srcPhase(i) - phase0) * NA), NA); return launchA[x]; },
      lat: gait ? Math.min(1, 1 / rate) : 1,
      stride: gait ? (gait.speed * stanceOut * period) / (travel * S) : 1,
      speed: gait ? gait.speed : A.vS * S,
      swingStiff: gait?.swingStiff ?? 0.1, bob: gait?.bob ?? Infinity, arms: gait?.arms ?? 1, torso: gait?.torso ?? 1, lift: gait?.lift ?? 1, toe: gait?.toe ?? 1, elbow: gait?.elbow ?? 1 };
    Object.assign(info, { rate, keep, strideScale: plan.stride, lat: plan.lat, stanceShare: stanceOut,
      phaseMap: Array.from({ length: 33 }, (_, j) => +(phase0 + (shape ? warp(j / 32) : j / 32)).toFixed(5)) });
  }
  const samples = Array.from({ length: count }, (_, i) => clip.at(srcPhase(i)));
  if (plan) {
    plan.launch = Float64Array.from({ length: count }, (_, i) => plan.launchAt(i));
    plan.rel = { L: samples.map((s) => s.p.get('FootL').z - hjOf(s).z), R: samples.map((s) => s.p.get('FootR').z - hjOf(s).z) };
  }

  // ---- hip-joint path and ankle targets for every sample
  const n = count;
  const HJ = samples.map((s) => {
    const h = hjOf(s).sub(hjRestS).multiplyScalar(S);
    if (plan) h.x *= plan.lat;
    return h.add(hjRestT);
  });
  const limitBob = () => {
    const lo = Math.min(...HJ.map((h) => h.y)), range = Math.max(...HJ.map((h) => h.y)) - lo;
    if (range > plan.bob) for (const h of HJ) h.y = lo + (h.y - lo) * (plan.bob / range);
  };
  if (plan) {
    for (let i = 0; i < n; i++) HJ[i].y -= (1 - plan.keep) * plan.launch[i] * S;
    limitBob();
  }
  /**
   * Planting. What stays put while a foot is down is the part of the sole that carries it: the heel when it lands
   * heel first, the ball of the foot once the heel lifts, and while it stands flat the whole foot. So through each
   * stance the ankle's path is rebuilt from that rule - the carrying point does not move over the ground, the foot
   * rolls over it as the clip tilts it - at exactly the ground speed. (With the ankle itself held, the toe slid back
   * 7 cm at every heel-off.) `T` = ankle targets, `D` = the foot's world rotation from rest, per sample; corrected in place.
   */
  const carryPoint = (k, d) => {
    const ball = ballT[k].clone().applyQuaternion(d), heel = heelT[k].clone().applyQuaternion(d);
    const w = Math.min(1, Math.max(0, 0.5 + (ball.y - heel.y) / 0.03)); // 1: the heel carries (it is the lower one)
    return ballT[k].clone().lerp(heelT[k], w); // in the foot's own frame
  };
  const plantFoot = (k, T, D) => {
    const [a, len] = plan.stance[k];
    // the ankle's path through the stance, from rolling without slipping on a floor that moves back at the ground speed
    const P = [{ x: 0, z: 0 }];
    for (let j = 0; j < len - 1; j++) {
      const i = wrapI(a + j, n), i1 = wrapI(a + j + 1, n), p = carryPoint(k, D[i]);
      const now = p.clone().applyQuaternion(D[i]), next = p.clone().applyQuaternion(D[i1]);
      P.push({ x: P[j].x + now.x - next.x, z: P[j].z + now.z - next.z - plan.speed * plan.dt });
    }
    let mx = 0, mz = 0;
    for (let j = 0; j < len; j++) { const i = wrapI(a + j, n); mx += T[i].x - P[j].x; mz += T[i].z - P[j].z; }
    mx /= len; mz /= len; // keep the stance where the clip has it, on average
    const cz = new Float64Array(n), cx = new Float64Array(n);
    for (let j = 0; j < len; j++) { const i = wrapI(a + j, n); cz[i] = mz + P[j].z - T[i].z; cx[i] = mx + P[j].x - T[i].x; }
    // through the swing the offsets run from their value at lift-off to their value at the next touch-down along a
    // cubic that also continues their rate of change, so the foot's speed has no step at either end of the stance
    const end = wrapI(a + len - 1, n), swing = n - len, Tn = swing + 1;
    for (const c of [cz, cx]) {
      const p0 = c[end], p1 = c[a], m0 = (c[end] - c[wrapI(end - 1, n)]) * Tn, m1 = (c[wrapI(a + 1, n)] - c[a]) * Tn;
      for (let j = 1; j <= swing; j++) {
        const u = j / Tn, u2 = u * u, u3 = u2 * u;
        c[wrapI(end + j, n)] = (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * p1 + (u3 - u2) * m1;
      }
    }
    // touch-down: over the last frames of the swing the foot is brought up to the speed of the ground (it reaches a
    // little further and sweeps back, as a runner's foot does), instead of reversing in the single frame it lands in
    const pre = Math.min(swing - 2, Math.max(2, Math.round(0.055 / plan.dt)));
    for (let q = 1; q <= pre; q++) {
      const i = wrapI(a - q, n), w = smooth01(1 - q / (pre + 1));
      const ext = mz + P[0].z + plan.speed * q * plan.dt;
      cz[i] += (ext - (T[i].z + cz[i])) * w;
    }
    for (let i = 0; i < n; i++) { T[i].z += cz[i]; T[i].x += cx[i]; }
  };
  const shaped = !!(plan && gait);

  // ---- unarmed arm swing: scale each upper arm's swing about its average direction
  const armMean = {};
  const poseRotations = (s) => {
    for (let j = 0; j < JOINTS.length; j++) {
      const nme = JOINTS[j], bone = tBones.get(nme);
      if (s.q.has(nme)) setWorldQuat(bone, s.q.get(nme).clone().multiply(sRest.get(nme).q.clone().invert()).multiply(tRef.get(nme)));
      else bone.quaternion.copy(tRefLocal.get(nme));
      if (nme === 'Hips') bone.position.copy(tHipRest);
      bone.updateMatrixWorld(true);
    }
  };
  /** Bones whose swing about their average pose is scaled, with the scale: upper arms (arm swing), spine (rocking). */
  const swing = [];
  if (plan && plan.arms !== 1) swing.push(['ArmL', plan.arms], ['ArmR', plan.arms]);
  if (plan && plan.torso !== 1) swing.push(['Spine', plan.torso], ['Spine1', plan.torso], ['Chest', plan.torso]);
  for (const [nme] of swing) {
    const sum = new THREE.Quaternion(0, 0, 0, 0); let ref = null;
    for (const s of samples) {
      poseRotations(s);
      const q = tBones.get(nme).quaternion.clone();
      if (!ref) ref = q.clone(); else if (ref.dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      sum.set(sum.x + q.x, sum.y + q.y, sum.z + q.z, sum.w + q.w);
    }
    armMean[nme] = sum.normalize();
  }

  const hips = new Float32Array(frames * 3);
  const quats = new Int16Array(frames * JOINTS.length * 4);
  const track = []; // world positions per sample, for the report and the stance check
  /** 0 while foot `k` is planted at sample i, rising to 1 mid-swing. */
  const swingOf = (i, k) => {
    if (!plan) return 0;
    const [a, len] = plan.stance[k], j = wrapI(i - a, n);
    return j < len ? 0 : Math.sin((Math.PI * (j - len + 1)) / (n - len + 1));
  };
  /** Rotations for sample i, hips on their path; returns the feet's world rotations. */
  const poseBody = (i) => {
    poseRotations(samples[i]);
    for (const [nme, k] of swing) {
      const b = tBones.get(nme);
      b.quaternion.copy(armMean[nme].clone().slerp(b.quaternion, k));
      b.updateMatrixWorld(true);
    }
    if (plan && plan.elbow !== 1) for (const nme of ['ForeArmL', 'ForeArmR']) {
      const b = tBones.get(nme);
      b.quaternion.copy(tRefLocal.get(nme).clone().slerp(b.quaternion, plan.elbow));
      b.updateMatrixWorld(true);
    }
    const footQ = { L: wquat(tBones.get('FootL')), R: wquat(tBones.get('FootR')) };
    if (plan && plan.toe !== 1) for (const k of ['L', 'R']) footQ[k] = footQ[k].clone().slerp(tRest.get(`Foot${k}`).q, (1 - plan.toe) * swingOf(i, k));
    // hips: put the midpoint of the hip joints on its path
    const H = tBones.get('Hips');
    H.position.add(HJ[i].clone().sub(mid(wpos(tBones.get('ThighL')), wpos(tBones.get('ThighR')))));
    H.updateMatrixWorld(true);
    return footQ;
  };
  const build = () => {
    track.length = 0;
    const slack = new Float64Array(n).fill(Infinity); // how far the hips could rise before a planted leg is straight
    // ---- pass 1: where each ankle has to be
    const targets = { L: [], R: [] }, footD = { L: [], R: [] }; // ankle targets; the feet's world rotation from rest
    for (let i = 0; i < n; i++) {
      const s = samples[i], footQ = poseBody(i);
      for (const k of ['L', 'R']) {
        const joint = wpos(tBones.get(`Thigh${k}`));
        const target = joint.clone().add(s.p.get(`Foot${k}`).clone().sub(s.p.get(`Thigh${k}`)).multiplyScalar(S));
        if (def.ground) {
          let c = clearOf(s, k);
          if (plan) c -= (1 - plan.keep) * plan.launch[i];
          if (plan && plan.lift !== 1) c *= 1 - (1 - plan.lift) * swingOf(i, k);
          target.y = Math.max(0, c) * S + ankleOverSole(soleT[k], footQ[k]);
        }
        if (shaped) {
          target.z = wpos(tBones.get('Hips')).z - tHipRest.z + hjRestT.z + plan.rel[k][i] * S * plan.stride;
          target.x = tP(`Thigh${k}`).x + (s.p.get(`Foot${k}`).x - sP(`Thigh${k}`).x) * S;
        }
        targets[k].push(target);
        footD[k].push(footQ[k].clone().multiply(tRest.get(`Foot${k}`).q.clone().invert()));
      }
    }
    if (shaped) for (const k of ['L', 'R']) {
      const [a, len] = plan.stance[k];
      // the source is keyed at 24 fps and played here up to 2.5 times faster, so the corners between its keys become
      // one-frame jolts in a swinging foot: round them off (eased in over the first / last frames of the swing)
      for (const ax of ['x', 'y', 'z']) {
        const sm = smoothLoop(targets[k].map((t) => t[ax]), 1.3);
        for (let i = 0; i < n; i++) {
          const j = wrapI(i - a, n);
          const w = j < len ? 0 : Math.min(1, (j - len + 1) / 3, (n - j) / 3);
          targets[k][i][ax] += (sm[i] - targets[k][i][ax]) * w;
        }
      }
      plantFoot(k, targets[k], footD[k]);
      // The ends of the swing are where a fast foot changes course hardest: it leaves the floor going backwards at the
      // ground speed, comes forward at up to 1.5 times that, and has to be going backwards again when it lands. The
      // source does each turn in two frames; re-timed for the game that was a 9 cm kink in one frame (15 when the legs
      // are hurried into a sprint). So the swing's fore-aft path is re-solved: as close to what it was as possible with
      // as little acceleration as possible (least squares: lambda * deviation^2 + second difference^2), the planted
      // frames on both sides held exactly as they are - which also makes the foot's speed continuous at both ends.
      const o = targets[k].map((t) => t.z), z = o.slice(), lambda = plan.swingStiff;
      const swingI = []; for (let j = len; j < n; j++) swingI.push(wrapI(a + j, n));
      for (let pass = 0; pass < 600; pass++) for (const i of swingI) {
        z[i] = (4 * (z[wrapI(i - 1, n)] + z[wrapI(i + 1, n)]) - (z[wrapI(i - 2, n)] + z[wrapI(i + 2, n)]) + lambda * o[i]) / (6 + lambda);
      }
      for (const i of swingI) targets[k][i].z = z[i];
    }
    // ---- pass 2: legs onto their targets, write the frame
    for (let f = 0; f < frames; f++) {
      const i = def.loop ? f % n : f, footQ = poseBody(i), H = tBones.get('Hips');
      for (const k of ['L', 'R']) {
        const th = tBones.get(`Thigh${k}`), sh = tBones.get(`Shin${k}`), ft = tBones.get(`Foot${k}`);
        const joint = wpos(th), target = targets[k][i];
        if (shaped && f < n) {
          // a planted foot the leg cannot reach: the hips have to come down (never the foot up)
          const inStance = wrapI(i - plan.stance[k][0], n) < plan.stance[k][1];
          const flat = Math.hypot(target.x - joint.x, target.z - joint.z), reach = legT * (gait.vault ? 0.985 : 0.997);
          if (inStance) slack[i] = Math.min(slack[i], target.y + Math.sqrt(Math.max(0, reach * reach - flat * flat)) - joint.y);
        }
        legIK(th, sh, ft, target);
        setWorldQuat(ft, footQ[k]);
      }
      const hp = H.position;
      hips.set([hp.x, hp.y, hp.z], f * 3);
      for (let j = 0; j < JOINTS.length; j++) {
        const q = tBones.get(JOINTS[j]).quaternion;
        const o = (f * JOINTS.length + j) * 4;
        // keep consecutive frames on the same hemisphere so linear interpolation takes the short way
        let sgn = 1;
        if (f > 0) { const p = o - JOINTS.length * 4; if (quats[p] * q.x + quats[p + 1] * q.y + quats[p + 2] * q.z + quats[p + 3] * q.w < 0) sgn = -1; }
        quats[o] = Math.round(q.x * 32767 * sgn); quats[o + 1] = Math.round(q.y * 32767 * sgn); quats[o + 2] = Math.round(q.z * 32767 * sgn); quats[o + 3] = Math.round(q.w * 32767 * sgn);
      }
      const P = (nme) => wpos(tBones.get(nme));
      const knee = (k) => { const a = P(`Thigh${k}`), b = P(`Shin${k}`), c = P(`Foot${k}`); return (Math.acos(Math.min(1, Math.max(-1, a.sub(b).normalize().dot(c.sub(b).normalize())))) * 180) / Math.PI; };
      track.push({ head: P('Head'), hips: P('Hips'), hj: mid(P('ThighL'), P('ThighR')), L: P('FootL'), R: P('FootR'), TL: P('LeftToeBase'), TR: P('RightToeBase'), kneeL: knee('L'), kneeR: knee('R'),
        soleL: P('FootL').y - ankleOverSole(soleT.L, footQ.L), soleR: P('FootR').y - ankleOverSole(soleT.R, footQ.R),
        DL: footQ.L.clone().multiply(tRest.get('FootL').q.clone().invert()), DR: footQ.R.clone().multiply(tRest.get('FootR').q.clone().invert()) });
    }
    return slack;
  };
  let slack = build();
  if (plan && gait && gait.vault) {
    // walking: the hips vault over the planted leg, as high as an almost straight knee allows, at most `bob` above
    // their lowest point (which is where both feet are down and furthest apart)
    const top = HJ.map((h, i) => h.y + slack[i]);
    const lo = Math.min(...top);
    const y = smoothLoop(top.map((v) => Math.min(v, lo + plan.bob)), 1.5);
    HJ.forEach((h, i) => { h.y = Math.min(y[i], top[i]); });
    info.hipDrop = 0;
    slack = build();
    info.unreached = Math.max(0, -Math.min(...slack));
  } else if (plan && gait && Math.min(...slack) < -1e-4) {
    // a planted foot was out of reach somewhere: widen those dips a little, round them off, lower the hips by that
    // much, and bring the total rise and fall back inside its limit (which only ever lowers the hips further)
    let drop = slack.map((v) => Math.max(0, -v));
    for (let pass = 0; pass < 3; pass++) {
      const sm = smoothLoop(drop, 2);
      drop = drop.map((v, i) => Math.max(v, sm[i]));
    }
    info.hipDrop = Math.max(...drop);
    for (let i = 0; i < n; i++) HJ[i].y -= drop[i];
    limitBob();
    slack = build();
    info.unreached = Math.max(0, -Math.min(...slack));
  }
  clip.close();

  // ---- measurements on the result
  const rng = (fn) => Math.max(...track.map(fn)) - Math.min(...track.map(fn));
  const meta = { name: def.name, frames, duration: +period.toFixed(4), loop: def.loop, source: def.file, sourcePeriod: +clip.period.toFixed(4) };
  Object.assign(info, { frames, duration: period, headBob: rng((t) => t.head.y), hipBob: rng((t) => t.hj.y), sway: rng((t) => t.hj.x),
    soleMin: Math.min(...track.map((t) => Math.min(t.soleL, t.soleR))), kneeMax: Math.max(...track.map((t) => Math.max(t.kneeL, t.kneeR))) });
  if (plan) {
    meta.speed = +plan.speed.toFixed(4);
    meta.stride = +(plan.speed * period).toFixed(4);
    meta.sync = 0;
    meta.stance = { L: [+(plan.stance.L[0] / n).toFixed(4), +((plan.stance.L[1] - 1) / n).toFixed(4)], R: [+(plan.stance.R[0] / n).toFixed(4), +((plan.stance.R[0] + plan.stance.R[1] - 1) / n).toFixed(4)] };
    meta.phaseMap = info.phaseMap;
    // slide of a planted foot when the clip is played at its own speed: the foot's path over the ground in stance
    // slide of a planted foot when the clip is played at its own speed: how far the carrying point of the sole
    // travels over the ground during one stance (measured on the finished frames, after IK)
    let slide = 0;
    for (const k of ['L', 'R']) {
      const [a, len] = plan.stance[k];
      let sum = 0;
      for (let j = 0; j < len - 1; j++) {
        const t0 = track[wrapI(a + j, n)], t1 = track[wrapI(a + j + 1, n)], p = carryPoint(k, t0[`D${k}`]);
        const c0 = p.clone().applyQuaternion(t0[`D${k}`]).add(t0[k]), c1 = p.clone().applyQuaternion(t1[`D${k}`]).add(t1[k]);
        sum += Math.hypot(c1.x - c0.x, c1.z - c0.z + plan.speed * plan.dt);
      }
      slide = Math.max(slide, sum);
    }
    // sharpest change of course of an ankle between consecutive 60 fps frames (a pop shows up here)
    let jerk = 0, jerkAt = 0;
    for (const k of ['L', 'R']) for (let i = 0; i < n; i++) {
      const a = track[wrapI(i - 1, n)][k], b = track[i][k], c = track[wrapI(i + 1, n)][k];
      const j = Math.hypot(a.x - 2 * b.x + c.x, a.y - 2 * b.y + c.y, a.z - 2 * b.z + c.z);
      if (j > jerk) { jerk = j; jerkAt = i / n; info.jerkFoot = k; info.jerkAxis = [a.x - 2 * b.x + c.x, a.y - 2 * b.y + c.y, a.z - 2 * b.z + c.z].map((v) => +(v * 100).toFixed(1)); }
    }
    Object.assign(info, { jerk, jerkAt });
    const lift = track.slice(0, n).map((t) => Math.min(t.soleL, t.soleR));
    Object.assign(info, { speed: plan.speed, stride: meta.stride, stanceSlide: slide, launch: Math.max(...lift), flightShare: lift.filter((v) => v > 0.02).length / n, stance: meta.stance });
  }
  return { meta, info, hips, quats };
}

// ---------------------------------------------------------------- build and write both sets
function write(file, clips, note) {
  const header = Buffer.from(JSON.stringify({ version: 2, bones: JOINTS, clips: clips.map((c) => c.meta), source: `Mesh2Motion human animations (CC0), ${note} by scripts/bake-anims.mjs` }));
  const pad = (n) => (4 - (n % 4)) % 4;
  const parts = [Buffer.from('DANM'), Buffer.alloc(4), header, Buffer.alloc(pad(header.length))];
  parts[1].writeUInt32LE(header.length);
  for (const c of clips) {
    const q = Buffer.from(c.quats.buffer);
    parts.push(Buffer.from(c.hips.buffer), q, Buffer.alloc(pad(q.length)));
  }
  fs.writeFileSync(file, Buffer.concat(parts));
  console.log(`wrote ${file}: ${clips.length} clips, ${JOINTS.length} bones, ${(Buffer.concat(parts).length / 1024).toFixed(0)} KB`);
}
const game = [], raw = [];
for (const def of CLIPS) { game.push(await buildClip(def, true)); raw.push(await buildClip(def, false)); }
write(OUT, game, 'retargeted and shaped for the game');
write(OUT_RAW, raw, 'plain retarget');
fs.mkdirSync('artifacts/gait', { recursive: true });
fs.writeFileSync('artifacts/gait/bake-report.json', JSON.stringify({ legScale: S, clips: game.map((c, i) => ({ ...c.info, plain: raw[i].info })) }, null, 1));
if (report) {
  const cm = (v) => (v * 100).toFixed(1).padStart(5);
  console.log('\nplain retarget (source timing):');
  for (const { info: r } of raw) console.log(`${r.name.padEnd(12)} ${String(r.frames).padStart(4)} fr ${r.duration.toFixed(3)} s  head bob ${cm(r.headBob)} cm  hip bob ${cm(r.hipBob)} cm  sway ${cm(r.sway)} cm  sole min ${cm(r.soleMin)} cm  knee max ${r.kneeMax.toFixed(0)} deg${r.speed !== undefined ? `  | source: ${r.srcSpeed.toFixed(2)} m/s, stride ${r.srcStride.toFixed(2)} m, stance ${(r.srcStanceShare * 100).toFixed(0)}%, airborne ${(r.srcFlightShare * 100).toFixed(0)}%, lift ${cm(r.srcLaunch)} cm, hip bob ${cm(r.srcHipBob)} cm` : ''}`);
  console.log('\ngame clips (gaits shaped):');
  for (const { info: r } of game) console.log(`${r.name.padEnd(12)} ${String(r.frames).padStart(4)} fr ${r.duration.toFixed(3)} s  head bob ${cm(r.headBob)} cm  hip bob ${cm(r.hipBob)} cm  sway ${cm(r.sway)} cm  sole min ${cm(r.soleMin)} cm  knee max ${r.kneeMax.toFixed(0)} deg${r.speed !== undefined ? `  | ${r.speed.toFixed(2)} m/s, stride ${r.stride.toFixed(2)} m, rate x${r.rate.toFixed(2)}, lift kept ${(r.keep * 100).toFixed(0)}% -> ${cm(r.launch)} cm, airborne ${(r.flightShare * 100).toFixed(0)}%, stance ${(r.stanceShare * 100).toFixed(0)}%, stride x${r.strideScale.toFixed(2)}, stance slide ${(r.stanceSlide * 1000).toFixed(1)} mm, hips lowered ${cm(r.hipDrop ?? 0)} cm, sharpest ankle turn ${cm(r.jerk)} cm/frame^2 at ${r.jerkAt.toFixed(2)} ${r.jerkFoot} ${JSON.stringify(r.jerkAxis)} stance ${JSON.stringify(r.stance)}${r.unreached > 1e-3 ? `, UNREACHED ${cm(r.unreached)} cm` : ''}` : ''}`);
}
