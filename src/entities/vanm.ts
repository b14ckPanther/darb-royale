import * as THREE from 'three';

/**
 * Decoder for the character animation container shipped with the user's model ("VANM").
 * Layout (little endian), worked out from the file itself:
 *   'VANM' | u16 version | u16 pad | u32 jsonLength | JSON header
 *   for each clip: frames x 57 int16  -> hip xyz (1/4096 m) then 18 packed quaternions (3 x int16 each)
 *   pad to 4 bytes
 *   for each clip, for each curve name: frames x float32 (root-motion curves; unused here, we animate in place)
 * Quaternion packing is "smallest three": a = (va << 1) | bit0, b = (vb << 1) | bit1, c = vc,
 * each v scaled by (1/sqrt2)/16383; the dropped (largest, positive) component index is bit0 | bit1 << 1.
 */
export interface VanmClip {
  name: string;
  fps: number;
  frames: number;
  duration: number;
  meta: Record<string, any>;
  clip: THREE.AnimationClip;
}

export interface VanmFile {
  bones: string[];
  clips: Map<string, VanmClip>;
}

const Q_SCALE = Math.SQRT1_2 / 16383;
const HIP_UNITS = 1 / 4096;

export function decodeVanm(buffer: ArrayBuffer, hipScale: number): VanmFile {
  const dv = new DataView(buffer);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== 'VANM') throw new Error('Not a VANM animation file');
  const jsonLen = dv.getUint32(8, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 12, jsonLen))) as {
    bones: string[];
    clips: { name: string; fps: number; frames: number; meta: Record<string, any>; curves: string[] }[];
  };
  const nb = header.bones.length;
  const stride = 3 + nb * 3;
  let off = 12 + jsonLen;
  const clips = new Map<string, VanmClip>();
  const K = HIP_UNITS * hipScale;
  for (const c of header.clips) {
    const times = new Float32Array(c.frames);
    for (let f = 0; f < c.frames; f++) times[f] = f / c.fps;
    const hip = new Float32Array(c.frames * 3);
    const quats: Float32Array[] = [];
    for (let b = 0; b < nb; b++) quats.push(new Float32Array(c.frames * 4));
    const q = [0, 0, 0, 0];
    for (let f = 0; f < c.frames; f++) {
      const base = off + f * stride * 2;
      hip[f * 3] = dv.getInt16(base, true) * K;
      hip[f * 3 + 1] = dv.getInt16(base + 2, true) * K;
      hip[f * 3 + 2] = dv.getInt16(base + 4, true) * K;
      for (let b = 0; b < nb; b++) {
        const o = base + 6 + b * 6;
        const a = dv.getInt16(o, true), bb = dv.getInt16(o + 2, true), cc = dv.getInt16(o + 4, true);
        const idx = (a & 1) | ((bb & 1) << 1);
        const v0 = (a >> 1) * Q_SCALE, v1 = (bb >> 1) * Q_SCALE, v2 = cc * Q_SCALE;
        const w = Math.sqrt(Math.max(0, 1 - v0 * v0 - v1 * v1 - v2 * v2));
        let k = 0;
        for (let i = 0; i < 4; i++) q[i] = i === idx ? w : k++ === 0 ? v0 : k === 2 ? v1 : v2;
        const out = quats[b];
        // Keep neighbouring keys in the same hemisphere so interpolation takes the short way.
        if (f > 0) {
          const p = (f - 1) * 4;
          if (out[p] * q[0] + out[p + 1] * q[1] + out[p + 2] * q[2] + out[p + 3] * q[3] < 0) {
            q[0] = -q[0]; q[1] = -q[1]; q[2] = -q[2]; q[3] = -q[3];
          }
        }
        out[f * 4] = q[0]; out[f * 4 + 1] = q[1]; out[f * 4 + 2] = q[2]; out[f * 4 + 3] = q[3];
      }
    }
    off += c.frames * stride * 2;
    const tracks: THREE.KeyframeTrack[] = [new THREE.VectorKeyframeTrack('Hips.position', times as any, hip as any)];
    for (let b = 0; b < nb; b++) {
      tracks.push(new THREE.QuaternionKeyframeTrack(`${header.bones[b]}.quaternion`, times as any, quats[b] as any));
    }
    const duration = (c.frames - 1) / c.fps;
    clips.set(c.name, {
      name: c.name, fps: c.fps, frames: c.frames, duration, meta: c.meta,
      clip: new THREE.AnimationClip(c.name, duration, tracks),
    });
  }
  return { bones: header.bones, clips };
}
