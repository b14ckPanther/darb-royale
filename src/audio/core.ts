// Core of the synthesized audio engine: bus graph, shared buffers, one-shot voice
// builder (Voice), persistent node groups (Rig) and voice management.
import type { Vec3Like } from './types';

export type NoiseKind = 'white' | 'pink' | 'brown';

export const MAX_VOICES = 40;
export const REF_DISTANCE = 4;
export const MAX_DISTANCE = 160;
/** Beyond MAX_DISTANCE positional one-shots fade to nothing over this many metres. */
const CULL_FADE = 60;

/** Internal mix trims applied on top of the user volumes. */
const GROUP_TRIM = { sfx: 0.45, music: 0.3, ambience: 0.26 } as const;
export type Group = keyof typeof GROUP_TRIM;

// ---------------------------------------------------------------- math utils

export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const num = (x: unknown, fallback: number): number =>
  typeof x === 'number' && Number.isFinite(x) ? x : fallback;
export const rnd = (lo: number, hi: number): number => lo + Math.random() * (hi - lo);
export const mtof = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);
export const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const expLerp = (a: number, b: number, t: number): number => a * Math.pow(b / a, t);

/** One-pole smoothed scalar, stepped from the game loop. */
export class Smooth {
  cur: number;
  target: number;
  constructor(v = 0) {
    this.cur = v;
    this.target = v;
  }
  step(dt: number, tc: number): number {
    const k = 1 - Math.exp(-dt / Math.max(tc, 1e-4));
    this.cur += (this.target - this.cur) * k;
    return this.cur;
  }
}

const lastDriven = new WeakMap<AudioParam, number>();
/**
 * Per-frame parameter write. Glides with setTargetAtTime (no zipper noise) and
 * skips the call entirely when the value has not meaningfully changed.
 */
export function drive(param: AudioParam, value: number, now: number, tc = 0.04): void {
  if (!Number.isFinite(value)) return;
  const last = lastDriven.get(param);
  if (last !== undefined && Math.abs(value - last) <= 1e-5 + Math.abs(last) * 2e-3) return;
  lastDriven.set(param, value);
  param.setTargetAtTime(value, now, tc);
}

function link(src: AudioNode, dest: AudioNode | AudioParam): void {
  if (dest instanceof AudioNode) src.connect(dest);
  else src.connect(dest);
}

/** Inverse-distance gain, mirrors the PannerNode 'inverse' model. */
export function distGain(d: number, rolloff: number): number {
  const dd = clamp(d, REF_DISTANCE, MAX_DISTANCE);
  return REF_DISTANCE / (REF_DISTANCE + rolloff * (dd - REF_DISTANCE));
}

/** Air absorption: distant sources get duller. */
export function distCutoff(d: number): number {
  return clamp(20000 * Math.exp(-Math.max(0, d - 6) / 52), 900, 20000);
}

export function setPannerPos(pn: PannerNode, x: number, y: number, z: number, now?: number): void {
  if ((pn as Partial<PannerNode>).positionX !== undefined) {
    if (now === undefined) {
      pn.positionX.value = x;
      pn.positionY.value = y;
      pn.positionZ.value = z;
    } else {
      drive(pn.positionX, x, now, 0.03);
      drive(pn.positionY, y, now, 0.03);
      drive(pn.positionZ, z, now, 0.03);
    }
  } else {
    (pn as unknown as { setPosition(x: number, y: number, z: number): void }).setPosition(x, y, z);
  }
}

// ------------------------------------------------------------ shared buffers

function fillNoise(d: Float32Array, kind: NoiseKind): void {
  const n = d.length;
  if (kind === 'white') {
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  } else if (kind === 'pink') {
    // Paul Kellet's economy pink filter
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      d[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
      b6 = w * 0.115926;
    }
  } else {
    let last = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.02 * w) / 1.02;
      d[i] = last;
    }
  }
}

