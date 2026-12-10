// One-shot sound recipes. Every sound is built from layered oscillators and
// filtered noise with envelopes: a transient, a body and (where it fits) a tail.
// Levels are relative: ~1.0 is the peak of the loudest layer of a heavy weapon.
import { Core, Voice, clamp01, mtof, rnd } from './core';
import type { NoiseKind } from './core';
import type { SfxName, SfxOptions } from './types';

type Recipe = (v: Voice, o: SfxOptions) => void;
type Surface = NonNullable<SfxOptions['surface']>;

/** Noise through a filter, gated by a train of random decaying spikes. */
function crackle(
  v: Voice, kind: NoiseKind, ftype: BiquadFilterType, freq: number, q: number,
  at: number, dur: number, count: number, peak: number, len = 0.014, shape = 1.4,
): void {
  const g = v.gain(0);
  const f = v.filter(ftype, freq * v.p, q, g);
  v.noise(kind, at, dur + 0.05, f);
  v.spikes(g.gain, at, dur, count, peak, len, shape);
}

/** Scatter of short high sine pings (glass, sparks, debris). */
function pings(v: Voice, n: number, fLo: number, fHi: number, atLo: number, atHi: number, dLo: number, dHi: number, pkLo: number, pkHi: number): void {
  for (let i = 0; i < n; i++) {
    const f = rnd(fLo, fHi);
    v.tone('sine', f, f * 0.985, rnd(atLo, atHi), rnd(dLo, dHi), rnd(pkLo, pkHi), 0.001);
  }
}

/** Lowpass with an exponential cutoff sweep, connected to the voice output. */
function sweptLP(v: Voice, f0: number, f1: number, dur: number, q = 0.9, dest?: AudioNode): BiquadFilterNode {
  const lp = v.filter('lowpass', f0 * v.p, q, dest);
  v.sweep(lp.frequency, 0, v.hz(f0 * v.p), v.hz(f1 * v.p), dur);
  return lp;
}

function footfall(v: Voice, surface: Surface, amt: number, landing: boolean, positional: boolean): void {
  v.p *= rnd(0.92, 1.08);
  v.rolloff = 1;
  // other players' footsteps are deliberately hotter than your own (gameplay cue)
  const k = (landing ? 0.4 + 0.9 * amt : rnd(0.8, 1)) * (positional ? 1.8 : 1);
  const L = landing ? 1.5 + amt : 1;
  switch (surface) {
    case 'metal':
      v.burst('white', 0, 0.05 * L, 0.1 * k, 'bandpass', 1900, 1200, 2.5);
      v.tone('sine', 523, 520, 0, 0.16 * L, 0.035 * k);
      v.tone('sine', 1371, 1365, 0, 0.1 * L, 0.02 * k);
      v.tone('sine', 150, 80, 0, 0.07 * L, 0.1 * k);
      break;
    case 'wood':
      v.burst('pink', 0, 0.07 * L, 0.24 * k, 'bandpass', 320, 220, 1.6);
      v.tone('sine', 170, 95, 0, 0.08 * L, 0.14 * k);
      v.burst('white', 0, 0.012, 0.03 * k, 'highpass', 2500, 2500);
      break;
    case 'grass':
      v.burst('white', 0, 0.12 * L, 0.06 * k, 'bandpass', 3800, 2600, 0.6, 0.012);
      v.burst('pink', 0, 0.09 * L, 0.17 * k, 'lowpass', 500, 250, 0.5, 0.006);
      break;
    case 'water':
      v.burst('white', 0, 0.2 * L, 0.09 * k, 'bandpass', 900, 2200, 0.9, 0.01);
      v.burst('pink', 0, 0.14 * L, 0.17 * k, 'lowpass', 700, 300, 0.7, 0.004);
      v.tone('sine', 320, 640, 0.02, 0.07, 0.04 * k, 0.005);
      break;
    case 'tile':
      v.burst('white', 0, 0.03 * L, 0.1 * k, 'bandpass', 2600, 1800, 1.8);
      v.tone('sine', 190, 110, 0, 0.05 * L, 0.1 * k);
      v.burst('pink', 0, 0.05 * L, 0.11 * k, 'lowpass', 900, 400);
      break;
    default:
      v.burst('pink', 0, 0.075 * L, 0.25 * k, 'lowpass', 950, 320, 0.6);
      v.burst('white', 0, 0.02, 0.035 * k, 'bandpass', 2800, 2000, 1.2);
      v.tone('sine', 120, 62, 0, 0.07 * L, 0.12 * k);
  }
  if (landing) {
    v.reverb = 0.08;
    v.tone('sine', 105, 42, 0, 0.16 + 0.14 * amt, 0.5 * k, 0.002, undefined, 0.07);
    v.tone('triangle', 190, 70, 0, 0.09, 0.14 * k);
    v.burst('pink', 0, 0.1 + 0.1 * amt, 0.2 * k, 'lowpass', 1400, 250, 0.5);
  }
}

