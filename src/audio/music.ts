// Generative music: a 100 BPM step sequencer in D minor with a phrygian bII,
// scheduled on AudioContext time with a short lookahead from update().
// Layers are gated by intensity and cross-faded through per-layer gains.
import { Core, Rig, Smooth, Voice, drive, mtof, rnd, smoothstep } from './core';
import type { MusicState } from './types';

const BPM = 100;
const STEP = 60 / BPM / 4; // one 16th note
const BAR = STEP * 16;
const LOOKAHEAD = 0.22;

interface Chord {
  /** Bass root (MIDI). */
  root: number;
  /** Three pad voices (MIDI), voiced for smooth voice leading. */
  pad: readonly [number, number, number];
  /** Five melody / arpeggio tones (MIDI), low to high. */
  tones: readonly number[];
}

const Dm: Chord = { root: 38, pad: [50, 53, 57], tones: [62, 65, 69, 72, 74] };
const Eb: Chord = { root: 39, pad: [51, 55, 58], tones: [63, 67, 70, 74, 75] };
const Bb: Chord = { root: 34, pad: [50, 53, 58], tones: [62, 65, 70, 74, 77] };
const Gm: Chord = { root: 31, pad: [50, 55, 58], tones: [62, 67, 70, 74, 79] };
const Cm: Chord = { root: 36, pad: [51, 55, 60], tones: [63, 67, 72, 75, 79] };
const C: Chord = { root: 36, pad: [48, 52, 55], tones: [64, 67, 72, 76, 79] };
const D: Chord = { root: 38, pad: [50, 54, 57], tones: [62, 66, 69, 74, 78] };
const DmLow: Chord = { root: 38, pad: [45, 50, 53], tones: [57, 62, 65, 69, 74] };

const MATCH_PROG: readonly Chord[] = [Dm, Dm, Eb, Dm, Bb, Gm, Eb, Cm];
const MENU_PROG: readonly Chord[] = [Dm, Dm, Bb, Bb, Gm, Gm, Eb, Eb];

/** [step within a 2-bar window (0..31), index into chord.tones] */
type Motif = ReadonlyArray<readonly [number, number]>;
const MOTIFS: readonly Motif[] = [
  [[0, 2], [6, 1], [12, 3], [20, 2], [28, 0]],
  [[4, 4], [10, 2], [16, 3], [26, 1]],
  [[0, 0], [3, 2], [6, 4], [16, 3], [22, 2]],
  [[8, 2], [14, 3], [24, 4], [30, 2]],
];
const MENU_MOTIFS: readonly Motif[] = [
  [[0, 2], [8, 4], [14, 3], [24, 1]],
  [[4, 1], [12, 2], [20, 4], [26, 3]],
  [[0, 0], [6, 2], [12, 4], [22, 3], [28, 2]],
  [[8, 3], [16, 2], [28, 4]],
];
const ARP8 = [0, 2, 1, 3, 2, 4, 3, 1];
const ARP16 = [0, 2, 4, 2, 1, 3, 4, 3, 0, 2, 4, 2, 3, 4, 3, 1];
const BASS16 = [0, 0, 12, 0, 0, 12, 0, 0, 0, 0, 12, 0, 0, 12, 0, 12];

type LayerName = 'pad' | 'pluck' | 'bass' | 'kick' | 'perc' | 'arp' | 'fx';
const LAYERS: readonly LayerName[] = ['pad', 'pluck', 'bass', 'kick', 'perc', 'arp', 'fx'];
const LAYER_TRIM: Record<LayerName, number> = { pad: 0.5, pluck: 0.9, bass: 0.3, kick: 0.65, perc: 0.75, arp: 0.5, fx: 0.6 };
const STATE_LEVEL: Record<MusicState, number> = { off: 0, menu: 1, match: 1, victory: 1, defeat: 0.9 };

const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length) % list.length];
const wrap = (list: readonly number[], i: number): number => list[((i % list.length) + list.length) % list.length];

