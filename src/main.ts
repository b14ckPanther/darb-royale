import { Game } from './game/game';
import { QUALITIES } from './core/engine';
import { audio } from './audio/audio';
import { Menus } from './ui/menus';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const boot = document.getElementById('boot')!;
const fill = document.getElementById('boot-fill')!;
const note = document.getElementById('boot-note')!;
const params = new URLSearchParams(location.search);
// The animation lab lives at /lab. Assets are loaded with relative URLs, so the path must not end in a slash.
if (/\/lab\/$/.test(location.pathname)) location.replace(location.pathname.replace(/\/$/, '') + location.search);
const isLab = /\/lab$/.test(location.pathname) || params.has('lab');

// Test hooks exist from the first moment of page load; each call waits for the game to finish booting.
let hooksReady!: (h: any) => void;
const hooks = new Promise<any>((r) => { hooksReady = r; });
const forward = (name: string) => async (...args: any[]) => (await hooks)[name](...args);
window.__THREE_GAME_TEST_HOOKS__ = {
  seed: forward('seed'), setState: forward('setState'), setPausedForScreenshot: forward('setPausedForScreenshot'),
  setReducedMotion: forward('setReducedMotion'), hideDebugUi: forward('hideDebugUi'),
};

async function main() {
  const game = new Game(canvas);
  window.__DARB__ = { game };
  let saved: any = {};
  try { saved = JSON.parse(localStorage.getItem('darb-royale-settings-v2') ?? '{}'); } catch { /* defaults */ }
  const q = QUALITIES[params.get('q') ?? saved.quality ?? 'high'] ?? QUALITIES.high;
  await game.init((f, text) => {
    fill.style.width = `${Math.round(f * 100)}%`;
    note.textContent = text;
  }, q, params.has('only') ? Number(params.get('only')) - 1 : null);
  const menus = new Menus(document.getElementById('ui')!, game);
  if (params.get('q')) { menus.settings.quality = params.get('q')!; menus.apply(); }
  window.__DARB__.menus = menus;

  const play = () => {
    menus.show(null);
    game.paused = false;
    game.match.start();
    game.input.requestLock();
  };
  menus.onPlay = play;
  menus.onResume = () => { menus.show(null); game.paused = false; audio.setPaused(false); game.input.requestLock(); };
  menus.onQuit = () => { game.paused = false; audio.setPaused(false); game.match.showMenu(); menus.show('start'); };
  game.match.onEnd = (stats) => menus.showEnd(stats);

  const pause = () => {
    if (game.paused || (game.phase !== 'play' && game.phase !== 'drop')) return;
    game.paused = true;
    audio.setPaused(true);
    menus.show('pause');
    game.input.exitLock();
  };
  let hadLock = false;
  game.input.onLockChange = (locked) => {
    if (locked) hadLock = true;
    else if (hadLock && !game.input.script && !game.inventoryOpen) pause(); // the inventory releases the mouse on purpose
  };
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyP' && !game.paused && !isLab) pause();
    else if ((e.code === 'KeyP' || e.code === 'Escape') && menus.visible === 'pause') menus.onResume?.();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden && !isLab) pause(); });
  const unlock = () => { void audio.unlock(); };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
  // a click on the game closes the inventory (if it is up) and takes the mouse back
  canvas.addEventListener('click', () => {
    if (menus.visible || (game.phase !== 'play' && game.phase !== 'drop')) return;
    if (game.inventoryOpen) game.setInventory(false);
    else game.input.requestLock();
  });

  boot.classList.add('done');
  const { installTestHooks } = await import('./test/hooks');
  installTestHooks(game, menus);
  hooksReady(window.__DARB__.hooks);
  if (isLab) {
    const { startLab } = await import('./lab/lab');
    window.__DARB__.lab = startLab(game);
    document.title = 'Animation lab · Darb Royale';
    if (!params.has('test')) game.start();
  } else if (params.has('sandbox')) { game.startSandbox(); game.start(); }
  else if (!params.has('test')) {
    game.match.showMenu();
    menus.show('start');
    game.start();
  }
  window.__DARB__.ready = true;
}

main().catch((err) => {
  console.error(err);
  note.textContent = `Failed to start: ${err?.message ?? err}`;
});
