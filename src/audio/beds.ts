// Continuous beds: ambience, zone hum, skydive wind, car engine and heartbeat.
// Each bed smooths its inputs in update() and builds its node graph lazily;
// the transient ones (zone / wind / engine) are torn down again once silent.
import { Core, Rig, Smooth, clamp, clamp01, distCutoff, drive, expLerp, num, rnd, setPannerPos } from './core';
import type { EngineState } from './types';

// ------------------------------------------------------------------ ambience

interface AmbienceNodes {
  sum: GainNode;
  outLP: BiquadFilterNode;
  outGain: GainNode;
  rain: GainNode;
  wind: GainNode;
  sea: GainNode;
  room: GainNode;
}

export class Ambience {
  private readonly core: Core;
  private readonly rain = new Smooth();
  private readonly wind = new Smooth();
  private readonly sea = new Smooth();
  private readonly interior = new Smooth();
  private n: AmbienceNodes | null = null;
  private detailT = 2.5;

  constructor(core: Core) {
    this.core = core;
  }

  set(rain: number, wind: number, sea: number, interior: number): void {
    this.rain.target = clamp01(num(rain, 0));
    this.wind.target = clamp01(num(wind, 0));
    this.sea.target = clamp01(num(sea, 0));
    this.interior.target = clamp01(num(interior, 0));
  }

  update(dt: number, now: number): void {
    const rain = this.rain.step(dt, 0.6);
    const wind = this.wind.step(dt, 0.6);
    const sea = this.sea.step(dt, 0.8);
    const inside = this.interior.step(dt, 0.35);
    if (!this.n) {
      if (Math.max(this.rain.target, this.wind.target, this.sea.target) < 0.003) return;
      this.n = this.build();
    }
    const n = this.n;
    drive(n.rain.gain, rain * 0.8, now, 0.1);
    drive(n.wind.gain, wind, now, 0.1);
    drive(n.sea.gain, sea * 0.65, now, 0.1);
    drive(n.outLP.frequency, Math.min(expLerp(18000, 600, inside), this.core.nyquist), now, 0.08);
    drive(n.outGain.gain, 1 - 0.6 * inside, now, 0.08);
    drive(n.room.gain, inside * 0.3 * clamp01(0.35 + rain + wind), now, 0.1);

    // occasional night details
    this.detailT -= dt;
    if (this.detailT <= 0) {
      this.detailT = rnd(3, 8.5);
      if (Math.max(rain, wind, sea) > 0.03) this.detail(rain, sea);
    }
  }

  private build(): AmbienceNodes {
    const core = this.core;
    const r = new Rig(core);
    const outGain = r.gain(1, core.ambience);
    const outLP = r.filter('lowpass', core.nyquist, 0, outGain);
    const sum = r.gain(1, outLP);

    // slow random modulators (brown noise played far below audio rate)
    const turb = r.filter('lowpass', 3, 0);
    r.loop(core.noise.brown, turb, 0.007);
    const gust = r.filter('lowpass', 6, 0);
    r.loop(core.noise.brown, gust, 0.022);

    // rain: broadband hiss + sizzle on top + soft low patter, gently breathing
    const rain = r.gain(0, sum);
    const rainMod = r.gain(1, rain);
    r.mod(turb, 0.35, rainMod.gain);
    const rhp = r.filter('highpass', 1100, 0, rainMod);
    r.loop(core.pinkStereo, r.filter('lowpass', 9500, 0, rhp), 1);
    r.loop(core.pinkStereo, r.filter('highpass', 4500, 0, r.gain(0.45, rainMod)), 1.31);
    r.loop(core.pinkStereo, r.filter('bandpass', 520, 0.5, r.gain(0.5, rainMod)), 0.77);

    // wind: slow-swept band noise with gusts, plus a faint whistle
    const wind = r.gain(0, sum);
    const windMod = r.gain(1, wind);
    r.mod(gust, 0.9, windMod.gain);
    const wbp = r.filter('bandpass', 440, 1.1, windMod);
    r.mod(turb, 380, wbp.frequency);
    r.loop(core.pinkStereo, wbp, 0.63);
    const whistle = r.filter('bandpass', 1250, 5, r.gain(0.12, windMod));
    r.mod(gust, 400, whistle.frequency);
    r.loop(core.pinkStereo, whistle, 0.9);

    // sea: low swell and a slower-breathing wash
    const sea = r.gain(0, sum);
    const swell = r.gain(0.55, sea);
    r.mod(r.osc('sine', 0.085), 0.4, swell.gain);
    r.loop(core.brownStereo, r.filter('lowpass', 380, 0, swell), 1);
    const wash = r.gain(0.22, sea);
    r.mod(r.osc('sine', 0.068), 0.2, wash.gain);
    r.loop(core.pinkStereo, r.filter('bandpass', 1300, 0.5, wash), 0.85);

    // interior room tone (bypasses the outdoor muffle filter)
    const room = r.gain(0, core.ambience);
    r.loop(core.brownStereo, r.filter('lowpass', 170, 0, room), 0.9);
    r.loop(core.pinkStereo, r.filter('bandpass', 320, 0.8, r.gain(0.12, room)), 0.7);

    return { sum, outLP, outGain, rain, wind, sea, room };
  }