interface Nodes {
  rig: Rig;
  out: GainNode;
  rev: GainNode;
  duck: GainNode;
  layer: Record<LayerName, GainNode>;
  padOscs: OscillatorNode[];
  padSub: OscillatorNode;
  padLP: BiquadFilterNode;
  padSwell: GainNode;
  bassOscs: OscillatorNode[];
  bassLP: BiquadFilterNode;
  bassVca: GainNode;
  arpOscs: OscillatorNode[];
  arpLP: BiquadFilterNode;
  arpVca: GainNode;
}

interface Phrase {
  g: GainNode;
  send: GainNode;
  until: number;
}

export class Music {
  private readonly core: Core;
  private mode: MusicState = 'off';
  private readonly intensity = new Smooth();
  private readonly stateLv = new Smooth();
  private readonly lv: Record<LayerName, Smooth> = {
    pad: new Smooth(), pluck: new Smooth(), bass: new Smooth(), kick: new Smooth(),
    perc: new Smooth(), arp: new Smooth(), fx: new Smooth(),
  };
  private n: Nodes | null = null;
  private step = 0;
  private bar = 0;
  private nextTime = 0;
  /** Intensity snapshot taken at each bar line, so patterns change on musical boundaries. */
  private barI = 0;
  private motif: Motif = MOTIFS[0];
  private riserPending = false;
  private phraseEnd = 0;
  private phrase: Phrase | null = null;
  private readonly oldPhrases: Phrase[] = [];
  private offT = 0;

  constructor(core: Core) {
    this.core = core;
  }

  update(dt: number, now: number, state: MusicState, intensity: number): void {
    if (state !== this.mode) this.enter(state, now);
    this.intensity.target = intensity;
    const n = this.n;
    if (!n) return;

    const I = this.intensity.step(dt, 1.2);
    this.setTargets(I);
    for (const name of LAYERS) {
      const s = this.lv[name];
      s.step(dt, 0.55);
      drive(n.layer[name].gain, s.cur * LAYER_TRIM[name], now, 0.1);
    }
    // the whole arrangement also lifts a little as the match intensifies
    this.stateLv.target = STATE_LEVEL[this.mode] * (this.mode === 'match' ? 0.9 + 0.3 * I : 1);
    const st = this.stateLv.step(dt, this.mode === 'off' ? 0.45 : 0.3);
    drive(n.out.gain, st, now, 0.08);
    drive(n.rev.gain, st, now, 0.08);
    const cutoff =
      this.mode === 'match' ? 480 + 1300 * I : this.mode === 'victory' ? 1300 : this.mode === 'defeat' ? 380 : 700;
    drive(n.padLP.frequency, cutoff, now, 0.4);

    for (let i = this.oldPhrases.length - 1; i >= 0; i--) {
      if (now > this.oldPhrases[i].until) {
        this.dropPhrase(this.oldPhrases[i]);
        this.oldPhrases.splice(i, 1);
      }
    }

    if (this.mode === 'off') {
      if (st < 0.003) {
        this.offT += dt;
        if (this.offT > 0.4) this.teardown();
      }
      return;
    }
    this.offT = 0;

    // lookahead scheduler (resyncs after a stall, e.g. a hidden tab)
    if (this.nextTime < now - 0.05) this.nextTime = now + 0.03;
    while (this.nextTime < now + LOOKAHEAD) {
      this.schedule(n, this.step, this.bar, this.nextTime);
      this.nextTime += STEP;
      if (++this.step >= 16) {
        this.step = 0;
        this.bar++;
      }
    }
  }

  // ------------------------------------------------------------- transport

  private enter(mode: MusicState, now: number): void {
    this.mode = mode;
    if (mode === 'off') return;
    const n = this.n ?? (this.n = this.build());
    this.flush(n, now);
    this.step = 0;
    this.bar = 0;
    this.nextTime = now + 0.06;
    this.riserPending = false;
    this.phraseEnd = 0;
    this.motif = mode === 'match' ? pick(MOTIFS) : pick(MENU_MOTIFS);
    if (this.phrase) {
      const old = this.phrase;
      this.phrase = null;
      old.g.gain.setTargetAtTime(0, now, 0.08);
      old.until = Math.min(old.until, now + 1);
      this.oldPhrases.push(old);
    }
    if (mode === 'victory') this.victoryPhrase(n, now + 0.08);
    else if (mode === 'defeat') this.defeatPhrase(n, now + 0.08);
  }

