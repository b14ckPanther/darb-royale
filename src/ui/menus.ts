import type { Game } from '../game/game';
import type { MatchStats } from '../game/match';
import { PROJECTS, WORLD_NAME } from '../config/projects';
import { QUALITIES } from '../core/engine';
import { audio } from '../audio/audio';
import { fmtTime } from '../core/math';

const h = (html: string): HTMLElement => {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild as HTMLElement;
};

interface Settings { quality: string; difficulty: string; sens: number; volume: number; music: number; invertY: boolean; fps: boolean }
const SETTINGS_KEY = 'darb-royale-settings-v2';

function loadSettings(): Settings {
  const d: Settings = { quality: 'high', difficulty: 'standard', sens: 1, volume: 0.9, music: 0.85, invertY: false, fps: false };
  try { Object.assign(d, JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}')); } catch { /* defaults */ }
  return d;
}

const CONTROLS: [string, string][] = [
  ['W A S D', 'Move'], ['Mouse', 'Look'], ['Left click', 'Fire'], ['Right click', 'Aim'], ['Shift', 'Sprint'], ['Space', 'Jump · vault'],
  ['C', 'Crouch'], ['V', 'First / third person'], ['E', 'Pick up · open · drive'], ['R', 'Reload'], ['1 2 · wheel', 'Switch weapon'],
  ['3 4 5', 'Bandage · first aid kit · med kit'], ['Q', 'Best healing item'], ['Tab', 'Inventory'], ['M', 'Map'], ['Esc', 'Pause'],
];

/** Start screen, pause menu and the win/lose screen. */
export class Menus {
  private root: HTMLElement;
  private start: HTMLElement;
  private pause: HTMLElement;
  private end: HTMLElement;
  settings = loadSettings();
  onPlay: (() => void) | null = null;
  onResume: (() => void) | null = null;
  onQuit: (() => void) | null = null;

  constructor(parent: HTMLElement, private game: Game) {
    this.root = h('<div class="menus"></div>');
    parent.appendChild(this.root);
    const controls = CONTROLS.map(([k, v]) => `<div><kbd>${k}</kbd><span>${v}</span></div>`).join('');
    const projects = PROJECTS.map((p, i) => `<li><em>${String(i + 1).padStart(2, '0')}</em><b>${p.name}</b><span>${p.building}</span></li>`).join('');
    const settingsHtml = `
      <div class="set"><label>Graphics</label><div class="seg" data-k="quality"><button data-v="low">Low</button><button data-v="medium">Medium</button><button data-v="high">High</button></div></div>
      <div class="set"><label>Rivals</label><div class="seg" data-k="difficulty"><button data-v="relaxed">Relaxed</button><button data-v="standard">Standard</button><button data-v="fierce">Fierce</button></div></div>
      <div class="set"><label>Look sensitivity</label><input type="range" min="0.3" max="2.5" step="0.05" data-k="sens"></div>
      <div class="set"><label>Volume</label><input type="range" min="0" max="1" step="0.02" data-k="volume"></div>
      <div class="set"><label>Music</label><input type="range" min="0" max="1" step="0.02" data-k="music"></div>
      <div class="set"><label>Options</label><div class="seg toggles"><button data-t="invertY">Invert Y</button><button data-t="fps">Show FPS</button></div></div>`;

    this.start = h(`
      <section class="screen start">
        <div class="col left">
          <div class="eyebrow">${WORLD_NAME} · Night drop</div>
          <h1>DARB<br><span>ROYALE</span></h1>
          <p class="lede">Thirteen drop in. The gold wall closes on one of your eight projects. Last one standing wins.</p>
          <button class="cta" data-act="play"><span>Drop in</span><i>Enter</i></button>
          <div class="settings">${settingsHtml}</div>
        </div>
        <div class="col right">
          <div class="card panel"><h3>The district</h3><ol class="projects">${projects}</ol></div>
          <div class="card panel"><h3>Controls</h3><div class="controls">${controls}</div><p class="note">A gamepad works too: sticks to move and look, triggers to aim and fire.</p></div>
        </div>
      </section>`);
    this.pause = h(`
      <section class="screen pause">
        <div class="modal panel">
          <div class="eyebrow">Paused</div><h2>Hold position</h2>
          <button class="cta" data-act="resume"><span>Resume</span><i>Esc</i></button>
          <button class="ghost" data-act="restart">Restart match</button>
          <button class="ghost" data-act="quit">Quit to menu</button>
          <div class="settings">${settingsHtml}</div>
        </div>
      </section>`);
    this.end = h('<section class="screen end"></section>');
    this.root.append(this.start, this.pause, this.end);

    this.root.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest('button') as HTMLElement | null;
      if (!t) return;
      void audio.unlock();
      const act = t.dataset.act;
      if (act) audio.play('ui_click');
      if (act === 'play' || act === 'restart' || act === 'again') this.onPlay?.();
      else if (act === 'resume') this.onResume?.();
      else if (act === 'quit' || act === 'menu') this.onQuit?.();
      const seg = t.parentElement;
      if (seg?.dataset.k && t.dataset.v) { (this.settings as any)[seg.dataset.k] = t.dataset.v; audio.play('ui_click'); this.apply(); }
      if (t.dataset.t) { (this.settings as any)[t.dataset.t] = !(this.settings as any)[t.dataset.t]; audio.play('ui_click'); this.apply(); }
    });
    this.root.addEventListener('input', (e) => {
      const t = e.target as HTMLInputElement;
      if (t.dataset.k) { (this.settings as any)[t.dataset.k] = Number(t.value); this.apply(); }
    });
    this.root.addEventListener('mouseover', (e) => {
      if ((e.target as HTMLElement).closest('button.cta, button.ghost')) audio.play('ui_hover', { volume: 0.5 });
    });
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Enter' && e.code !== 'NumpadEnter') return;
      if (this.start.classList.contains('on') || this.end.classList.contains('on')) { void audio.unlock(); this.onPlay?.(); }
    });
    this.apply();
  }

  /** Push settings into the engine, input and audio, and reflect them in the controls. */
  apply() {
    const s = this.settings;
    const g = this.game;
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* private mode */ }
    const q = QUALITIES[s.quality] ?? QUALITIES.high;
    if (g.engine.quality !== q) g.setQuality(q);
    // how much worse rivals aim at you than at each other (1 = no handicap)
    g.botAimHandicap = s.difficulty === 'relaxed' ? 1.9 : s.difficulty === 'fierce' ? 1.0 : 1.3;
    g.botReactionScale = s.difficulty === 'relaxed' ? 1.5 : s.difficulty === 'fierce' ? 0.8 : 1;
    g.input.sensitivity = 0.0022 * s.sens;
    g.input.padSensitivity = 2.6 * s.sens;
    g.input.invertY = s.invertY;
    g.hud.showFps = s.fps;
    audio.setVolumes({ master: s.volume, music: s.music });
    this.root.querySelectorAll<HTMLElement>('[data-k]').forEach((el) => {
      const k = el.dataset.k!;
      if (el instanceof HTMLInputElement) el.value = String((s as any)[k]);
      else el.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === (s as any)[k]));
    });
    this.root.querySelectorAll<HTMLElement>('[data-t]').forEach((b) => b.classList.toggle('on', !!(s as any)[b.dataset.t!]));
  }

  show(which: 'start' | 'pause' | 'end' | null) {
    this.start.classList.toggle('on', which === 'start');
    this.pause.classList.toggle('on', which === 'pause');
    this.end.classList.toggle('on', which === 'end');
    this.root.classList.toggle('on', which !== null);
  }

  get visible(): 'start' | 'pause' | 'end' | null {
    return this.start.classList.contains('on') ? 'start' : this.pause.classList.contains('on') ? 'pause' : this.end.classList.contains('on') ? 'end' : null;
  }

  showEnd(s: MatchStats) {
    const win = s.result === 'victory';
    const stat = (v: string | number, k: string) => `<div class="stat"><b>${v}</b><span>${k}</span></div>`;
    this.end.innerHTML = `
      <div class="result ${win ? 'win' : 'lose'}">
        <div class="eyebrow">${win ? 'Match complete' : `Eliminated by ${s.killedBy}`}</div>
        <h2>${win ? 'Last one standing' : 'Lights out'}</h2>
        <div class="place"><b>#${s.place}</b><span>of ${s.total}</span></div>
        <div class="stats">
          ${stat(s.kills, 'Eliminations')}${stat(s.damage, 'Damage dealt')}${stat(`${s.accuracy}%`, 'Accuracy')}
          ${stat(s.headshots, 'Headshots')}${stat(fmtTime(s.time), 'Time alive')}${stat(`${s.distance} m`, 'Distance')}
        </div>
        <div class="zone-note">The zone closed on <b>${s.zoneBuilding}</b></div>
        <div class="row">
          <button class="cta" data-act="again"><span>Drop again</span><i>Enter</i></button>
          <button class="ghost" data-act="menu">Main menu</button>
        </div>
      </div>`;
    this.show('end');
  }
}