/** RMS-normalised noise with the tail cross-faded into the head so it loops seamlessly. */
function makeNoise(ctx: BaseAudioContext, kind: NoiseKind, seconds: number, channels: number, rms: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.max(1, Math.floor(seconds * sr));
  const x = Math.min(n, Math.floor(0.25 * sr));
  const buf = ctx.createBuffer(channels, n, sr);
  const tmp = new Float32Array(n + x);
  for (let ch = 0; ch < channels; ch++) {
    fillNoise(tmp, kind);
    let sum = 0;
    for (let i = 0; i < tmp.length; i++) sum += tmp[i] * tmp[i];
    const s = rms / Math.max(1e-6, Math.sqrt(sum / tmp.length));
    const d = buf.getChannelData(ch);
    for (let i = 0; i < n; i++) d[i] = tmp[i] * s;
    for (let i = 0; i < x; i++) {
      const k = i / x;
      d[i] = (tmp[i] * Math.sqrt(k) + tmp[n + i] * Math.sqrt(1 - k)) * s;
    }
  }
  return buf;
}

/** Generated stereo impulse: short pre-delay, a few early taps, darkening exponential tail. */
function makeImpulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.max(1, Math.floor(seconds * sr));
  const pre = Math.floor(0.012 * sr);
  const buf = ctx.createBuffer(2, n, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = pre; i < n; i++) {
      const t = (i - pre) / (n - pre);
      const w = Math.random() * 2 - 1;
      lp += (w - lp) * (0.85 - 0.72 * t);
      d[i] = lp * Math.pow(1 - t, 2) * Math.exp(-3.4 * t);
    }
    for (let k = 0; k < 7; k++) {
      const idx = pre + Math.floor(rnd(0.003, 0.07) * sr);
      if (idx < n) d[idx] += rnd(0.25, 0.6) * (Math.random() < 0.5 ? -1 : 1);
    }
  }
  return buf;
}

function tanhCurve(k: number, n = 1024) {
  const c = new Float32Array(n);
  const norm = Math.tanh(k);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(k * x) / norm;
  }
  return c;
}

/** Transparent below 0.6, then a tanh knee that tops out just under full scale. */
function softClipCurve(n = 4096) {
  const c = new Float32Array(n);
  const knee = 0.6;
  const room = 0.38;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + room * Math.tanh((a - knee) / room);
    c[i] = x < 0 ? -y : y;
  }
  return c;
}

// --------------------------------------------------------------------- Voice

/**
 * A one-shot voice under construction. All `at` arguments are seconds relative
 * to the voice start; every node/source created through the helpers is tracked
 * and torn down when the voice ends.
 */
export class Voice {
  readonly core: Core;
  readonly ctx: AudioContext;
  readonly out: GainNode;
  /** Absolute AudioContext start time. */
  readonly t: number;
  /** Pitch multiplier applied by tone/burst/fm/bell/swell (recipes may add jitter). */
  p: number;
  /** Reverb send amount, set by the recipe. */
  reverb = 0;
  /** Panner rolloff factor for positional playback (lower = carries further). */
  rolloff = 1;
  /** Voice-stealing weight. */
  priority = 1;
  /** Absolute time at which the last source stops. */
  end: number;
  score = 1;
  private readonly nodes: AudioNode[] = [];
  private readonly srcs: AudioScheduledSourceNode[] = [];
  private killed = false;

  constructor(core: Core, t: number, pitch: number) {
    this.core = core;
    this.ctx = core.ctx;
    this.t = t;
    this.p = pitch;
    this.end = t;
    this.out = this.add(this.ctx.createGain());
  }

  add<T extends AudioNode>(n: T): T {
    this.nodes.push(n);
    return n;
  }

  hz(f: number): number {
    return clamp(f, 5, this.core.nyquist);
  }

  // --- nodes

  gain(value: number, dest?: AudioNode | AudioParam): GainNode {
    const g = this.add(this.ctx.createGain());
    g.gain.value = value;
    link(g, dest ?? this.out);
    return g;
  }

  filter(type: BiquadFilterType, freq: number, q = 0.7, dest?: AudioNode): BiquadFilterNode {
    const f = this.add(this.ctx.createBiquadFilter());
    f.type = type;
    f.frequency.value = this.hz(freq);
    f.Q.value = q;
    f.connect(dest ?? this.out);
    return f;
  }

