// Runs the whole automated suite against the running dev server and prints one line per test.
//   npm test            (dev server on :5188 must be running: npm run dev)
import { spawnSync } from 'node:child_process';
const tests = [
  ['wall test (walk / drive / shoot every building and prop)', 'tests/wall-test.mjs', ['--self-check']],
  ['movement smoothness', 'tests/smoothness-test.mjs', []],
  ['Octavia drive (stance, enter, accelerate, brake, turn, reverse, exit)', 'tests/drive-test.mjs', []],
  ['weapons', 'tests/weapons-test.mjs', []],
  ['backpacks + healing items (carry limits, heal rules, cancel, inventory, bots)', 'tests/items-test.mjs', []],
  ['gamepad', 'tests/gamepad-test.mjs', []],
  ['audio', 'tests/audio-test.mjs', []],
  ['final-kill replay', 'tests/replay-test.mjs', []],
  ['real mouse + keyboard match loop', 'tests/real-input.mjs', []],
  ['edge cases (restart, car deaths, double KO, pause)', 'tests/edge-cases.mjs', []],
  ['autoplayer full matches', 'tests/autoplay.mjs', ['3', '5']],
  ['death camera + replay (on foot, car destroyed, in the car)', 'tests/death-cam-test.mjs', []],
  ['weapon stays in the hands (every state, both views)', 'tests/weapon-attach-test.mjs', []],
  ['animation (feet do not slide, blends do not pop)', 'tests/animation-test.mjs', []],
  ['gait (head bob, stride, cadence, arms, start/stop)', 'tests/gait-measure.mjs', ['after']],
  ['Octavia wheels (tyre, rim, brake; bound to physics wheels)', 'tests/wheels-test.mjs', []],
  ['Octavia model files (size, parts, pivots, budgets)', 'tests/car-model-test.mjs', []],
  ['Octavia lights + plates (follow the car\'s state)', 'tests/car-lights-test.mjs', []],
  ['flicker (black patches / NaN pixels in recorded frames)', 'tests/flicker-test.mjs', []],
  ['performance (60 fps, live match)', 'tests/perf-test.mjs', ['high']],
];
const only = process.argv[2];
let failed = 0;
for (const [name, file, args] of tests) {
  if (only && !file.includes(only)) continue;
  const t0 = Date.now();
  const r = spawnSync('node', [file, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const ok = r.status === 0;
  if (!ok) failed++;
  const last = (r.stdout || '').trim().split('\n').filter(Boolean).slice(-1)[0] || (r.stderr || '').trim().split('\n').slice(-1)[0] || '';
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(58)} ${String(((Date.now() - t0) / 1000).toFixed(0)).padStart(4)} s   ${last.slice(0, 110)}`);
  if (!ok) console.log((r.stdout || '').trim().split('\n').slice(-12).map((l) => '      ' + l.slice(0, 220)).join('\n'));
}
console.log(failed ? `\n${failed} test(s) failed` : '\nall tests passed');
process.exit(failed ? 1 : 0);
