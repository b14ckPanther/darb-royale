// Darb Royale audio engine — fully synthesized with the Web Audio API.
// No audio files, no dependencies, no network.
//
//   import { audio } from './audio/audio';
//   window.addEventListener('pointerdown', () => void audio.unlock());   // any user gesture
//   audio.play('carbine_fire');                                         // own / UI sound (2D)
//   audio.play('carbine_fire', { position: enemy.position });           // positional
//   audio.setListener(camPos, camForward, camUp); audio.update(dt);     // every frame
//
// Every public method is safe to call before unlock(), never throws, and turns
// into a no-op when the Web Audio API is unavailable.
import { Ambience, CarEngine, DropWind, Heartbeat, ZoneHum } from './beds';
import { Core, clamp, clamp01, num } from './core';
import { Music } from './music';
import { playSfx, resetSfxThrottle } from './sfx';
import type { EngineState, MusicState, SfxName, SfxOptions, Vec3Like } from './types';

export type { SfxName, SfxOptions, Vec3Like } from './types';

type AudioContextCtor = new (options?: AudioContextOptions) => AudioContext;

interface Runtime {
  core: Core;
  ambience: Ambience;
  zone: ZoneHum;
  wind: DropWind;
  engine: CarEngine;
  heart: Heartbeat;
  music: Music;
}

export class AudioEngine {
  private rt: Runtime | null = null;
  private unavailable = false;
  private unlocked = false;
  private paused = false;
  private muted = false;

  // Desired state. Kept even before unlock() so that whatever the game asked
  // for (menu music, volumes, ambience…) takes effect as soon as audio starts.
  private readonly vol = { master: 0.9, sfx: 1, music: 0.6, ambience: 0.8 };
  private readonly amb = { rain: 0, wind: 0, sea: 0, interior: 0 };
  private zoneProx = 0;
  private zoneOutside = false;
  private dropWind = 0;
  private heartbeat = 0;
  private engineOn = false;
  private readonly engine: EngineState & { position: Vec3Like } = {
    on: false, rpm: 0, throttle: 0, speed: 0, boost: 0, gear: 1, position: { x: 0, y: 0, z: 0 },
  };
  private engineSpatial = false;
  private musicState: MusicState = 'off';
  private musicIntensity = 0;
  private readonly lis = { p: { x: 0, y: 0, z: 0 }, f: { x: 0, y: 0, z: -1 }, u: { x: 0, y: 1, z: 0 } };

  /** True once unlock() has created the context and it has started running. */
  get ready(): boolean {
    return this.unlocked;
  }

  /** Must be safe to call many times; call from a user gesture. Creates the AudioContext lazily. */
  unlock(): Promise<void> {
    try {
      if (this.unavailable) return Promise.resolve();
      if (!this.rt) {
        const g = globalThis as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
        const Ctor = g.AudioContext ?? g.webkitAudioContext;
        if (typeof Ctor !== 'function') {
          this.unavailable = true;
          return Promise.resolve();
        }
        let ctx: AudioContext;
        try {
          ctx = new Ctor({ latencyHint: 'interactive' });
        } catch {
          ctx = new Ctor();
        }
        try {
          const core = new Core(ctx);
          core.applyVolumes(this.vol, this.muted, true);
          core.setListener(this.lis.p, this.lis.f, this.lis.u);
          this.rt = {
            core,
            ambience: new Ambience(core),
            zone: new ZoneHum(core),
            wind: new DropWind(core),
            engine: new CarEngine(core),
            heart: new Heartbeat(core),
            music: new Music(core),
          };
        } catch {
          this.unavailable = true;
          try {
            void ctx.close().catch(() => undefined);
          } catch { /* ignore */ }
          return Promise.resolve();
        }
      }
      const ctx = this.rt.core.ctx;
      if (ctx.state === 'running') {
        this.unlocked = true;
        if (this.paused) void ctx.suspend().catch(() => undefined);
        return Promise.resolve();
      }
      // Resume inside the gesture even while paused (that is what unlocks the
      // context on iOS), then drop back to suspended if the game is still paused.
      return Promise.resolve(ctx.resume())
        .then(() => {
          if (ctx.state === 'running') this.unlocked = true;
          if (this.paused && ctx.state === 'running') return ctx.suspend();
          return undefined;
        })
        .catch(() => undefined);
    } catch {
      return Promise.resolve();
    }
  }