  shaper(dest?: AudioNode): WaveShaperNode {
    const s = this.add(this.ctx.createWaveShaper());
    s.curve = this.core.driveCurve;
    s.connect(dest ?? this.out);
    return s;
  }

  pan(value: number, dest?: AudioNode): AudioNode {
    if (!this.core.hasStereoPan) return this.gain(1, dest);
    const p = this.add(this.ctx.createStereoPanner());
    p.pan.value = clamp(value, -1, 1);
    p.connect(dest ?? this.out);
    return p;
  }

  osc(type: OscillatorType, freq: number, at: number, dur: number, dest?: AudioNode | AudioParam): OscillatorNode {
    const o = this.add(this.ctx.createOscillator());
    o.type = type;
    o.frequency.value = this.hz(freq);
    link(o, dest ?? this.out);
    const t = this.t + Math.max(0, at);
    const stop = t + Math.max(dur, 0.005);
    o.start(t);
    o.stop(stop);
    this.srcs.push(o);
    if (stop > this.end) this.end = stop;
    return o;
  }

  noise(kind: NoiseKind, at: number, dur: number, dest?: AudioNode, rate = 1): AudioBufferSourceNode {
    const s = this.add(this.ctx.createBufferSource());
    const buf = this.core.noise[kind];
    s.buffer = buf;
    s.loop = true;
    s.playbackRate.value = rate;
    s.connect(dest ?? this.out);
    const t = this.t + Math.max(0, at);
    const stop = t + Math.max(dur, 0.005);
    s.start(t, Math.random() * Math.max(0, buf.duration - 0.05));
    s.stop(stop);
    this.srcs.push(s);
    if (stop > this.end) this.end = stop;
    return s;
  }

  // --- envelopes (param automation)

  /** Linear attack to `peak`, exponential decay (to peak*floor) over `d`, then a short ramp to silence. */
  env(param: AudioParam, at: number, peak: number, a: number, d: number, floor = 0.001): void {
    const t = this.t + Math.max(0, at);
    const pk = Math.max(peak, 1e-4);
    const att = Math.max(a, 0.0003);
    const dec = Math.max(d, 0.004);
    param.setValueAtTime(0, t);
    param.linearRampToValueAtTime(pk, t + att);
    param.exponentialRampToValueAtTime(pk * floor, t + att + dec);
    param.linearRampToValueAtTime(0, t + att + dec + 0.008);
  }

  /** Attack / hold / release with a release shaped to feel exponential. Ends at exactly 0. */
  ahr(param: AudioParam, at: number, peak: number, a: number, h: number, r: number): void {
    const t = this.t + Math.max(0, at);
    const att = Math.max(a, 0.001);
    const hold = Math.max(h, 0);
    const rel = Math.max(r, 0.004);
    const t1 = t + att + hold;
    param.setValueAtTime(0, t);
    param.linearRampToValueAtTime(peak, t + att);
    param.setValueAtTime(peak, t1);
    param.linearRampToValueAtTime(peak * 0.35, t1 + rel * 0.4);
    param.linearRampToValueAtTime(peak * 0.1, t1 + rel * 0.75);
    param.linearRampToValueAtTime(0, t1 + rel);
  }

  /** Convex rise to `peak` over `dur`, then a fast release. */
  rise(param: AudioParam, at: number, peak: number, dur: number, rel: number): void {
    const t = this.t + Math.max(0, at);
    param.setValueAtTime(0, t);
    param.linearRampToValueAtTime(peak * 0.22, t + dur * 0.55);
    param.linearRampToValueAtTime(peak, t + dur);
    param.linearRampToValueAtTime(0, t + dur + Math.max(rel, 0.004));
  }

  /** Exponential sweep (both values must be > 0). */
  sweep(param: AudioParam, at: number, v0: number, v1: number, dur: number): void {
    const t = this.t + Math.max(0, at);
    param.setValueAtTime(Math.max(v0, 1e-3), t);
    param.exponentialRampToValueAtTime(Math.max(v1, 1e-3), t + Math.max(dur, 0.002));
  }