  /** Drop automation that was scheduled ahead by the previous mode. */
  private flush(n: Nodes, now: number): void {
    for (const o of n.padOscs) o.frequency.cancelScheduledValues(now);
    n.padSub.frequency.cancelScheduledValues(now);
    n.padSwell.gain.cancelScheduledValues(now);
    n.padSwell.gain.setTargetAtTime(1, now, 0.2);
    n.duck.gain.cancelScheduledValues(now);
    n.duck.gain.setTargetAtTime(1, now, 0.1);
    for (const o of n.bassOscs) o.frequency.cancelScheduledValues(now);
    n.bassLP.frequency.cancelScheduledValues(now);
    n.bassVca.gain.cancelScheduledValues(now);
    n.bassVca.gain.setTargetAtTime(0, now, 0.03);
    for (const o of n.arpOscs) o.frequency.cancelScheduledValues(now);
    n.arpLP.frequency.cancelScheduledValues(now);
    n.arpVca.gain.cancelScheduledValues(now);
    n.arpVca.gain.setTargetAtTime(0, now, 0.03);
  }

  private setTargets(I: number): void {
    const L = this.lv;
    let pad = 0, pluck = 0, bass = 0, kick = 0, perc = 0, arp = 0, fx = 0;
    switch (this.mode) {
      case 'match':
        pad = 0.95 - 0.3 * I;
        pluck = 0.85 - 0.4 * I;
        bass = smoothstep(0.14, 0.26, I);
        kick = smoothstep(0.16, 0.28, I) * (0.7 + 0.3 * I);
        perc = smoothstep(0.44, 0.56, I);
        arp = smoothstep(0.43, 0.56, I) * (0.7 + 0.3 * I);
        fx = smoothstep(0.74, 0.86, I);
        break;
      case 'menu':
        pad = 0.95;
        pluck = 0.8;
        fx = 0.6;
        break;
      case 'victory':
        pad = 0.9;
        pluck = 0.6;
        break;
      case 'defeat':
        pad = 0.6;
        pluck = 0.5;
        break;
      default:
        break;
    }
    L.pad.target = pad;
    L.pluck.target = pluck;
    L.bass.target = bass;
    L.kick.target = kick;
    L.perc.target = perc;
    L.arp.target = arp;
    L.fx.target = fx;
  }

  private schedule(n: Nodes, s: number, b: number, t: number): void {
    switch (this.mode) {
      case 'match':
        this.matchStep(n, s, b, t);
        break;
      case 'menu':
        this.menuStep(n, s, b, t);
        break;
      case 'victory':
      case 'defeat':
        this.calmStep(n, s, b, t);
        break;
      default:
        break;
    }
  }

  // --------------------------------------------------------------- patterns

