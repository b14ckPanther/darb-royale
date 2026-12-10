import * as THREE from 'three';

/**
 * Loader for `public/models/shooter-anims.bin`, written by `scripts/bake-anims.mjs`: the CC0 Mesh2Motion animation
 * set retargeted onto this game's character skeleton, with the gaits rebuilt for the speeds the game moves at.
 *
 * Layout: 'DANM', u32 header length, JSON header (padded to 4 bytes), then per clip `frames * 3` float32 hip
 * positions followed by `frames * bones * 4` int16 quaternions (x y z w, scaled by 32767), padded to 4 bytes.
 *
 * Every clip is split into a LOWER half (hips and legs) and an UPPER half (spine, head, arms, fingers) so the legs
 * of one clip can carry the torso of another (jogging legs under a rifle-carrying upper body).
 */
export interface ClipMeta {
  name: string;
  frames: number;
  duration: number;
  loop: boolean;
  /** Metres the body travels per loop if the planted foot does not slide (locomotion clips only). */
  stride?: number;
  /** Natural ground speed, stride / duration. */
  speed?: number;
  /** Normalised time at which the left foot comes down (0 for every gait clip: they are baked to start there). */
  sync?: number;
  /** When each foot is planted, as [from, to] in normalised clip time (`to` may run past 1: the stance wraps). */
  stance?: { L: [number, number]; R: [number, number] };
  /** Source file the clip was made from (tools/anim-src/mesh2motion/<source>.glb) and that loop's own length. */
  source?: string;
  sourcePeriod?: number;
  /** Source-clip phase for 33 evenly spaced clip phases (the gaits are re-timed inside the cycle); used by /lab. */
  phaseMap?: number[];
}

export interface BakedClip {
  meta: ClipMeta;
  lower: THREE.AnimationClip;
  upper: THREE.AnimationClip;
}

export interface AnimSet {
  bones: string[];
  clips: Map<string, BakedClip>;
}

const LOWER = new Set(['Hips', 'ThighL', 'ShinL', 'FootL', 'ThighR', 'ShinR', 'FootR', 'LeftToeBase', 'RightToeBase']);
/** Bones that are never animated by clips (the skeleton root). */
const STATIC = new Set(['Root']);

export function decodeDanm(buf: ArrayBuffer): AnimSet {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== 'DANM') throw new Error('shooter-anims.bin: bad magic');
  const jsonLen = dv.getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, jsonLen))) as { bones: string[]; clips: ClipMeta[] };
  let o = 8 + jsonLen + ((4 - (jsonLen % 4)) % 4);
  const nb = header.bones.length;
  const clips = new Map<string, BakedClip>();
  for (const meta of header.clips) {
    const n = meta.frames;
    const hips = new Float32Array(buf.slice(o, o + n * 12));
    o += n * 12;
    const qBytes = n * nb * 8;
    const q16 = new Int16Array(buf.slice(o, o + qBytes));
    o += qBytes + ((4 - (qBytes % 4)) % 4);
    const times = new Float32Array(n);
    for (let f = 0; f < n; f++) times[f] = (f / (n - 1)) * meta.duration;
    const lower: THREE.KeyframeTrack[] = [new THREE.VectorKeyframeTrack('Hips.position', times, hips)];
    const upper: THREE.KeyframeTrack[] = [];
    for (let b = 0; b < nb; b++) {
      const name = header.bones[b];
      if (STATIC.has(name)) continue;
      const values = new Float32Array(n * 4);
      for (let f = 0; f < n; f++) {
        const s = (f * nb + b) * 4;
        const x = q16[s], y = q16[s + 1], z = q16[s + 2], w = q16[s + 3];
        const inv = 1 / (Math.hypot(x, y, z, w) || 1);
        values[f * 4] = x * inv; values[f * 4 + 1] = y * inv; values[f * 4 + 2] = z * inv; values[f * 4 + 3] = w * inv;
      }
      (LOWER.has(name) ? lower : upper).push(new THREE.QuaternionKeyframeTrack(`${name}.quaternion`, times, values));
    }
    clips.set(meta.name, {
      meta,
      lower: new THREE.AnimationClip(`${meta.name}.lower`, meta.duration, lower),
      upper: new THREE.AnimationClip(`${meta.name}.upper`, meta.duration, upper),
    });
  }
  return { bones: header.bones, clips };
}

export async function loadAnimSet(url = './models/shooter-anims.bin'): Promise<AnimSet> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`character animations missing (${url})`);
  return decodeDanm(await r.arrayBuffer());
}