  private detail(rain: number, sea: number): void {
    const n = this.n;
    if (!n) return;
    const core = this.core;
    const roll = Math.random();
    if (roll < 0.22 && sea > 0.1) {
      // soft far-off wave crash
      core.spawn(
        (v) => {
          v.reverb = 0.3;
          v.burst('pink', 0, 3.2, 1, 'lowpass', 900, 350, 0.5, 1);
          v.burst('white', 0.3, 2.6, 0.25, 'bandpass', 2500, 1200, 0.6, 0.9);
        },
        { dest: n.sum, verb: core.ambVerb, volume: rnd(0.15, 0.3) * sea, pan: rnd(-0.7, 0.7) },
      );
    } else if (roll < 0.28 && rain > 0.45) {
      // very distant thunder roll
      core.spawn(
        (v) => {
          v.reverb = 0.5;
          v.burst('brown', 0, 4.5, 1.2, 'lowpass', 160, 60, 0.5, 0.6);
          v.burst('brown', 0.4, 3, 0.7, 'lowpass', 90, 50, 0.5, 0.8);
        },
        { dest: n.sum, verb: core.ambVerb, volume: rnd(0.4, 0.7), pan: rnd(-0.5, 0.5) },
      );
    } else {
      // distant cricket-like chirps (quieter in heavy rain)
      core.spawn(
        (v) => {
          v.reverb = 0.15;
          const f = rnd(3900, 5200);
          const chirps = 2 + Math.floor(rnd(0, 4));
          const g = v.gain(0);
          const dur = chirps * 0.36 + 0.1;
          v.osc('sine', f, 0, dur, g);
          v.osc('sine', f * 1.013, 0, dur, v.gain(0.5, g));
          const p = g.gain;
          p.setValueAtTime(0, v.t);
          let at = 0.005;
          for (let c = 0; c < chirps; c++) {
            for (let k = 0; k < 3; k++) {
              const ts = v.t + at + k * 0.022;
              p.setValueAtTime(0, ts);
              p.linearRampToValueAtTime(1, ts + 0.004);
              p.linearRampToValueAtTime(0, ts + 0.016);
            }
            at += rnd(0.28, 0.36);
          }
        },
        { dest: n.sum, verb: core.ambVerb, volume: rnd(0.05, 0.11) * (1 - 0.6 * rain), pan: rnd(-0.85, 0.85) },
      );
    }
  }
}

// ------------------------------------------------------------------ zone hum

interface ZoneNodes {
  rig: Rig;
  hum: GainNode;
  humLP: BiquadFilterNode;
  buzz: GainNode;
  drone: GainNode;
}

export class ZoneHum {
  private readonly core: Core;
  private readonly prox = new Smooth();
  private readonly outside = new Smooth();
  private n: ZoneNodes | null = null;
  private idle = 0;

  constructor(core: Core) {
    this.core = core;
  }

  set(proximity: number, outside: boolean): void {
    this.prox.target = clamp01(num(proximity, 0));
    this.outside.target = outside ? 1 : 0;
  }

  update(dt: number, now: number): void {
    const prox = this.prox.step(dt, 0.25);
    const out = this.outside.step(dt, this.outside.target > 0 ? 0.7 : 0.4);
    const wanted = this.prox.target > 0.004 || this.outside.target > 0;
    if (!this.n) {
      if (!wanted) return;
      this.n = this.build();
    }
    const n = this.n;
    if (!wanted && prox < 0.004 && out < 0.004) {
      this.idle += dt;
      if (this.idle > 1) {
        n.rig.dispose();
        this.n = null;
        this.prox.cur = 0;
        this.outside.cur = 0;
        return;
      }
    } else {
      this.idle = 0;
    }
    drive(n.hum.gain, Math.pow(prox, 1.7) * 0.3, now, 0.08);
    drive(n.humLP.frequency, 320 + 1500 * prox, now, 0.08);
    drive(n.buzz.gain, Math.pow(prox, 2.2) * 0.4, now, 0.08);
    drive(n.drone.gain, out * 0.25, now, 0.1);
  }