  /** A train of short random spikes with decaying level, for crackle / debris / sizzle. */
  spikes(param: AudioParam, at: number, dur: number, count: number, peak: number, len = 0.014, shape = 1.4): void {
    const n = Math.max(1, Math.min(Math.round(count), Math.floor(dur / 0.016)));
    const slot = dur / n;
    const t0 = this.t + Math.max(0, at);
    param.setValueAtTime(0, t0);
    for (let i = 0; i < n; i++) {
      const ts = t0 + slot * (i + 0.05 + Math.random() * 0.45);
      const l = Math.max(0.003, Math.min(len * rnd(0.6, 1.5), slot * 0.45 - 0.004));
      const a = Math.max(1e-4, peak * Math.pow(1 - i / n, shape) * rnd(0.45, 1));
      param.setValueAtTime(0, ts);
      param.linearRampToValueAtTime(a, ts + 0.001);
      param.exponentialRampToValueAtTime(a * 0.02, ts + 0.001 + l);
      param.linearRampToValueAtTime(0, ts + 0.003 + l);
    }
  }

  // --- composite building blocks

  /** Oscillator with an optional exponential pitch sweep and a percussive envelope. */
  tone(
    type: OscillatorType, f0: number, f1: number, at: number, dur: number, peak: number,
    a = 0.002, dest?: AudioNode, sweepDur?: number,
  ): GainNode {
    const g = this.gain(0, dest);
    const d = Math.max(dur, 0.012);
    const att = Math.min(Math.max(a, 0.0005), d * 0.8);
    const o = this.osc(type, f0 * this.p, at, d + 0.03, g);
    if (f1 !== f0) this.sweep(o.frequency, at, this.hz(f0 * this.p), this.hz(f1 * this.p), sweepDur ?? d);
    this.env(g.gain, at, peak, att, d - att);
    return g;
  }

  /** Sustained oscillator with attack/hold/release (total length `dur`). */
  swell(
    type: OscillatorType, f0: number, f1: number, at: number, dur: number, peak: number,
    a: number, r: number, dest?: AudioNode,
  ): GainNode {
    const g = this.gain(0, dest);
    const o = this.osc(type, f0 * this.p, at, dur + 0.03, g);
    if (f1 !== f0) this.sweep(o.frequency, at, this.hz(f0 * this.p), this.hz(f1 * this.p), dur);
    this.ahr(g.gain, at, peak, a, dur - a - r, r);
    return g;
  }

  /** Filtered noise burst with an optional filter sweep and a percussive envelope. */
  burst(
    kind: NoiseKind, at: number, dur: number, peak: number, ftype: BiquadFilterType,
    f0: number, f1: number, q = 0.7, a = 0.001, dest?: AudioNode,
  ): GainNode {
    const g = this.gain(0, dest);
    const d = Math.max(dur, 0.006);
    const att = Math.min(Math.max(a, 0.0003), d * 0.8);
    const fl = this.filter(ftype, f0 * this.p, q, g);
    if (f1 !== f0) this.sweep(fl.frequency, at, this.hz(f0 * this.p), this.hz(f1 * this.p), d);
    this.noise(kind, at, d + 0.03, fl);
    this.env(g.gain, at, peak, att, d - att);
    return g;
  }

  /** Two-operator FM zap: carrier f0→f1, modulator at carrier*ratio, index decaying to 0. */
  fm(f0: number, f1: number, ratio: number, index: number, at: number, dur: number, peak: number, a = 0.002, dest?: AudioNode): GainNode {
    const g = this.gain(0, dest);
    const d = Math.max(dur, 0.012);
    const c0 = this.hz(f0 * this.p);
    const c1 = this.hz(f1 * this.p);
    const car = this.osc('sine', c0, at, d + 0.03, g);
    const mg = this.gain(0, car.frequency);
    const mod = this.osc('sine', c0 * ratio, at, d + 0.03, mg);
    if (c1 !== c0) {
      this.sweep(car.frequency, at, c0, c1, d);
      this.sweep(mod.frequency, at, this.hz(c0 * ratio), this.hz(c1 * ratio), d);
    }
    this.env(mg.gain, at, index * c0 * ratio, 0.001, d, 0.02);
    this.env(g.gain, at, peak, Math.min(a, d * 0.8), d - Math.min(a, d * 0.8));
    return g;
  }