  /** Fire a one-shot. Never throws; a no-op before unlock(). */
  play(name: SfxName, opts?: SfxOptions): void {
    try {
      const rt = this.rt;
      if (!rt || !this.unlocked || this.paused || rt.core.ctx.state !== 'running') return;
      playSfx(rt.core, name, opts ?? {});
    } catch { /* never throw into gameplay code */ }
  }

  /** Listener pose, called every frame. */
  setListener(position: Vec3Like, forward: Vec3Like, up: Vec3Like): void {
    try {
      const l = this.lis;
      l.p.x = num(position.x, l.p.x);
      l.p.y = num(position.y, l.p.y);
      l.p.z = num(position.z, l.p.z);
      if (Number.isFinite(forward.x) && Number.isFinite(forward.y) && Number.isFinite(forward.z)) {
        l.f.x = forward.x;
        l.f.y = forward.y;
        l.f.z = forward.z;
      }
      if (Number.isFinite(up.x) && Number.isFinite(up.y) && Number.isFinite(up.z)) {
        l.u.x = up.x;
        l.u.y = up.y;
        l.u.z = up.z;
      }
      this.rt?.core.setListener(l.p, l.f, l.u);
    } catch { /* ignore */ }
  }

  /** Per-frame update, dt seconds. Drives loops, smoothing and the music sequencer. */
  update(dt: number): void {
    const rt = this.rt;
    if (!rt) return;
    let now = 0;
    let d = 0;
    try {
      const ctx = rt.core.ctx;
      if (ctx.state !== 'running') return;
      if (!this.unlocked) this.unlocked = true;
      now = ctx.currentTime;
      d = clamp(num(dt, 0.016), 0, 0.1);
      rt.core.sweep(now);
    } catch {
      return;
    }
    try {
      rt.ambience.set(this.amb.rain, this.amb.wind, this.amb.sea, this.amb.interior);
      rt.ambience.update(d, now);
    } catch { /* ignore */ }
    try {
      rt.zone.set(this.zoneProx, this.zoneOutside);
      rt.zone.update(d, now);
    } catch { /* ignore */ }
    try {
      rt.wind.set(this.dropWind);
      rt.wind.update(d, now);
    } catch { /* ignore */ }
    try {
      if (this.engineOn) {
        const e = this.engine;
        rt.engine.set({ on: true, rpm: e.rpm, throttle: e.throttle, speed: e.speed, boost: e.boost, gear: e.gear, position: this.engineSpatial ? e.position : undefined });
      } else {
        rt.engine.set(null);
      }
      rt.engine.update(d, now);
    } catch { /* ignore */ }
    try {
      rt.heart.set(this.heartbeat);
      rt.heart.update(d, now);
    } catch { /* ignore */ }
    try {
      rt.music.update(d, now, this.musicState, this.musicIntensity);
    } catch { /* ignore */ }
  }

  // ---------------------------------------------------------- continuous beds

  /** Each 0..1; `interior` muffles the outdoor bed and adds a faint room tone. */
  setAmbience(opts: { rain: number; wind: number; sea: number; interior: number }): void {
    if (!opts) return;
    this.amb.rain = clamp01(num(opts.rain, this.amb.rain));
    this.amb.wind = clamp01(num(opts.wind, this.amb.wind));
    this.amb.sea = clamp01(num(opts.sea, this.amb.sea));
    this.amb.interior = clamp01(num(opts.interior, this.amb.interior));
  }