  private build(): ZoneNodes {
    const core = this.core;
    const r = new Rig(core);

    // electric wall hum (A1 stack: sits a fifth above the music's D)
    const hum = r.gain(0, core.sfx);
    const humLP = r.filter('lowpass', 400, 2, hum);
    const wob = r.gain(0.8, humLP);
    r.mod(r.osc('sine', 0.7), 0.12, wob.gain);
    r.mod(r.osc('sine', 6.3), 0.05, wob.gain);
    r.osc('sawtooth', 55, r.gain(0.35, wob));
    r.osc('sawtooth', 110.35, r.gain(0.25, wob));
    r.osc('square', 164.7, r.gain(0.12, wob));
    r.osc('sine', 55, r.gain(0.5, hum));

    // sizzle: band noise chopped at twice the hum frequency
    const buzz = r.gain(0, core.sfx);
    const chop = r.gain(0.5, buzz);
    r.mod(r.osc('square', 110), 0.5, chop.gain);
    const src = r.loop(core.noise.pink, r.filter('bandpass', 2600, 2.5, chop), 1);
    src.connect(r.filter('bandpass', 5200, 3, r.gain(0.6, chop)));

    // outside the safe zone: tense low drone with a minor-second rub
    const drone = r.gain(0, core.sfx);
    const pulse = r.gain(0.8, drone);
    r.mod(r.osc('sine', 0.45), 0.2, pulse.gain);
    const dlp = r.filter('lowpass', 240, 1.5, pulse);
    r.mod(r.osc('sine', 0.11), 80, dlp.frequency);
    r.osc('sawtooth', 73.42, r.gain(0.3, dlp));
    r.osc('sawtooth', 73.95, r.gain(0.3, dlp));
    r.osc('sawtooth', 77.78, r.gain(0.12, dlp));
    r.osc('sine', 36.71, r.gain(0.6, pulse));
    const hi = r.gain(0.012, pulse);
    r.osc('sine', 1174.66, hi);
    r.osc('sine', 1244.51, hi);

    return { rig: r, hum, humLP, buzz, drone };
  }

  silence(): void {
    this.prox.target = 0;
    this.outside.target = 0;
  }
}

// ----------------------------------------------------------------- drop wind

interface WindNodes {
  rig: Rig;
  out: GainNode;
  bp: BiquadFilterNode;
  hiss: GainNode;
}

export class DropWind {
  private readonly core: Core;
  private readonly amt = new Smooth();
  private n: WindNodes | null = null;
  private idle = 0;

  constructor(core: Core) {
    this.core = core;
  }

  set(amount: number): void {
    this.amt.target = clamp01(num(amount, 0));
  }

  update(dt: number, now: number): void {
    const a = this.amt.step(dt, 0.2);
    const wanted = this.amt.target > 0.004;
    if (!this.n) {
      if (!wanted) return;
      this.n = this.build();
    }
    const n = this.n;
    if (!wanted && a < 0.004) {
      this.idle += dt;
      if (this.idle > 0.8) {
        n.rig.dispose();
        this.n = null;
        this.amt.cur = 0;
        return;
      }
    } else {
      this.idle = 0;
    }
    drive(n.out.gain, Math.pow(a, 1.2) * 1.6, now, 0.06);
    drive(n.bp.frequency, 350 + 1100 * a, now, 0.08);
    drive(n.hiss.gain, a * a * 0.45, now, 0.08);
  }

  private build(): WindNodes {
    const core = this.core;
    const r = new Rig(core);
    const out = r.gain(0, core.ambience);
    const buffet = r.gain(1, out);
    const gust = r.filter('lowpass', 9, 0);
    r.loop(core.noise.brown, gust, 0.04);
    r.mod(gust, 0.8, buffet.gain);
    const bp = r.filter('bandpass', 400, 0.7, buffet);
    r.loop(core.pinkStereo, bp, 1.1);
    const hiss = r.gain(0, buffet);
    r.loop(core.pinkStereo, r.filter('highpass', 2500, 0, hiss), 0.7);
    r.loop(core.brownStereo, r.filter('lowpass', 220, 0, r.gain(0.7, buffet)), 1);
    return { rig: r, out, bp, hiss };
  }
}