  private matchStep(n: Nodes, s: number, b: number, t: number): void {
    const chord = MATCH_PROG[b % MATCH_PROG.length];
    if (s === 0) {
      this.barI = this.intensity.cur;
      this.padChord(n, chord, t, 0.12);
      this.padBreath(n, t);
      if (b % 2 === 0) this.motif = pick(MOTIFS);
      if (this.riserPending) {
        this.riserPending = false;
        this.impact(n.layer.fx, t, 0.7);
      }
      if (this.barI >= 0.74 && b % 4 === 3) {
        this.riser(n.layer.fx, t, BAR);
        this.riserPending = true;
      }
    }
    const L = this.barI;

    // sparse plucks (the only melodic layer at low intensity)
    const ms = s + 16 * (b % 2);
    for (const [at, idx] of this.motif) {
      if (at === ms && Math.random() < 0.8) this.pluck(n.layer.pluck, t, wrap(chord.tones, idx), rnd(0.55, 0.85), false);
    }

    // kick
    if (L >= 0.16) {
      let kv = 0;
      if (L < 0.44) kv = s === 0 ? 0.8 : s === 8 ? 0.65 : 0;
      else if (L < 0.76) kv = s === 0 || s === 8 ? 1 : s === 10 || (s === 7 && b % 2 === 1) ? 0.7 : 0;
      else kv = s % 4 === 0 ? 1 : s === 14 && b % 2 === 1 ? 0.6 : 0;
      if (kv > 0) {
        this.kick(n.layer.kick, t, kv, L < 0.44);
        // sidechain-style pump on pad / bass / arp
        const depth = 0.1 + 0.3 * smoothstep(0.4, 0.9, L);
        n.duck.gain.setTargetAtTime(1 - depth, t, 0.008);
        n.duck.gain.setTargetAtTime(1, t + 0.07, 0.09);
      }
    }

    // snare + hats
    if (L >= 0.44) {
      const full = L >= 0.76;
      if (s === 4 || s === 12) this.snare(n.layer.perc, t, 0.9);
      else if (full && b % 8 === 7 && s >= 13) this.snare(n.layer.perc, t, 0.35 + 0.15 * (s - 13));
      if (full) this.hat(n.layer.perc, t, s % 4 === 2 ? 0.75 : s % 2 === 0 ? 0.4 : 0.22, s === 14 && b % 2 === 0);
      else if (s % 4 === 2) this.hat(n.layer.perc, t, 0.6, false);
      else if (s % 2 === 0) this.hat(n.layer.perc, t, 0.25, false);
    }

    // bass: pulsing 8ths, then driving 16ths with octave pops
    if (L >= 0.14) {
      if (L >= 0.76) {
        this.bassNote(n, t, chord.root + wrap(BASS16, s), STEP * 0.6, s % 4 === 0 ? 1 : 0.8, 0.6 + 0.4 * L);
      } else if (s % 2 === 0) {
        const oct = L >= 0.44 && (s === 6 || s === 14) ? 12 : 0;
        this.bassNote(n, t, chord.root + oct, STEP * 1.3, s % 8 === 0 ? 1 : 0.75, 0.15 + 0.6 * L);
      }
    }

    // arpeggio: 8ths, then 16ths
    if (L >= 0.43) {
      if (L >= 0.76) {
        const m = wrap(chord.tones, wrap(ARP16, s)) + (s % 8 === 6 ? 12 : 0);
        this.arpNote(n, t, m, s % 2 === 0 ? 0.85 : 0.6, 0.75);
      } else if (s % 2 === 0) {
        this.arpNote(n, t, wrap(chord.tones, wrap(ARP8, s / 2)), 0.8, 0.3 + 0.4 * L);
      }
    }
  }

  private menuStep(n: Nodes, s: number, b: number, t: number): void {
    const chord = MENU_PROG[b % MENU_PROG.length];
    if (s === 0) {
      this.padChord(n, chord, t, 0.35);
      if (b % 2 === 0) {
        this.motif = pick(MENU_MOTIFS);
        this.note(n.layer.fx, t, 0.3, (v) => {
          v.tone('sine', mtof(chord.root), mtof(chord.root) * 0.75, 0, 1.4, 1, 0.03, undefined, 0.6);
        });
      }
    }
    const ms = s + 16 * (b % 2);
    for (const [at, idx] of this.motif) {
      if (at === ms) this.pluck(n.layer.pluck, t, wrap(chord.tones, idx), rnd(0.6, 0.85), true);
    }
  }

  /** After the victory / defeat phrase: a held chord with the odd soft pluck. */
  private calmStep(n: Nodes, s: number, b: number, t: number): void {
    if (t < this.phraseEnd) return;
    const win = this.mode === 'victory';
    const chord = win ? D : DmLow;
    if (s === 0) {
      this.padChord(n, chord, t, 0.4);
      if (b % 2 === 0) this.motif = pick(MENU_MOTIFS);
    }
    const ms = s + 16 * (b % 2);
    for (const [at, idx] of this.motif) {
      if (at === ms && Math.random() < (win ? 0.6 : 0.3)) {
        this.pluck(n.layer.pluck, t, wrap(chord.tones, idx) - (win ? 0 : 12), rnd(0.4, 0.65), true);
      }
    }
  }