  /** Small bell: fundamental plus quicker-decaying upper partials. */
  bell(freq: number, at: number, dur: number, peak: number, dest?: AudioNode): void {
    this.tone('sine', freq, freq, at, dur, peak, 0.002, dest);
    this.tone('sine', freq * 2, freq * 2, at, dur * 0.6, peak * 0.34, 0.002, dest);
    this.tone('sine', freq * 3.01, freq * 3.01, at, dur * 0.36, peak * 0.18, 0.002, dest);
    if (freq * this.p * 4.2 < 12000) this.tone('triangle', freq * 4.2, freq * 4.2, at, dur * 0.18, peak * 0.1, 0.001, dest);
  }

  // --- lifecycle

  /** Importance of keeping this voice alive right now (used for voice stealing). */
  value(now: number): number {
    const life = Math.max(0.05, this.end - this.t);
    return this.score * (0.25 + 0.75 * clamp01((this.end - now) / life));
  }

  /** Fast click-free fade-out; the voice is swept shortly after. */
  kill(now: number): void {
    if (this.killed) return;
    this.killed = true;
    try {
      this.out.gain.setTargetAtTime(0, now, 0.006);
    } catch { /* ignore */ }
    for (const s of this.srcs) {
      try {
        s.stop(now + 0.045);
      } catch { /* already stopped */ }
    }
    this.end = Math.min(this.end, now + 0.05);
  }

  dispose(): void {
    for (const s of this.srcs) {
      try {
        s.stop();
      } catch { /* already stopped */ }
    }
    for (const n of this.nodes) {
      try {
        n.disconnect();
      } catch { /* ignore */ }
    }
    this.srcs.length = 0;
    this.nodes.length = 0;
  }
}

// ----------------------------------------------------------------------- Rig

/** A group of long-lived nodes (loops, drones, synth voices) that is torn down together. */
export class Rig {
  readonly core: Core;
  readonly ctx: AudioContext;
  private readonly nodes: AudioNode[] = [];
  private readonly srcs: AudioScheduledSourceNode[] = [];

  constructor(core: Core) {
    this.core = core;
    this.ctx = core.ctx;
  }

  track<T extends AudioNode>(n: T): T {
    this.nodes.push(n);
    return n;
  }

  gain(value: number, dest?: AudioNode | AudioParam): GainNode {
    const g = this.track(this.ctx.createGain());
    g.gain.value = value;
    if (dest) link(g, dest);
    return g;
  }

  filter(type: BiquadFilterType, freq: number, q: number, dest?: AudioNode): BiquadFilterNode {
    const f = this.track(this.ctx.createBiquadFilter());
    f.type = type;
    f.frequency.value = clamp(freq, 1, this.core.nyquist);
    f.Q.value = q;
    if (dest) f.connect(dest);
    return f;
  }

  shaper(dest?: AudioNode): WaveShaperNode {
    const s = this.track(this.ctx.createWaveShaper());
    s.curve = this.core.driveCurve;
    if (dest) s.connect(dest);
    return s;
  }

  pan(value: number, dest: AudioNode): AudioNode {
    if (!this.core.hasStereoPan) return this.gain(1, dest);
    const p = this.track(this.ctx.createStereoPanner());
    p.pan.value = clamp(value, -1, 1);
    p.connect(dest);
    return p;
  }

  panner(rolloff: number, dest: AudioNode): PannerNode {
    const p = this.track(this.core.makePanner(rolloff));
    p.connect(dest);
    return p;
  }

  /** Free-running oscillator, started immediately. */
  osc(type: OscillatorType, freq: number, dest?: AudioNode | AudioParam, detune = 0): OscillatorNode {
    const o = this.track(this.ctx.createOscillator());
    o.type = type;
    o.frequency.value = freq;
    o.detune.value = detune;
    if (dest) link(o, dest);
    o.start();
    this.srcs.push(o);
    return o;
  }