// ---------------------------------------------------------------- car engine

interface EngineNodes {
  rig: Rig;
  out: GainNode;
  g2d: GainNode;
  g3d: GainNode;
  panner: PannerNode;
  distLP: BiquadFilterNode;
  eng: GainNode;
  lp: BiquadFilterNode;
  oA: OscillatorNode;
  oB: OscillatorNode;
  oC: OscillatorNode;
  oD: OscillatorNode;
  am: OscillatorNode;
  amDepth: GainNode;
  bite: GainNode;
  intake: GainNode;
  intakeBP: BiquadFilterNode;
  tyre: GainNode;
  tyreBP: BiquadFilterNode;
  wind: GainNode;
  turbo: GainNode;
  whistleA: OscillatorNode;
  whistleB: OscillatorNode;
  rushBP: BiquadFilterNode;
  valve: GainNode;
  valveBP: BiquadFilterNode;
  pop: GainNode;
}

/**
 * Turbocharged petrol four (a 2.0 TSI hatchback): firing-frequency harmonics through fixed exhaust formants with a
 * rasp that comes in with the throttle, intake and road noise, and the turbo on top - a whistle and rush of air
 * that climb as boost builds, a burst from the diverter valve when the throttle shuts on boost, and a crackle
 * from the exhaust on a change up.
 */
export class CarEngine {
  private readonly core: Core;
  private readonly on = new Smooth();
  private readonly rpm = new Smooth();
  private readonly throttle = new Smooth();
  private readonly speed = new Smooth();
  private readonly spatial = new Smooth();
  private hasPos = false;
  private px = 0;
  private py = 0;
  private pz = 0;
  private jitter = 0;
  private n: EngineNodes | null = null;
  private idle = 0;
  private readonly boost = new Smooth();
  private gear = 1;
  private wasOnThrottle = false;
  private ventAt = -1;
  private popAt = -1;
  /** Counters for tests: how many times the diverter valve and the exhaust crackle have sounded. */
  readonly events = { vents: 0, pops: 0 };

  constructor(core: Core) {
    this.core = core;
  }