const RECIPES: Record<SfxName, Recipe> = {
  // ------------------------------------------------------------- movement
  step(v, o) {
    footfall(v, o.surface ?? 'concrete', 0.5, false, !!o.position);
  },
  land(v, o) {
    footfall(v, o.surface ?? 'concrete', clamp01(o.intensity ?? 0.5), true, !!o.position);
  },
  jump(v) {
    v.p *= rnd(0.94, 1.06);
    v.rolloff = 1.5;
    v.burst('pink', 0, 0.13, 0.12, 'bandpass', 450, 1500, 1, 0.03);
    v.tone('sine', 140, 90, 0, 0.05, 0.12);
  },
  vault(v) {
    v.p *= rnd(0.95, 1.05);
    v.rolloff = 1.4;
    v.burst('pink', 0, 0.05, 0.22, 'lowpass', 900, 350, 0.7);
    v.tone('sine', 150, 80, 0, 0.06, 0.18);
    v.burst('pink', 0.03, 0.28, 0.13, 'bandpass', 400, 1700, 1, 0.12);
    v.burst('pink', 0.3, 0.06, 0.14, 'lowpass', 800, 300, 0.7);
  },
  crouch(v) {
    v.p *= rnd(0.93, 1.07);
    v.rolloff = 1.8;
    v.burst('pink', 0, 0.15, 0.18, 'bandpass', 1100, 600, 0.9, 0.03);
    v.burst('white', 0.03, 0.08, 0.05, 'bandpass', 3000, 2000, 1, 0.02);
  },
  swim(v) {
    v.p *= rnd(0.9, 1.1);
    v.reverb = 0.1;
    v.rolloff = 1.3;
    v.burst('white', 0, 0.4, 0.14, 'bandpass', 500, 1500, 0.9, 0.1);
    v.burst('pink', 0, 0.35, 0.22, 'lowpass', 600, 250, 0.7, 0.06);
    for (let i = 0; i < 3; i++) {
      const f = rnd(350, 800);
      v.tone('sine', f, f * 1.7, rnd(0.05, 0.3), 0.05, 0.035, 0.005);
    }
  },

  // -------------------------------------------------------------- weapons
  carbine_fire(v) {
    v.p *= rnd(0.96, 1.05);
    v.reverb = 0.16;
    v.rolloff = 0.7;
    v.burst('white', 0, 0.022, 0.55, 'highpass', 2800, 5200, 0.7, 0.0005); // snap
    const lp = sweptLP(v, 5600, 700, 0.09, 1.2);
    v.tone('sawtooth', 1150, 170, 0, 0.085, 0.34, 0.001, lp); // "pew"
    v.tone('square', 1730, 250, 0, 0.06, 0.14, 0.001, lp);
    v.tone('sine', 190, 52, 0, 0.14, 0.78, 0.001, undefined, 0.06); // thump
    v.tone('triangle', 330, 110, 0, 0.06, 0.2, 0.001);
    v.burst('pink', 0.004, 0.16, 0.3, 'bandpass', 1500, 600, 0.8, 0.002); // tail
  },
  smg_fire(v) {
    v.p *= rnd(0.95, 1.06);
    v.reverb = 0.1;
    v.rolloff = 0.8;
    v.burst('white', 0, 0.014, 0.4, 'highpass', 4500, 7000, 0.7, 0.0005);
    const lp = sweptLP(v, 7500, 1500, 0.05, 1);
    v.tone('square', 2100, 520, 0, 0.045, 0.2, 0.001, lp);
    v.tone('triangle', 3100, 900, 0, 0.03, 0.12, 0.001);
    v.tone('sine', 260, 105, 0, 0.07, 0.45, 0.001, undefined, 0.035);
    v.burst('pink', 0.002, 0.095, 0.2, 'bandpass', 3200, 1600, 0.9);
  },
  scatter_fire(v) {
    v.p *= rnd(0.95, 1.04);
    v.reverb = 0.35;
    v.rolloff = 0.6;
    v.priority = 1.2;
    v.burst('white', 0, 0.03, 0.8, 'lowpass', 9000, 3000, 0.5, 0.0005);
    v.tone('sine', 135, 36, 0, 0.36, 1, 0.002, undefined, 0.14);
    v.tone('triangle', 260, 70, 0, 0.16, 0.4, 0.002);
    const lp = sweptLP(v, 1800, 180, 0.28, 0.8, v.shaper());
    v.tone('sawtooth', 230, 55, 0, 0.3, 0.5, 0.002, lp);
    v.tone('sawtooth', 347, 84, 0, 0.26, 0.3, 0.002, lp);
    v.burst('pink', 0, 0.4, 0.5, 'lowpass', 2600, 300, 0.5, 0.002);
    crackle(v, 'white', 'bandpass', 3200, 0.7, 0.012, 0.42, 14, 0.55, 0.018);
  },
  lance_charge(v) {
    v.reverb = 0.2;
    v.rolloff = 0.8;
    const trem = v.gain(0.7);
    const lfo = v.osc('sine', 18, 0, 0.58, v.gain(0.3, trem.gain));
    v.sweep(lfo.frequency, 0, 18, 70, 0.5);
    const bp = v.filter('bandpass', 500 * v.p, 5, trem);
    v.sweep(bp.frequency, 0, v.hz(500 * v.p), v.hz(3600 * v.p), 0.5);
    const g1 = v.gain(0, bp);
    const o1 = v.osc('sawtooth', 260 * v.p, 0, 0.58, g1);
    v.sweep(o1.frequency, 0, v.hz(260 * v.p), v.hz(1900 * v.p), 0.5);
    v.rise(g1.gain, 0, 1.3, 0.5, 0.04);
    const g2 = v.gain(0, trem);
    const o2 = v.osc('sine', 520 * v.p, 0, 0.58, g2);
    v.sweep(o2.frequency, 0, v.hz(520 * v.p), v.hz(3800 * v.p), 0.5);
    v.rise(g2.gain, 0, 0.16, 0.5, 0.04);
    const g3 = v.gain(0, trem);
    const hp = v.filter('highpass', 3000 * v.p, 0.7, g3);
    v.noise('white', 0, 0.58, hp);
    v.rise(g3.gain, 0, 0.1, 0.5, 0.04);
  },
  lance_fire(v) {
    v.p *= rnd(0.98, 1.03);
    v.reverb = 0.6;
    v.rolloff = 0.45;
    v.priority = 1.4;
    v.burst('white', 0, 0.035, 1, 'highpass', 1800, 4000, 0.5, 0.0003); // crack
    const lp = sweptLP(v, 9000, 600, 0.2, 1);
    v.tone('square', 2600, 190, 0, 0.16, 0.5, 0.001, lp);
    v.tone('sawtooth', 3900, 260, 0, 0.12, 0.3, 0.001, lp);
    v.tone('sine', 120, 27, 0, 0.95, 1, 0.002, undefined, 0.6); // sub drop
    v.tone('triangle', 240, 54, 0, 0.5, 0.35, 0.002, undefined, 0.4);
    v.burst('pink', 0, 0.5, 0.6, 'lowpass', 5000, 300, 0.5, 0.001);
    // shimmering tail
    const tr = v.gain(0.6);
    v.osc('sine', 9, 0, 1.25, v.gain(0.4, tr.gain));
    for (const f of [2217, 2960, 3729, 4978]) {
      const ff = f * rnd(0.99, 1.01);
      v.tone('sine', ff, ff * 0.97, 0.02, 1.15, 0.05, 0.01, tr);
    }
    v.burst('white', 0.02, 1, 0.12, 'bandpass', 6500, 4200, 2.5, 0.01, tr);
  },
  launcher_fire(v) {
    v.p *= rnd(0.96, 1.04);
    v.reverb = 0.25;
    v.rolloff = 0.7;
    v.tone('sine', 210, 58, 0, 0.26, 0.9, 0.003, undefined, 0.12);
    v.burst('pink', 0, 0.2, 0.7, 'bandpass', 420, 260, 3.5, 0.002); // hollow tube
    v.burst('pink', 0, 0.12, 0.3, 'bandpass', 900, 600, 4);
    v.burst('white', 0, 0.02, 0.25, 'highpass', 3000, 3000);
    v.fm(330, 90, 1.5, 2.5, 0, 0.18, 0.2);
    v.burst('white', 0.03, 0.3, 0.07, 'bandpass', 2400, 5200, 1.5, 0.05);
  },
  launcher_explode(v) {
    v.p *= rnd(0.94, 1.05);
    v.reverb = 0.7;
    v.rolloff = 0.4;
    v.priority = 1.6;
    v.burst('white', 0, 0.05, 1, 'lowpass', 12000, 2500, 0.5, 0.0003);
    v.tone('sine', 95, 24, 0, 1.2, 1.1, 0.003, undefined, 0.5);
    v.tone('triangle', 180, 45, 0, 0.6, 0.45, 0.002, undefined, 0.3);
    v.burst('pink', 0, 1.3, 0.9, 'lowpass', 3200, 140, 0.6, 0.002, v.shaper());
    v.fm(520, 45, 0.5, 6, 0, 0.45, 0.35, 0.002); // electric tear
    v.tone('sawtooth', 420, 38, 0, 0.5, 0.3, 0.002, sweptLP(v, 2500, 200, 0.5));
    crackle(v, 'white', 'highpass', 5500, 0.7, 0.09, 1.35, 26, 0.35, 0.02, 1.2); // debris
    pings(v, 5, 3000, 7500, 0.1, 0.9, 0.08, 0.25, 0.03, 0.06);
  },
  dry_fire(v) {
    v.p *= rnd(0.97, 1.03);
    v.burst('white', 0, 0.012, 0.6, 'bandpass', 3500, 2500, 2);
    v.tone('square', 900, 420, 0.005, 0.07, 0.16, 0.002, v.filter('lowpass', 2500 * v.p, 0.7));
    v.tone('sine', 180, 110, 0, 0.04, 0.2);
    v.burst('white', 0.045, 0.01, 0.3, 'bandpass', 2200, 1800, 3);
  },
  reload_start(v) {
    v.p *= rnd(0.97, 1.03);
    v.burst('white', 0, 0.02, 0.3, 'bandpass', 2600, 1700, 2.5);
    v.tone('sine', 150, 90, 0, 0.05, 0.25);
    v.tone('triangle', 1100, 300, 0.02, 0.22, 0.09, 0.01);
    v.burst('pink', 0.03, 0.2, 0.08, 'bandpass', 1800, 700, 2, 0.02);
    v.burst('white', 0.2, 0.018, 0.22, 'bandpass', 1900, 1400, 3);
  },
  reload_end(v) {
    v.p *= rnd(0.97, 1.03);
    v.reverb = 0.08;
    v.burst('white', 0, 0.018, 0.3, 'bandpass', 2100, 1500, 3);
    v.tone('sine', 170, 100, 0, 0.06, 0.3);
    v.tone('triangle', 320, 1500, 0.03, 0.2, 0.1, 0.12);
    v.burst('white', 0.2, 0.016, 0.28, 'bandpass', 3200, 2400, 3);
    v.tone('sine', 1760, 1760, 0.21, 0.09, 0.08);
  },
  weapon_swap(v) {
    v.p *= rnd(0.96, 1.04);
    v.burst('pink', 0, 0.12, 0.16, 'bandpass', 500, 2200, 1.2, 0.03);
    v.burst('white', 0.09, 0.016, 0.26, 'bandpass', 2700, 1900, 3);
    v.tone('sine', 2100, 1900, 0.09, 0.06, 0.05);
    v.tone('sine', 140, 85, 0.09, 0.05, 0.2);
  },
  ads_in(v) {
    v.burst('pink', 0, 0.09, 0.2, 'bandpass', 900, 2600, 1.5, 0.02);
    v.tone('sine', 480, 760, 0, 0.07, 0.07, 0.01);
  },
  ads_out(v) {
    v.burst('pink', 0, 0.09, 0.18, 'bandpass', 2400, 800, 1.5, 0.015);
    v.tone('sine', 700, 440, 0, 0.07, 0.06, 0.01);
  },

  // ------------------------------------------------------ combat feedback
  impact_wall(v) {
    v.p *= rnd(0.9, 1.12);
    v.reverb = 0.15;
    v.rolloff = 1.2;
    v.burst('pink', 0, 0.1, 0.5, 'lowpass', 2800, 500, 0.6);
    v.tone('square', 760, 190, 0, 0.05, 0.1);
    v.tone('sine', 150, 70, 0, 0.06, 0.3);
    crackle(v, 'white', 'highpass', 4500, 0.7, 0.01, 0.15, 6, 0.2, 0.012);
  },
  impact_metal(v) {
    v.p *= rnd(0.88, 1.15);
    v.reverb = 0.25;
    v.rolloff = 1.1;
    v.burst('white', 0, 0.02, 0.4, 'bandpass', 3800, 2600, 1.5);
    for (const f of [1240, 2090, 3370]) v.tone('sine', f, f * 0.995, 0, rnd(0.18, 0.3), 0.1, 0.001);
    v.tone('square', 900, 260, 0, 0.04, 0.08);
  },
  hit_armor(v) {
    v.p *= rnd(0.95, 1.07);
    v.reverb = 0.2;
    v.fm(1900, 1300, 2.71, 3, 0, 0.12, 0.3, 0.001); // glassy electric zap
    v.burst('white', 0, 0.07, 0.2, 'highpass', 5000, 7000, 0.7);
    v.tone('sine', 3300, 3100, 0, 0.16, 0.1, 0.001);
  },
  hit_health(v) {
    v.p *= rnd(0.93, 1.07);
    v.tone('sine', 200, 70, 0, 0.1, 0.55, 0.002, undefined, 0.05);
    v.burst('pink', 0, 0.07, 0.4, 'lowpass', 900, 300, 0.7);
    v.tone('triangle', 420, 160, 0, 0.05, 0.12);
  },
  hit_marker(v) {
    v.p *= rnd(0.98, 1.03);
    v.priority = 2;
    v.burst('white', 0, 0.01, 0.28, 'highpass', 6000, 6000, 0.7, 0.0003);
    v.tone('triangle', 2150, 1950, 0, 0.05, 0.34, 0.0005);
    v.tone('sine', 3220, 3100, 0, 0.035, 0.16, 0.0005);
    v.tone('sine', 880, 700, 0, 0.03, 0.12, 0.0005);
  },
  headshot_marker(v) {
    v.priority = 2.2;
    v.reverb = 0.3;
    v.burst('white', 0, 0.012, 0.3, 'highpass', 7000, 7000, 0.7, 0.0003);
    v.tone('triangle', 2900, 2700, 0, 0.05, 0.34, 0.0005);
    v.tone('sine', 4350, 4200, 0, 0.04, 0.16, 0.0005);
    v.bell(3520, 0.012, 0.42, 0.14);
    v.tone('sine', 5274, 5274, 0.012, 0.25, 0.05, 0.001);
  },
  kill_confirm(v) {
    v.priority = 2.5;
    v.reverb = 0.5;
    v.tone('sine', 110, 55, 0, 0.12, 0.3);
    v.burst('white', 0, 0.01, 0.15, 'highpass', 5000, 5000);
    v.bell(1174.66, 0, 0.5, 0.2); // D6
    v.bell(1760, 0.11, 0.75, 0.22); // A6
    v.tone('sine', 3520, 3520, 0.11, 0.5, 0.03, 0.002);
  },
  armor_break(v) {
    v.reverb = 0.45;
    v.priority = 1.6;
    v.burst('white', 0, 0.06, 0.6, 'highpass', 2800, 5000, 0.6, 0.0005);
    v.fm(1300, 180, 1.41, 4, 0, 0.3, 0.3, 0.002); // shield powering down
    v.tone('sine', 160, 60, 0, 0.14, 0.4);
    pings(v, 8, 2200, 7200, 0, 0.16, 0.1, 0.4, 0.03, 0.08);
    crackle(v, 'white', 'highpass', 6000, 0.7, 0.02, 0.45, 14, 0.3, 0.015);
  },
  player_hurt(v) {
    v.p *= rnd(0.94, 1.06);
    v.priority = 1.8;
    v.tone('sine', 130, 48, 0, 0.17, 0.8, 0.002, undefined, 0.08);
    v.burst('pink', 0, 0.11, 0.45, 'lowpass', 600, 200, 0.7);
    v.tone('sawtooth', 210, 95, 0, 0.12, 0.22, 0.003, v.filter('lowpass', 700 * v.p, 1));
  },
  dissolve(v) {
    v.reverb = 0.6;
    v.rolloff = 0.9;
    // airy rising noise
    const g = v.gain(0);
    const bp = v.filter('bandpass', 1400 * v.p, 3, g);
    v.sweep(bp.frequency, 0, v.hz(1400 * v.p), v.hz(7500 * v.p), 1);
    v.noise('white', 0, 1.1, bp);
    v.ahr(g.gain, 0, 0.32, 0.3, 0.25, 0.5);
    // rising partials with tremolo
    const tr = v.gain(0.65);
    v.osc('sine', 11, 0, 1.1, v.gain(0.35, tr.gain));
    v.swell('sine', 880, 1760, 0, 1.05, 0.1, 0.25, 0.5, tr);
    v.swell('sine', 1320, 2640, 0, 1.05, 0.07, 0.25, 0.5, tr);
    v.swell('sine', 1760, 3520, 0, 1.05, 0.055, 0.25, 0.5, tr);
    pings(v, 6, 3000, 8000, 0.2, 0.9, 0.06, 0.18, 0.02, 0.05);
  },

  // ----------------------------------------------------------------- loot
  pickup_weapon(v) {
    v.reverb = 0.15;
    v.burst('white', 0, 0.015, 0.2, 'bandpass', 2400, 1800, 2.5);
    v.tone('sine', 150, 90, 0, 0.06, 0.25);
    const lp = v.filter('lowpass', 2600 * v.p, 1);
    v.tone('sawtooth', 293.66, 293.66, 0.01, 0.1, 0.1, 0.004, lp);
    v.tone('triangle', 293.66, 293.66, 0.01, 0.12, 0.16, 0.004);
    v.tone('sawtooth', 440, 440, 0.085, 0.16, 0.1, 0.004, lp);
    v.tone('triangle', 440, 440, 0.085, 0.2, 0.18, 0.004);
  },
  pickup_ammo(v) {
    v.burst('white', 0, 0.03, 0.1, 'bandpass', 5200, 4200, 2);
    v.tone('sine', 1318.5, 1318.5, 0, 0.06, 0.22, 0.001);
    v.tone('sine', 1568, 1568, 0.055, 0.08, 0.22, 0.001);
    v.tone('triangle', 2637, 2637, 0.055, 0.05, 0.06, 0.001);
  },
  pickup_armor(v) {
    v.reverb = 0.25;
    v.tone('sine', 620, 1240, 0, 0.16, 0.24, 0.02);
    v.fm(1240, 1860, 2, 1.2, 0.02, 0.18, 0.14, 0.03);
    v.tone('sine', 2480, 2480, 0.1, 0.22, 0.08, 0.005);
    v.burst('white', 0, 0.12, 0.09, 'bandpass', 3000, 7000, 2, 0.03);
  },
  // ---- backpacks and healing items
  /** Bandage: a soft cloth pat and one small note. */
  pickup_bandage(v) {
    v.reverb = 0.15;
    v.burst('pink', 0, 0.09, 0.2, 'bandpass', 1500, 700, 0.9, 0.006);
    v.burst('white', 0.02, 0.05, 0.05, 'highpass', 5200, 5200, 0.7, 0.004);
    v.tone('sine', 783.99, 783.99, 0.02, 0.14, 0.15, 0.01);
    v.tone('triangle', 392, 392, 0.02, 0.1, 0.06, 0.01);
  },
  /** First aid kit: a zip of the soft case and two rising notes. */
  pickup_aid(v) {
    v.reverb = 0.25;
    crackle(v, 'white', 'bandpass', 3400, 2.2, 0, 0.11, 13, 0.16, 0.006);
    v.tone('sine', 150, 100, 0, 0.05, 0.14);
    v.tone('sine', 698.46, 698.46, 0.05, 0.16, 0.2, 0.012);
    v.tone('triangle', 349.23, 349.23, 0.05, 0.14, 0.09, 0.012);
    v.tone('sine', 880, 880, 0.15, 0.26, 0.2, 0.012);
    v.tone('triangle', 440, 440, 0.15, 0.2, 0.09, 0.012);
  },
  /** Med kit: hard-case latch, then a bright three-note bell (the rare one). */
  pickup_med(v) {
    v.reverb = 0.45;
    v.burst('white', 0, 0.018, 0.26, 'bandpass', 2300, 1500, 2.6);
    v.tone('sine', 130, 80, 0, 0.08, 0.26);
    v.bell(587.33, 0.05, 0.5, 0.13);
    v.bell(880, 0.14, 0.55, 0.13);
    v.bell(1174.66, 0.23, 0.8, 0.15);
    v.burst('white', 0.05, 0.3, 0.05, 'highpass', 6000, 9000, 0.7, 0.08);
  },
  /** Backpack: canvas thump, strap pull, two buckles. */
  pickup_pack(v) {
    v.reverb = 0.2;
    v.tone('sine', 120, 62, 0, 0.14, 0.4, 0.004);
    v.burst('pink', 0, 0.16, 0.3, 'lowpass', 1300, 380, 0.7, 0.004);
    v.burst('pink', 0.09, 0.2, 0.13, 'bandpass', 900, 2600, 1.4, 0.07);
    v.burst('white', 0.2, 0.012, 0.18, 'bandpass', 3100, 2500, 3);
    v.burst('white', 0.29, 0.012, 0.2, 'bandpass', 3600, 2900, 3);
    v.tone('sine', 523.25, 523.25, 0.2, 0.16, 0.1, 0.008);
    v.tone('sine', 783.99, 783.99, 0.29, 0.22, 0.12, 0.008);
  },
  /** Something put down on purpose. */
  item_drop(v) {
    v.burst('pink', 0, 0.12, 0.26, 'lowpass', 1100, 320, 0.7, 0.004);
    v.tone('sine', 190, 95, 0, 0.09, 0.2);
    v.tone('sine', 660, 440, 0.01, 0.08, 0.06, 0.004);
  },
  /** Pickup or use refused: two short falling blips. */
  pack_full(v) {
    v.tone('triangle', 330, 311, 0, 0.07, 0.15, 0.004);
    v.tone('triangle', 247, 233, 0.09, 0.1, 0.15, 0.004);
    v.burst('pink', 0, 0.05, 0.05, 'lowpass', 700, 400, 0.7);
  },
  /** A use begins: the item comes out (rustle) under a soft rising hum. */
  heal_start(v) {
    v.reverb = 0.2;
    v.rolloff = 1.6;
    const tr = v.gain(0.8);
    v.osc('sine', 9, 0, 0.5, v.gain(0.2, tr.gain));
    const lp = v.filter('lowpass', 1800 * v.p, 0.7, tr);
    v.swell('sine', 220, 330, 0, 0.36, 0.12, 0.16, 0.12, lp);
    v.swell('triangle', 330, 495, 0, 0.36, 0.06, 0.2, 0.1, lp);
    v.burst('pink', 0, 0.22, 0.12, 'bandpass', 1100, 2600, 1.2, 0.05);
  },
  /** One wrap of gauze round the arm: a cloth swish pulled tight. */
  use_bandage(v) {
    v.p *= rnd(0.93, 1.07);
    v.rolloff = 1.6;
    v.burst('pink', 0, 0.3, 0.17, 'bandpass', 900, 2700, 1.1, 0.12);
    v.burst('white', 0.05, 0.22, 0.045, 'highpass', 4200, 6500, 0.7, 0.1);
    v.tone('sine', 170, 120, 0.27, 0.06, 0.09, 0.004);
  },
  /** One dab from the open kit: a small spray and a soft chime. */
  use_aid(v) {
    v.p *= rnd(0.96, 1.04);
    v.reverb = 0.2;
    v.rolloff = 1.6;
    v.burst('white', 0, 0.2, 0.1, 'highpass', 5200, 7800, 0.7, 0.03);
    v.burst('pink', 0.02, 0.1, 0.08, 'bandpass', 1300, 900, 1.4, 0.01);
    v.tone('sine', 659.25, 659.25, 0.12, 0.2, 0.07, 0.02);
    v.tone('sine', 987.77, 987.77, 0.2, 0.22, 0.05, 0.02);
  },
  /** One pump of the med kit's charge vial: a low pressurised swell and a hiss. */
  use_med(v) {
    v.reverb = 0.3;
    v.rolloff = 1.6;
    const lp = v.filter('lowpass', 1200 * v.p, 0.8);
    v.swell('sine', 110, 165, 0, 0.9, 0.14, 0.45, 0.3, lp);
    v.swell('triangle', 220, 330, 0, 0.9, 0.06, 0.5, 0.3, lp);
    v.burst('white', 0.5, 0.4, 0.07, 'highpass', 3600, 7000, 0.7, 0.12);
    v.tone('sine', 880, 880, 0.82, 0.2, 0.05, 0.01);
  },
  /** A use broken off: the hum drops away. */
  use_cancel(v) {
    v.rolloff = 1.6;
    v.tone('sine', 392, 196, 0, 0.16, 0.14, 0.004);
    v.tone('triangle', 294, 147, 0.02, 0.16, 0.07, 0.004);
    v.burst('pink', 0, 0.1, 0.1, 'bandpass', 1500, 500, 1, 0.004);
  },
  heal_done(v) {
    v.reverb = 0.5;
    v.bell(587.33, 0, 0.6, 0.14); // D5
    v.bell(739.99, 0.06, 0.6, 0.12); // F#5
    v.bell(880, 0.12, 0.8, 0.14); // A5
    v.tone('sine', 293.66, 293.66, 0, 0.5, 0.08, 0.01);
  },
  crate_open(v) {
    v.reverb = 0.3;
    v.burst('white', 0, 0.02, 0.3, 'bandpass', 1900, 1300, 2.5);
    v.tone('sine', 150, 75, 0, 0.1, 0.4);
    v.burst('white', 0.03, 0.3, 0.12, 'highpass', 3200, 6000, 0.7, 0.02); // pressure hiss
    v.burst('pink', 0.04, 0.2, 0.15, 'bandpass', 400, 900, 2, 0.05); // lid servo
    v.tone('sine', 660, 990, 0.07, 0.22, 0.09, 0.05);
    v.tone('sine', 990, 1485, 0.12, 0.25, 0.05, 0.05);
  },

  // --------------------------------------------------------- zone / match
  zone_warning(v) {
    v.reverb = 0.4;
    v.priority = 2;
    const lp = v.filter('lowpass', 2400 * v.p, 0.7);
    [880, 698.46, 880, 698.46].forEach((f, i) => {
      const at = i * 0.24;
      v.swell('triangle', f, f, at, 0.22, 0.2, 0.02, 0.08, lp);
      v.swell('sine', f / 2, f / 2, at, 0.22, 0.1, 0.02, 0.08, lp);
    });
    v.swell('sine', 73.42, 73.42, 0, 0.96, 0.18, 0.05, 0.3);
  },
  zone_shrink(v) {
    v.reverb = 0.5;
    v.priority = 2;
    v.swell('sine', 40, 58, 0, 2.4, 0.6, 1.3, 1);
    v.swell('triangle', 80, 116, 0, 2.4, 0.12, 1.3, 1);
    const lp = v.filter('lowpass', 140, 1.5);
    v.sweep(lp.frequency, 0, 140, 1400, 1.4);
    v.sweep(lp.frequency, 1.4, 1400, 120, 1);
    v.swell('sawtooth', 73.42, 73.42, 0, 2.4, 0.22, 1.3, 1, lp);
    v.swell('sawtooth', 73.9, 73.9, 0, 2.4, 0.2, 1.3, 1, lp);
    v.swell('sawtooth', 110, 110.4, 0, 2.4, 0.12, 1.4, 0.9, lp);
    const g = v.gain(0);
    const bp = v.filter('bandpass', 200, 0.8, g);
    v.sweep(bp.frequency, 0, 200, 1800, 1.4);
    v.noise('pink', 0, 2.45, bp);
    v.ahr(g.gain, 0, 0.3, 1.35, 0.05, 1);
  },
  zone_damage(v) {
    v.p *= rnd(0.9, 1.12);
    crackle(v, 'white', 'highpass', 5000, 0.7, 0, 0.1, 5, 0.28, 0.012);
    v.tone('square', 1900, 800, 0, 0.03, 0.07);
    v.tone('sine', 140, 80, 0, 0.05, 0.15);
  },
  match_start(v) {
    v.reverb = 0.7;
    v.priority = 3;
    v.tone('sine', 62, 31, 0, 1.6, 1, 0.004, undefined, 0.5);
    v.tone('triangle', 124, 62, 0, 0.5, 0.3, 0.004, undefined, 0.3);
    v.burst('pink', 0, 0.9, 0.5, 'lowpass', 2500, 150, 0.5, 0.002);
    const lp = v.filter('lowpass', 300, 0.8);
    v.sweep(lp.frequency, 0, 300, 2800, 0.25);
    v.sweep(lp.frequency, 0.25, 2800, 350, 1.7);
    for (const m of [38, 45, 50, 57]) {
      const f = mtof(m);
      v.swell('sawtooth', f * 1.003, f * 1.003, 0, 2, 0.11, 0.06, 1.5, lp);
      v.swell('sawtooth', f * 0.997, f * 0.997, 0, 2, 0.11, 0.06, 1.5, lp);
    }
    v.bell(1174.66, 0.02, 1.6, 0.07);
    v.bell(1760, 0.14, 1.6, 0.05);
  },
  drop_deploy(v) {
    v.reverb = 0.25;
    v.burst('white', 0, 0.35, 0.3, 'bandpass', 400, 3600, 1.2, 0.2);
    v.burst('white', 0.02, 0.3, 0.15, 'highpass', 4000, 7000, 0.7, 0.01);
    v.tone('sine', 130, 55, 0, 0.14, 0.6);
    v.burst('white', 0, 0.02, 0.3, 'bandpass', 2200, 1500, 2.5);
  },
  drop_land(v, o) {
    const k = 0.5 + 0.5 * clamp01(o.intensity ?? 0.8);
    v.reverb = 0.3;
    v.rolloff = 0.9;
    v.tone('sine', 110, 34, 0, 0.4, 0.9 * k, 0.003, undefined, 0.12);
    v.tone('triangle', 200, 60, 0, 0.18, 0.35 * k);
    v.burst('pink', 0, 0.3, 0.6 * k, 'lowpass', 1500, 200, 0.6);
    crackle(v, 'pink', 'bandpass', 1800, 1, 0.03, 0.3, 10, 0.25 * k, 0.015);
  },
  win(v) {
    v.reverb = 0.6;
    v.priority = 3;
    const lp = v.filter('lowpass', 3200 * v.p, 0.7);
    [62, 66, 69, 74].forEach((m, i) => {
      const f = mtof(m);
      const at = i * 0.12;
      v.swell('sawtooth', f, f, at, 0.3, 0.09, 0.01, 0.2, lp);
      v.tone('triangle', f * 2, f * 2, at, 0.4, 0.1, 0.003);
    });
    for (const m of [62, 66, 69, 74, 78]) {
      const f = mtof(m);
      v.swell('sawtooth', f * 1.004, f * 1.004, 0.5, 1.3, 0.06, 0.02, 0.9, lp);
      v.swell('sawtooth', f * 0.996, f * 0.996, 0.5, 1.3, 0.06, 0.02, 0.9, lp);
    }
    v.bell(mtof(86), 0.5, 1.2, 0.08);
    v.bell(mtof(90), 0.6, 1.2, 0.05);
    v.tone('sine', 73.42, 36.71, 0.5, 0.8, 0.5, 0.004, undefined, 0.3);
  },
  lose(v) {
    v.reverb = 0.6;
    v.priority = 3;
    const lp = v.filter('lowpass', 1100 * v.p, 0.7);
    [62, 60, 58, 57].forEach((m, i) => {
      const f = mtof(m);
      const at = i * 0.36;
      v.swell('triangle', f, f * 0.985, at, 0.5, 0.16, 0.02, 0.35, lp);
      v.swell('sawtooth', f / 2, (f / 2) * 0.985, at, 0.5, 0.07, 0.03, 0.35, lp);
    });
    v.swell('sine', 73.42, 69.3, 1.4, 1, 0.3, 0.05, 0.8);
    v.tone('sine', 80, 34, 0, 0.9, 0.5, 0.004, undefined, 0.3);
  },
  countdown(v) {
    v.reverb = 0.25;
    v.priority = 2;
    v.burst('white', 0, 0.008, 0.12, 'highpass', 4000, 4000);
    v.tone('sine', 880, 880, 0, 0.16, 0.22, 0.002);
    v.tone('triangle', 1760, 1760, 0, 0.09, 0.07, 0.002);
    v.tone('sine', 440, 440, 0, 0.12, 0.1, 0.002);
  },

  // -------------------------------------------------------------- vehicle
  car_door(v) {
    v.p *= rnd(0.95, 1.05);
    v.reverb = 0.12;
    v.rolloff = 1.2;
    v.burst('white', 0, 0.014, 0.25, 'bandpass', 2300, 1600, 2.5);
    v.tone('sine', 105, 52, 0.008, 0.15, 0.55, 0.002, undefined, 0.06);
    v.tone('triangle', 190, 90, 0.008, 0.06, 0.15);
    v.burst('pink', 0.008, 0.09, 0.38, 'lowpass', 800, 250, 0.7);
    v.burst('white', 0.05, 0.03, 0.06, 'bandpass', 1500, 1100, 4);
  },
  car_horn(v) {
    v.reverb = 0.2;
    v.rolloff = 0.6;
    const pk = v.filter('peaking', 1900 * v.p, 1.2);
    pk.gain.value = 8;
    const lp = v.filter('lowpass', 3800 * v.p, 0.7, pk);
    for (const f of [415, 494]) {
      v.swell('sawtooth', f, f, 0, 0.5, 0.13, 0.015, 0.05, lp);
      v.swell('square', f, f * 1.002, 0, 0.5, 0.07, 0.015, 0.05, lp);
    }
  },
  car_crash(v, o) {
    const I = clamp01(o.intensity ?? 0.6);
    const k = 0.35 + 0.8 * I;
    v.p *= rnd(0.9, 1.1);
    v.reverb = 0.35;
    v.rolloff = 0.6;
    v.priority = 1.5;
    v.burst('white', 0, 0.03, 0.8 * k, 'lowpass', 8000, 2500, 0.5, 0.0005);
    v.tone('sine', 100, 34, 0, 0.25 + 0.25 * I, 0.9 * k, 0.002, undefined, 0.1);
    v.tone('triangle', 190, 60, 0, 0.14, 0.3 * k);
    v.burst('pink', 0, 0.3 + 0.4 * I, 0.7 * k, 'lowpass', 4200, 300, 0.6);
    crackle(v, 'pink', 'bandpass', 1500, 1.5, 0.01, 0.2 + 0.35 * I, 6 + 10 * I, 0.6 * k, 0.02); // metal crunch
    for (const f of [410, 677, 1130, 1790]) {
      const ff = f * rnd(0.95, 1.05);
      v.tone('triangle', ff, ff * 0.97, 0, 0.2 + 0.3 * I, 0.08 * k, 0.001);
    }
    if (I > 0.55) {
      pings(v, 5, 3500, 8000, 0.05, 0.4, 0.05, 0.15, 0.03 * k, 0.06 * k);
      crackle(v, 'white', 'highpass', 5500, 0.7, 0.04, 0.4, 10, 0.2 * k, 0.012);
    }
  },
  car_skid(v, o) {
    const I = clamp01(o.intensity ?? 0.7);
    v.p *= rnd(0.93, 1.07);
    v.rolloff = 0.8;
    v.reverb = 0.1;
    const dur = 0.35 + 0.3 * I;
    const g = v.gain(0);
    v.ahr(g.gain, 0, 3.4 * (0.5 + 0.5 * I), 0.04, dur - 0.19, 0.15);
    const bp1 = v.filter('bandpass', 1250 * v.p, 14, g);
    const bp2 = v.filter('bandpass', 1850 * v.p, 12, g);
    v.sweep(bp1.frequency, 0, v.hz(1250 * v.p), v.hz(1000 * v.p), dur);
    v.sweep(bp2.frequency, 0, v.hz(1850 * v.p), v.hz(1500 * v.p), dur);
    const n = v.noise('pink', 0, dur + 0.03, bp1);
    n.connect(bp2);
    // squeal tone with a little judder
    const sq = v.osc('sawtooth', 1250 * v.p, 0, dur + 0.03, v.gain(0.025, bp1));
    v.sweep(sq.frequency, 0, v.hz(1250 * v.p), v.hz(1000 * v.p), dur);
    v.osc('sine', 27, 0, dur + 0.03, v.gain(22, sq.detune));
    v.burst('pink', 0, dur, 0.2, 'bandpass', 500, 380, 0.8, 0.03); // rubber scrub
  },

  // ----------------------------------------------------------- props / ui
  prop_break(v) {
    v.p *= rnd(0.9, 1.1);
    v.reverb = 0.2;
    v.burst('pink', 0, 0.16, 0.6, 'lowpass', 2600, 350, 0.6);
    v.tone('sine', 130, 60, 0, 0.1, 0.45);
    v.tone('triangle', 340, 200, 0, 0.06, 0.12);
    crackle(v, 'pink', 'bandpass', 1400, 1.2, 0.01, 0.28, 9, 0.4, 0.016);
  },
  glass_break(v) {
    v.p *= rnd(0.92, 1.1);
    v.reverb = 0.3;
    v.burst('white', 0, 0.07, 0.55, 'highpass', 2600, 4500, 0.7, 0.0005);
    pings(v, 9, 2800, 9000, 0, 0.22, 0.05, 0.3, 0.03, 0.08);
    crackle(v, 'white', 'highpass', 5500, 0.7, 0.02, 0.45, 16, 0.32, 0.014);
  },
  ui_hover(v) {
    v.tone('sine', 1480, 1480, 0, 0.035, 0.075, 0.002);
    v.tone('sine', 2220, 2220, 0, 0.02, 0.03, 0.002);
  },
  ui_click(v) {
    v.reverb = 0.12;
    v.burst('white', 0, 0.006, 0.08, 'highpass', 5000, 5000);
    v.tone('sine', 880, 1320, 0, 0.06, 0.16, 0.001);
    v.tone('triangle', 1760, 2640, 0, 0.04, 0.05, 0.001);
  },
  ui_back(v) {
    v.reverb = 0.1;
    v.tone('sine', 880, 520, 0, 0.08, 0.14, 0.001);
    v.tone('triangle', 440, 300, 0, 0.07, 0.05, 0.001);
  },
};

// Same-instant duplicates (e.g. every pellet of a scatter blast reporting an
// impact in one frame) are collapsed so they do not stack into a level spike.
const recent = new Map<string, { t: number; n: number }>();

export function playSfx(core: Core, name: SfxName, o: SfxOptions): void {
  const recipe = RECIPES[name];
  if (typeof recipe !== 'function') return;
  const now = core.ctx.currentTime;
  let r = recent.get(name);
  if (!r) {
    r = { t: -1, n: 0 };
    recent.set(name, r);
  }
  if (now - r.t < 0.012) {
    if (r.n >= (o.position ? 3 : 1)) return;
    r.n++;
  } else {
    r.t = now;
    r.n = 1;
  }
  core.spawn((v) => recipe(v, o), {
    dest: core.sfx,
    verb: core.sfxVerb,
    volume: o.volume,
    pitch: o.pitch,
    position: o.position,
    capped: true,
  });
}

export function resetSfxThrottle(): void {
  recent.clear();
}

export const SFX_NAMES = Object.keys(RECIPES) as SfxName[];