  /** Looping buffer source started at a random offset. */
  loop(buffer: AudioBuffer, dest: AudioNode, rate = 1): AudioBufferSourceNode {
    const s = this.track(this.ctx.createBufferSource());
    s.buffer = buffer;
    s.loop = true;
    s.playbackRate.value = rate;
    s.connect(dest);
    s.start(0, Math.random() * Math.max(0, buffer.duration - 0.05));
    this.srcs.push(s);
    return s;
  }

  /** Route `src` into `param` scaled by `depth` (LFO / turbulence modulation). */
  mod(src: AudioNode, depth: number, param: AudioParam): GainNode {
    const g = this.gain(depth, param);
    src.connect(g);
    return g;
  }

  dispose(): void {
    for (const s of this.srcs) {
      try {
        s.stop();
      } catch { /* ignore */ }
    }
    for (const n of this.nodes) {
      try {
        n.disconnect();
      } catch { /* ignore */ }
    }
    this.srcs.length = 0;
    this.nodes.length = 0;
  }
}

// ---------------------------------------------------------------------- Core

export interface SpawnOptions {
  /** Dry destination (a group bus or a layer gain). */
  dest: AudioNode;
  /** Reverb send input; used when the recipe sets `voice.reverb`. */
  verb?: AudioNode;
  volume?: number;
  pitch?: number;
  /** World position → 3D path (distance lowpass + panner). */
  position?: Vec3Like;
  /** Stereo pan for non-positional voices. */
  pan?: number;
  /** Absolute start time (defaults to now). */
  at?: number;
  /** Counts against the one-shot voice cap. */
  capped?: boolean;
}

export interface Volumes {
  master: number;
  sfx: number;
  music: number;
  ambience: number;
}

export class Core {
  readonly ctx: AudioContext;
  readonly nyquist: number;
  /** Group buses (user volume × trim). */
  readonly sfx: GainNode;
  readonly music: GainNode;
  readonly ambience: GainNode;
  /** Reverb send inputs, one per group so wet level follows the group volume. */
  readonly sfxVerb: GainNode;
  readonly musicVerb: GainNode;
  readonly ambVerb: GainNode;
  /** Mono noise for one-shots. */
  readonly noise: Record<NoiseKind, AudioBuffer>;
  /** Decorrelated stereo noise for the continuous beds. */
  readonly pinkStereo: AudioBuffer;
  readonly brownStereo: AudioBuffer;
  readonly driveCurve: ReturnType<typeof tanhCurve>;
  readonly hasStereoPan: boolean;
  readonly listener = { x: 0, y: 0, z: 0 };

  private readonly master: GainNode;
  private readonly voices: Voice[] = [];
  private readonly aux: Voice[] = [];
  private modernListener: boolean;
  /**
   * The master compressors start fully closed and take ~100 ms of context time to
   * open, so nothing is allowed to start before this (only matters for a sound
   * fired in the same gesture that created the context).
   */
  private readonly warmUntil: number;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.warmUntil = ctx.currentTime + 0.12;
    this.nyquist = Math.min(20000, ctx.sampleRate * 0.47);
    this.hasStereoPan = typeof (ctx as Partial<AudioContext>).createStereoPanner === 'function';
    this.modernListener = (ctx.listener as Partial<AudioListener>).positionX !== undefined;

    this.noise = {
      white: makeNoise(ctx, 'white', 2, 1, 0.5),
      pink: makeNoise(ctx, 'pink', 2.5, 1, 0.28),
      brown: makeNoise(ctx, 'brown', 3, 1, 0.3),
    };
    this.pinkStereo = makeNoise(ctx, 'pink', 5, 2, 0.28);
    this.brownStereo = makeNoise(ctx, 'brown', 5, 2, 0.3);
    this.driveCurve = tanhCurve(2.2);