  set(state: EngineState | null): void {
    if (!state || !state.on) {
      this.on.target = 0;
      this.throttle.target = 0;
      this.boost.target = 0;
      this.wasOnThrottle = false;
      return;
    }
    this.on.target = 1;
    this.rpm.target = clamp01(num(state.rpm, 0));
    const thr = clamp01(num(state.throttle, 0));
    const boost = clamp01(num(state.boost ?? 0, 0));
    // throttle shut with boost in the pipes: the diverter valve dumps it
    if (this.wasOnThrottle && thr < 0.12 && boost > 0.4) this.ventAt = boost;
    this.wasOnThrottle = thr > 0.45;
    const gear = Math.max(1, Math.round(num(state.gear ?? 1, 1)));
    if (gear > this.gear && this.rpm.target > 0.45) this.popAt = 1;
    this.gear = gear;
    this.boost.target = boost;
    this.throttle.target = thr;
    this.speed.target = Math.abs(num(state.speed, 0));
    const p = state.position;
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)) {
      this.hasPos = true;
      this.px = p.x;
      this.py = p.y;
      this.pz = p.z;
    } else {
      this.hasPos = false;
    }
  }

  update(dt: number, now: number): void {
    const wanted = this.on.target > 0.5;
    const on = this.on.step(dt, wanted ? 0.1 : 0.3);
    if (!this.n) {
      if (!wanted) return;
      this.n = this.build();
      // start from the requested state instead of sweeping up from zero
      this.rpm.cur = this.rpm.target;
      this.speed.cur = this.speed.target;
      this.spatial.cur = this.hasPos ? 1 : 0;
    }
    const n = this.n;
    if (!wanted && on < 0.004) {
      this.idle += dt;
      if (this.idle > 0.5) {
        n.rig.dispose();
        this.n = null;
        this.on.cur = 0;
        return;
      }
    } else {
      this.idle = 0;
    }

    const thr = this.throttle.step(dt, 0.07);
    const spd = clamp01(this.speed.step(dt, 0.15) / 40);
    // when switched off the revs sag as the engine dies
    const rpm = clamp(this.rpm.step(dt, 0.06) - (1 - on) * 0.12, 0, 1);
    this.jitter += (rnd(-1, 1) - this.jitter) * Math.min(1, dt * 9);
    // four cylinders fire twice per turn of the crank: 28 Hz at an 850 rpm idle, 210 Hz at 6,300 rpm
    const f = Math.max(18, (28 + 182 * rpm) * (1 + this.jitter * 0.018 * (1 - rpm)) * (0.75 + 0.25 * on));
    const boost = this.boost.step(dt, 0.09);

    drive(n.oA.frequency, f, now, 0.03);
    drive(n.oB.frequency, f * 0.5, now, 0.03);
    drive(n.oC.frequency, f * 2.006, now, 0.03);
    drive(n.oD.frequency, f, now, 0.03);
    drive(n.am.frequency, f * 0.5, now, 0.03);
    drive(n.amDepth.gain, 0.32 - 0.22 * rpm, now, 0.05);
    drive(n.bite.gain, 0.08 + 0.38 * thr + 0.12 * rpm + 0.1 * boost, now, 0.05);
    drive(n.lp.frequency, 160 + 700 * rpm + thr * (900 + 2200 * rpm), now, 0.05);
    drive(n.eng.gain, 0.2 + 0.2 * thr + 0.12 * rpm, now, 0.05);
    drive(n.intakeBP.frequency, 350 + 1100 * rpm, now, 0.05);
    drive(n.intake.gain, 0.02 + thr * (0.1 + 0.25 * rpm), now, 0.05);
    drive(n.tyreBP.frequency, 450 + 900 * spd, now, 0.08);
    drive(n.tyre.gain, Math.pow(spd, 1.3) * 0.3, now, 0.08);
    drive(n.wind.gain, spd * spd * 0.2, now, 0.08);
    drive(n.out.gain, on * 0.36, now, 0.05);
    // turbo: the shaft spins up with boost (and a little with revs); whistle and air rush follow it
    const shaft = clamp01(0.82 * boost + 0.18 * rpm * boost);
    drive(n.whistleA.frequency, 2300 + 5200 * shaft, now, 0.06);
    drive(n.whistleB.frequency, (2300 + 5200 * shaft) * 1.498, now, 0.06);
    drive(n.rushBP.frequency, 2600 + 3800 * shaft, now, 0.06);
    drive(n.turbo.gain, Math.pow(boost, 1.5) * (0.07 + 0.09 * rpm), now, 0.05);
    if (this.ventAt >= 0) {
      const peak = 0.16 + 0.3 * this.ventAt;
      this.ventAt = -1;
      this.events.vents++;
      const g = n.valve.gain, fq = n.valveBP.frequency;
      g.cancelScheduledValues(now);
      g.setValueAtTime(0.0001, now);
      g.linearRampToValueAtTime(peak, now + 0.018);
      g.setTargetAtTime(0, now + 0.05, 0.085);
      fq.cancelScheduledValues(now);
      fq.setValueAtTime(3400, now);
      fq.exponentialRampToValueAtTime(1300, now + 0.34);
    }
    if (this.popAt >= 0) {
      this.popAt = -1;
      this.events.pops++;
      const g = n.pop.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(0.0001, now);
      g.linearRampToValueAtTime(0.5, now + 0.006);
      g.setTargetAtTime(0, now + 0.02, 0.028);
    }

    this.spatial.target = this.hasPos ? 1 : 0;
    const sp = this.spatial.step(dt, 0.08);
    // a car heard from outside is mixed hotter than the cabin-perspective 2D engine
    drive(n.g3d.gain, sp * 2.5, now, 0.04);
    drive(n.g2d.gain, 1 - sp, now, 0.04);
    if (this.hasPos) {
      setPannerPos(n.panner, this.px, this.py, this.pz, now);
      const d = this.core.distanceTo({ x: this.px, y: this.py, z: this.pz });
      drive(n.distLP.frequency, Math.min(distCutoff(d), this.core.nyquist), now, 0.08);
    }
  }

  private build(): EngineNodes {
    const core = this.core;
    const r = new Rig(core);
    const out = r.gain(0);
    const g2d = r.gain(1, core.sfx);
    const g3d = r.gain(0, core.sfx);
    const panner = r.panner(1, g3d);
    const distLP = r.filter('lowpass', core.nyquist, 0, panner);
    out.connect(g2d);
    out.connect(distLP);
    if (this.hasPos) setPannerPos(panner, this.px, this.py, this.pz);

    // combustion tone → drive → throttle lowpass → fixed exhaust/body formants → lumpy AM
    const eng = r.gain(0.2, out);
    const amGain = r.gain(1, eng);
    const am = r.osc('sine', 14);
    const amDepth = r.mod(am, 0.3, amGain.gain);
    const pk3 = r.filter('peaking', 980, 2.2, amGain);
    pk3.gain.value = 4; // the rasp of a sports exhaust
    const pk2 = r.filter('peaking', 520, 1.6, pk3);
    pk2.gain.value = 5;
    const pk1 = r.filter('peaking', 175, 1.4, pk2);
    pk1.gain.value = 7;
    const lp = r.filter('lowpass', 400, 1.5, pk1);
    const pre = r.gain(0.9, r.shaper(lp));
    const oA = r.osc('sawtooth', 28, r.gain(0.5, pre)); // firing frequency
    const oB = r.osc('square', 14, r.gain(0.3, pre)); // half order: uneven cylinders
    const bite = r.gain(0.1, pre);
    const oC = r.osc('sawtooth', 56, bite); // 2nd order, grows with throttle
    const oD = r.osc('triangle', 28, r.gain(0.35, eng)); // clean body

    // intake noise, chuffing at the firing frequency
    const intake = r.gain(0, out);
    const chuff = r.gain(0.6, intake);
    r.mod(oD, 0.4, chuff.gain);
    const intakeBP = r.filter('bandpass', 400, 1.3, chuff);
    r.loop(core.noise.pink, intakeBP, 1.1);

    // tyre roar and wind rush, driven by road speed
    const tyre = r.gain(0, out);
    const tyreBP = r.filter('bandpass', 600, 0.7, tyre);
    r.loop(core.noise.pink, tyreBP, 0.8);
    const wind = r.gain(0, out);
    r.loop(core.noise.pink, r.filter('highpass', 1600, 0, wind), 1.3);

    // turbo whistle (two partials a fifth apart) and the rush of charge air
    const turbo = r.gain(0, out);
    const whistleA = r.osc('sine', 2300, r.gain(0.5, turbo));
    const whistleB = r.osc('sine', 3450, r.gain(0.16, turbo));
    const rushBP = r.filter('bandpass', 2600, 1.8, r.gain(0.9, turbo));
    r.loop(core.noise.pink, rushBP, 1.0);
    // diverter valve: a falling burst of air
    const valve = r.gain(0, out);
    const valveBP = r.filter('bandpass', 2400, 0.8, valve);
    r.loop(core.noise.pink, valveBP, 1.7);
    // exhaust crackle on a change up
    const pop = r.gain(0, out);
    r.loop(core.noise.brown, r.filter('lowpass', 300, 1.2, pop), 2.4);

    return { rig: r, out, g2d, g3d, panner, distLP, eng, lp, oA, oB, oC, oD, am, amDepth, bite, intake, intakeBP, tyre, tyreBP, wind, turbo, whistleA, whistleB, rushBP, valve, valveBP, pop };
  }
}