  /** proximity 0..1 = closeness to the zone wall; outside = listener is outside the safe zone. */
  setZoneHum(proximity: number, outside: boolean): void {
    this.zoneProx = clamp01(num(proximity, 0));
    this.zoneOutside = !!outside;
  }

  /** 0..1 rushing air during the skydive. */
  setDropWind(amount: number): void {
    this.dropWind = clamp01(num(amount, 0));
  }

  /** rpm 0..1 normalized, throttle 0..1, speed m/s, boost 0..1, gear 1..6; null/off fades out. Omit position for the player's own car. */
  setEngine(state: { on: boolean; rpm: number; throttle: number; speed: number; boost?: number; gear?: number; position?: Vec3Like } | null): void {
    if (!state || !state.on) {
      this.engineOn = false;
      return;
    }
    const e = this.engine;
    this.engineOn = true;
    e.rpm = clamp01(num(state.rpm, e.rpm));
    e.throttle = clamp01(num(state.throttle, e.throttle));
    e.speed = Math.abs(num(state.speed, e.speed));
    e.boost = clamp01(num(state.boost ?? 0, 0));
    e.gear = Math.max(1, Math.round(num(state.gear ?? 1, 1)));
    const p = state.position;
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)) {
      this.engineSpatial = true;
      e.position.x = p.x;
      e.position.y = p.y;
      e.position.z = p.z;
    } else {
      this.engineSpatial = false;
    }
  }

  /** 0..1 low-health heartbeat. */
  setHeartbeat(amount: number): void {
    this.heartbeat = clamp01(num(amount, 0));
  }

  // -------------------------------------------------------------------- music

  /** intensity 0..1 (0 = sparse pads, 1 = full driving final-circle arrangement). Omit to keep the current value. */
  setMusic(state: 'off' | 'menu' | 'match' | 'victory' | 'defeat', intensity?: number): void {
    if (state === 'off' || state === 'menu' || state === 'match' || state === 'victory' || state === 'defeat') {
      this.musicState = state;
    }
    if (intensity !== undefined) this.musicIntensity = clamp01(num(intensity, this.musicIntensity));
  }

  // ---------------------------------------------------------------- mix state

  /** 0..1 each (linear). */
  setVolumes(v: { master?: number; sfx?: number; music?: number; ambience?: number }): void {
    try {
      if (!v) return;
      this.vol.master = clamp01(num(v.master, this.vol.master));
      this.vol.sfx = clamp01(num(v.sfx, this.vol.sfx));
      this.vol.music = clamp01(num(v.music, this.vol.music));
      this.vol.ambience = clamp01(num(v.ambience, this.vol.ambience));
      this.rt?.core.applyVolumes(this.vol, this.muted);
    } catch { /* ignore */ }
  }

  setMuted(muted: boolean): void {
    try {
      this.muted = !!muted;
      this.rt?.core.applyVolumes(this.vol, this.muted);
    } catch { /* ignore */ }
  }

  /** Suspend/resume all sound (pause menu / tab hidden). */
  setPaused(paused: boolean): void {
    try {
      this.paused = !!paused;
      const ctx = this.rt?.core.ctx;
      if (!ctx || ctx.state === 'closed') return;
      if (this.paused) {
        if (ctx.state === 'running') void ctx.suspend().catch(() => undefined);
      } else if (ctx.state !== 'running') {
        void ctx.resume().catch(() => undefined);
      }
    } catch { /* ignore */ }
  }

  /** Stop loops & voices, used on match restart. Music/ambience keep running. */
  reset(): void {
    try {
      this.zoneProx = 0;
      this.zoneOutside = false;
      this.dropWind = 0;
      this.heartbeat = 0;
      this.engineOn = false;
      resetSfxThrottle();
      this.rt?.core.killVoices();
    } catch { /* ignore */ }
  }
}

/** Shared engine instance. */
export const audio: AudioEngine = new AudioEngine();