    // groups → mix → glue compressor → limiter → soft clip → master → out
    const mix = ctx.createGain();
    const glue = ctx.createDynamicsCompressor();
    glue.threshold.value = -14;
    glue.knee.value = 10;
    glue.ratio.value = 2;
    glue.attack.value = 0.012;
    glue.release.value = 0.22;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 2;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.12;
    const clip = ctx.createWaveShaper();
    clip.curve = softClipCurve();
    clip.oversample = '2x';
    this.master = ctx.createGain();
    mix.connect(glue);
    glue.connect(limiter);
    limiter.connect(clip);
    clip.connect(this.master);
    this.master.connect(ctx.destination);

    this.sfx = ctx.createGain();
    this.music = ctx.createGain();
    this.ambience = ctx.createGain();
    this.sfx.connect(mix);
    this.music.connect(mix);
    this.ambience.connect(mix);

    // shared convolution reverb
    const conv = ctx.createConvolver();
    conv.buffer = makeImpulse(ctx, 1.9);
    const ret = ctx.createGain();
    ret.gain.value = 0.8;
    conv.connect(ret);
    ret.connect(mix);
    this.sfxVerb = ctx.createGain();
    this.musicVerb = ctx.createGain();
    this.ambVerb = ctx.createGain();
    this.sfxVerb.connect(conv);
    this.musicVerb.connect(conv);
    this.ambVerb.connect(conv);
  }

  applyVolumes(v: Volumes, muted: boolean, immediate = false): void {
    const now = this.ctx.currentTime;
    const set = (p: AudioParam, value: number): void => {
      if (immediate) p.value = value;
      else p.setTargetAtTime(value, now, 0.03);
    };
    set(this.master.gain, muted ? 0 : v.master);
    set(this.sfx.gain, v.sfx * GROUP_TRIM.sfx);
    set(this.sfxVerb.gain, v.sfx * GROUP_TRIM.sfx);
    set(this.music.gain, v.music * GROUP_TRIM.music);
    set(this.musicVerb.gain, v.music * GROUP_TRIM.music);
    set(this.ambience.gain, v.ambience * GROUP_TRIM.ambience);
    set(this.ambVerb.gain, v.ambience * GROUP_TRIM.ambience);
  }

  setListener(p: Vec3Like, f: Vec3Like, u: Vec3Like): void {
    const px = num(p.x, this.listener.x);
    const py = num(p.y, this.listener.y);
    const pz = num(p.z, this.listener.z);
    this.listener.x = px;
    this.listener.y = py;
    this.listener.z = pz;
    const fl = f.x * f.x + f.y * f.y + f.z * f.z;
    const ul = u.x * u.x + u.y * u.y + u.z * u.z;
    const orient = Number.isFinite(fl) && fl > 1e-8 && Number.isFinite(ul) && ul > 1e-8;
    const l = this.ctx.listener;
    if (this.modernListener) {
      try {
        const now = this.ctx.currentTime;
        drive(l.positionX, px, now, 0.02);
        drive(l.positionY, py, now, 0.02);
        drive(l.positionZ, pz, now, 0.02);
        if (orient) {
          drive(l.forwardX, f.x, now, 0.02);
          drive(l.forwardY, f.y, now, 0.02);
          drive(l.forwardZ, f.z, now, 0.02);
          drive(l.upX, u.x, now, 0.02);
          drive(l.upY, u.y, now, 0.02);
          drive(l.upZ, u.z, now, 0.02);
        }
        return;
      } catch {
        this.modernListener = false;
      }
    }
    const legacy = l as unknown as {
      setPosition?: (x: number, y: number, z: number) => void;
      setOrientation?: (fx: number, fy: number, fz: number, ux: number, uy: number, uz: number) => void;
    };
    legacy.setPosition?.(px, py, pz);
    if (orient) legacy.setOrientation?.(f.x, f.y, f.z, u.x, u.y, u.z);
  }

  makePanner(rolloff: number): PannerNode {
    const pn = this.ctx.createPanner();
    pn.panningModel = 'equalpower';
    pn.distanceModel = 'inverse';
    pn.refDistance = REF_DISTANCE;
    pn.maxDistance = MAX_DISTANCE;
    pn.rolloffFactor = rolloff;
    return pn;
  }

  distanceTo(p: Vec3Like): number {
    return Math.hypot(p.x - this.listener.x, p.y - this.listener.y, p.z - this.listener.z);
  }

  /** Build, route and register a one-shot voice. Returns null when culled or dropped. */
  spawn(build: (v: Voice) => void, o: SpawnOptions): Voice | null {
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const volume = clamp(num(o.volume, 1), 0, 4);
    if (volume <= 0.0004) return null;

    let pos: Vec3Like | null = null;
    let dist = 0;
    let far = 1;
    const p = o.position;
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)) {
      pos = p;
      dist = this.distanceTo(p);
      if (dist >= MAX_DISTANCE + CULL_FADE) return null;
      far = clamp01(1 - (dist - MAX_DISTANCE) / CULL_FADE);
    }

    if (o.capped && this.voices.length >= MAX_VOICES) {
      const estimate = volume * far * (pos ? distGain(dist, 1) : 1.5);
      let worst = -1;
      let worstVal = Infinity;
      for (let i = 0; i < this.voices.length; i++) {
        const val = this.voices[i].value(now);
        if (val < worstVal) {
          worstVal = val;
          worst = i;
        }
      }
      if (worst < 0 || estimate < worstVal * 0.5) return null;
      const victim = this.voices[worst];
      this.voices[worst] = this.voices[this.voices.length - 1];
      this.voices.pop();
      victim.kill(now);
      this.aux.push(victim);
    }

    const t = Math.max(num(o.at, 0), now, this.warmUntil);
    const v = new Voice(this, t, clamp(num(o.pitch, 1), 0.25, 4));
    try {
      build(v);
      if (v.end <= t) {
        v.dispose();
        return null;
      }
      v.out.gain.value = volume * far;
      let atten = 1;
      let tap: AudioNode = v.out;
      if (pos) {
        const lp = v.add(ctx.createBiquadFilter());
        lp.type = 'lowpass';
        lp.frequency.value = Math.min(distCutoff(dist), this.nyquist);
        lp.Q.value = 0;
        const pn = v.add(this.makePanner(v.rolloff));
        setPannerPos(pn, pos.x, pos.y, pos.z);
        v.out.connect(lp);
        lp.connect(pn);
        pn.connect(o.dest);
        tap = lp;
        atten = distGain(dist, v.rolloff);
      } else if (o.pan !== undefined && this.hasStereoPan) {
        const sp = v.add(ctx.createStereoPanner());
        sp.pan.value = clamp(num(o.pan, 0), -1, 1);
        v.out.connect(sp);
        sp.connect(o.dest);
      } else {
        v.out.connect(o.dest);
      }
      if (o.verb && v.reverb > 0) {
        // The send is taken before the panner and attenuated less than the dry
        // path, so distant sources sit further back in the space.
        const send = v.add(ctx.createGain());
        send.gain.value = v.reverb * (pos ? Math.pow(atten, 0.6) : 1);
        tap.connect(send);
        send.connect(o.verb);
      }
      v.score = volume * far * atten * (pos ? 1 : 1.5) * v.priority;
    } catch {
      v.dispose();
      return null;
    }
    (o.capped ? this.voices : this.aux).push(v);
    return v;
  }

  /** Free every voice that has finished playing. */
  sweep(now: number): void {
    this.sweepList(this.voices, now);
    this.sweepList(this.aux, now);
  }

  private sweepList(list: Voice[], now: number): void {
    for (let i = list.length - 1; i >= 0; i--) {
      const v = list[i];
      if (v.end + 0.1 < now) {
        v.dispose();
        list[i] = list[list.length - 1];
        list.pop();
      }
    }
  }

  /** Fade out and release all capped one-shot voices. */
  killVoices(): void {
    const now = this.ctx.currentTime;
    for (const v of this.voices) {
      v.kill(now);
      this.aux.push(v);
    }
    this.voices.length = 0;
  }

  get voiceCount(): number {
    return this.voices.length;
  }
}