  private newPhrase(n: Nodes, until: number): GainNode {
    const ctx = this.core.ctx;
    const g = ctx.createGain();
    const send = ctx.createGain();
    send.gain.value = 0.5;
    g.connect(n.out);
    g.connect(send);
    send.connect(n.rev);
    this.phrase = { g, send, until };
    return g;
  }

  private dropPhrase(p: Phrase): void {
    try {
      p.g.disconnect();
      p.send.disconnect();
    } catch { /* ignore */ }
  }

  /** bVI → bVII → I: a short triumphant cadence that lands on D major. */
  private victoryPhrase(n: Nodes, t0: number): void {
    const B = 0.6; // one beat
    this.phraseEnd = t0 + 8 * B;
    const g = this.newPhrase(n, t0 + 12);
    this.brass(g, t0, [46, 53, 58, 62], 1.1, 0.8);
    this.brass(g, t0 + 2 * B, [48, 55, 60, 64], 1.1, 0.85);
    this.brass(g, t0 + 4 * B, [50, 57, 62, 66, 69], 3.4, 1);
    this.impact(g, t0, 0.45);
    this.impact(g, t0 + 2 * B, 0.45);
    this.impact(g, t0 + 4 * B, 0.8);
    this.riser(g, t0 + 2 * B, 2 * B);
    const melody: ReadonlyArray<readonly [number, number]> = [
      [0, 74], [0.5, 77], [1, 82], [2, 76], [2.5, 79], [3, 84], [4, 78], [4.5, 81], [5, 86], [6, 90],
    ];
    for (const [beat, m] of melody) this.pluck(g, t0 + beat * B, m, beat >= 4 ? 0.9 : 0.7, true);
    this.padChord(n, Bb, t0, 0.15);
    this.padChord(n, C, t0 + 2 * B, 0.15);
    this.padChord(n, D, t0 + 4 * B, 0.15);
  }

  /** Slow phrygian descent onto a low, dark D minor. */
  private defeatPhrase(n: Nodes, t0: number): void {
    this.phraseEnd = t0 + 4.4;
    const g = this.newPhrase(n, t0 + 9);
    const notes: ReadonlyArray<readonly [number, number]> = [[0, 69], [0.6, 67], [1.2, 65], [1.8, 63], [2.5, 62]];
    for (const [at, m] of notes) {
      this.pluck(g, t0 + at, m, 0.75, true);
      this.pluck(g, t0 + at, m - 12, 0.5, true);
    }
    this.impact(g, t0, 0.5);
    this.impact(g, t0 + 2.5, 0.6);
    this.padChord(n, DmLow, t0, 0.5);
  }

  // ----------------------------------------------------- persistent synths

  private padChord(n: Nodes, chord: Chord, t: number, glide: number): void {
    for (let i = 0; i < 3; i++) {
      const f = mtof(chord.pad[i]);
      n.padOscs[i * 2].frequency.setTargetAtTime(f, t, glide);
      n.padOscs[i * 2 + 1].frequency.setTargetAtTime(f, t, glide);
    }
    n.padSub.frequency.setTargetAtTime(mtof(chord.root), t, glide);
  }

  /** A small dip-and-swell on each chord change so the pad breathes with the bar. */
  private padBreath(n: Nodes, t: number): void {
    n.padSwell.gain.setTargetAtTime(0.72, t, 0.05);
    n.padSwell.gain.setTargetAtTime(1, t + 0.16, 0.6);
  }

  private bassNote(n: Nodes, t: number, midi: number, gate: number, vel: number, bright: number): void {
    const f = mtof(midi);
    for (const o of n.bassOscs) o.frequency.setValueAtTime(f, t);
    n.bassLP.frequency.setValueAtTime(380 + 1700 * bright, t);
    n.bassLP.frequency.setTargetAtTime(140 + 120 * bright, t, 0.05 + 0.03 * bright);
    n.bassVca.gain.setTargetAtTime(vel, t, 0.004);
    n.bassVca.gain.setTargetAtTime(0, t + gate, 0.02);
  }