// ----------------------------------------------------------------- heartbeat

export class Heartbeat {
  private readonly core: Core;
  private readonly amt = new Smooth();
  private next = 0;

  constructor(core: Core) {
    this.core = core;
  }

  set(amount: number): void {
    this.amt.target = clamp01(num(amount, 0));
  }

  update(dt: number, now: number): void {
    const a = this.amt.step(dt, 0.4);
    if (a < 0.03) {
      this.next = 0;
      return;
    }
    const period = 60 / (70 + 60 * a);
    if (this.next < now) this.next = now + 0.04;
    while (this.next < now + 0.2) {
      this.beat(this.next, a, period);
      this.next += period;
    }
  }

  private beat(t: number, a: number, period: number): void {
    const core = this.core;
    const dub = 0.27 * Math.min(1, period / 0.6);
    core.spawn(
      (v) => {
        // "lub" — the triangle layers keep it audible on small speakers
        v.tone('sine', 68, 40, 0, 0.16, 1, 0.004, undefined, 0.08);
        v.tone('triangle', 120, 70, 0, 0.09, 0.25, 0.004);
        v.burst('pink', 0, 0.06, 0.3, 'lowpass', 180, 90, 0.5, 0.003);
        // "dub"
        v.tone('sine', 78, 44, dub, 0.13, 0.7, 0.004, undefined, 0.07);
        v.tone('triangle', 130, 76, dub, 0.07, 0.16, 0.004);
      },
      { dest: core.sfx, at: t, volume: a * (0.2 + 0.35 * a) },
    );
  }
}