  private arpNote(n: Nodes, t: number, midi: number, vel: number, bright: number): void {
    const f = mtof(midi);
    for (const o of n.arpOscs) o.frequency.setValueAtTime(f, t);
    n.arpLP.frequency.setValueAtTime(1100 + 3200 * bright, t);
    n.arpLP.frequency.setTargetAtTime(500 + 500 * bright, t, 0.05);
    n.arpVca.gain.setTargetAtTime(vel, t, 0.003);
    n.arpVca.gain.setTargetAtTime(0, t + 0.02, 0.05);
  }

  // -------------------------------------------------------- per-note voices

  private note(dest: AudioNode, t: number, volume: number, build: (v: Voice) => void): void {
    this.core.spawn(build, { dest, at: t, volume });
  }

  private pluck(dest: AudioNode, t: number, midi: number, vel: number, long: boolean): void {
    this.note(dest, t, vel * 0.3, (v) => {
      const f = mtof(midi);
      const d = long ? 1.6 : 0.55;
      v.tone('triangle', f, f, 0, d, 0.5, 0.004);
      v.tone('sine', f * 2, f * 2, 0, d * 0.5, 0.18, 0.003);
      v.tone('sine', f * 3.01, f * 3.01, 0, d * 0.25, 0.07, 0.002);
    });
  }

  private kick(dest: AudioNode, t: number, vel: number, soft: boolean): void {
    this.note(dest, t, vel * 0.55, (v) => {
      if (soft) {
        v.tone('sine', 95, 40, 0, 0.3, 1, 0.003, undefined, 0.09);
        v.tone('triangle', 150, 55, 0, 0.09, 0.2, 0.003);
      } else {
        v.tone('sine', 135, 40, 0, 0.26, 1, 0.002, undefined, 0.07);
        v.tone('triangle', 220, 60, 0, 0.07, 0.3, 0.002);
        v.burst('white', 0, 0.012, 0.25, 'lowpass', 3500, 1500);
      }
    });
  }

  private snare(dest: AudioNode, t: number, vel: number): void {
    this.note(dest, t, vel * 0.4, (v) => {
      v.burst('white', 0, 0.17, 0.5, 'bandpass', 1900, 1500, 0.8, 0.001);
      v.burst('white', 0, 0.09, 0.2, 'highpass', 5000, 5000, 0.7);
      v.tone('triangle', 215, 165, 0, 0.09, 0.4, 0.001);
    });
  }

  private hat(dest: AudioNode, t: number, vel: number, open: boolean): void {
    this.note(dest, t, vel * 0.3, (v) => {
      v.burst('white', 0, open ? 0.2 : 0.045, 0.3, 'highpass', 7800, 7800, 0.8, 0.001);
    });
  }

  private riser(dest: AudioNode, t: number, dur: number): void {
    this.note(dest, t, 0.5, (v) => {
      const g = v.gain(0);
      const bp = v.filter('bandpass', 350, 2.2, g);
      v.sweep(bp.frequency, 0, 350, 7000, dur);
      v.noise('white', 0, dur + 0.06, bp);
      const o = v.osc('sawtooth', mtof(50), 0, dur + 0.06, v.gain(0.12, bp));
      v.sweep(o.frequency, 0, mtof(50), mtof(62), dur);
      v.rise(g.gain, 0, 0.5, dur, 0.04);
    });
  }

  private impact(dest: AudioNode, t: number, vol: number): void {
    this.note(dest, t, vol, (v) => {
      v.tone('sine', 80, 30, 0, 1.4, 1, 0.003, undefined, 0.25);
      v.tone('triangle', 150, 50, 0, 0.3, 0.25, 0.003, undefined, 0.15);
      v.burst('pink', 0, 0.8, 0.5, 'lowpass', 2200, 150, 0.5, 0.002);
      v.burst('white', 0, 1.2, 0.1, 'highpass', 5000, 3000, 0.7, 0.002);
    });
  }

  private brass(dest: AudioNode, t: number, notes: readonly number[], dur: number, vel: number): void {
    this.note(dest, t, vel * 0.55, (v) => {
      const lp = v.filter('lowpass', 400, 0.8);
      lp.frequency.setValueAtTime(400, v.t);
      lp.frequency.linearRampToValueAtTime(2600 * vel, v.t + 0.07);
      lp.frequency.setTargetAtTime(900, v.t + 0.07, 0.4);
      const rel = Math.min(0.6, dur * 0.4);
      for (const m of notes) {
        const f = mtof(m);
        v.swell('sawtooth', f * 1.004, f * 1.004, 0, dur, 0.09, 0.03, rel, lp);
        v.swell('sawtooth', f * 0.996, f * 0.996, 0, dur, 0.09, 0.03, rel, lp);
      }
    });
  }

  // ------------------------------------------------------------ node graph

  private build(): Nodes {
    const core = this.core;
    const ctx = core.ctx;
    const r = new Rig(core);
    const out = r.gain(0, core.music);
    const rev = r.gain(0, core.musicVerb);

    // tempo-synced feedback delay (dotted 8th)
    const dly = r.gain(1);
    const delay = r.track(ctx.createDelay(1));
    delay.delayTime.value = STEP * 3;
    const dlp = r.filter('lowpass', 2600, 0);
    const fb = r.gain(0.36);
    dly.connect(delay);
    delay.connect(dlp);
    dlp.connect(fb);
    fb.connect(delay);
    dlp.connect(r.gain(0.55, out));
    dlp.connect(r.gain(0.25, rev));

    const duck = r.gain(1, out);
    const mk = (dest: AudioNode, revAmt: number, dlyAmt: number): GainNode => {
      const g = r.gain(0, dest);
      if (revAmt > 0) g.connect(r.gain(revAmt, rev));
      if (dlyAmt > 0) g.connect(r.gain(dlyAmt, dly));
      return g;
    };
    const layer: Record<LayerName, GainNode> = {
      pad: mk(duck, 0.35, 0),
      pluck: mk(out, 0.5, 0.45),
      bass: mk(duck, 0, 0),
      kick: mk(out, 0.04, 0),
      perc: mk(out, 0.14, 0),
      arp: mk(duck, 0.2, 0.35),
      fx: mk(out, 0.5, 0),
    };

    // pad: three detuned saw pairs spread across the stereo field + sub sine
    const padSwell = r.gain(1, layer.pad);
    const padLP = r.filter('lowpass', 600, 0.5, padSwell);
    r.mod(r.osc('sine', 0.09), 220, padLP.detune);
    const padOscs: OscillatorNode[] = [];
    const pans = [-0.55, 0.05, 0.55];
    for (let i = 0; i < 3; i++) {
      const g = r.gain(0.17, r.pan(pans[i], padLP));
      const f = mtof(Dm.pad[i]);
      padOscs.push(r.osc('sawtooth', f, g, -8), r.osc('sawtooth', f, g, 8));
    }
    const padSub = r.osc('sine', mtof(Dm.root), r.gain(0.3, padSwell));

    // bass mono-synth
    const bassVca = r.gain(0, layer.bass);
    const bassLP = r.filter('lowpass', 300, 4, bassVca);
    const bassOscs = [
      r.osc('sawtooth', 73.42, r.gain(0.5, bassLP)),
      r.osc('square', 73.42, r.gain(0.2, bassLP), 6),
      r.osc('sine', 73.42, r.gain(0.7, bassVca)),
    ];

    // arpeggio mono-synth
    const arpVca = r.gain(0, layer.arp);
    const arpLP = r.filter('lowpass', 900, 5, arpVca);
    const arpOscs = [r.osc('square', 440, r.gain(0.3, arpLP)), r.osc('sawtooth', 440, r.gain(0.3, arpLP), 9)];

    return { rig: r, out, rev, duck, layer, padOscs, padSub, padLP, padSwell, bassOscs, bassLP, bassVca, arpOscs, arpLP, arpVca };
  }

  private teardown(): void {
    const n = this.n;
    if (!n) return;
    n.rig.dispose();
    this.n = null;
    if (this.phrase) {
      this.dropPhrase(this.phrase);
      this.phrase = null;
    }
    for (const p of this.oldPhrases) this.dropPhrase(p);
    this.oldPhrases.length = 0;
    this.stateLv.cur = 0;
    for (const name of LAYERS) this.lv[name].cur = 0;
    this.offT = 0;
  }
}
