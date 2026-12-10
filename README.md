# Darb Royale

A single-player battle royale for the browser, set on Darb Island at night. Drop in unarmed, loot energy weapons from
your eight project buildings, and outlast twelve rivals while a wall of gold light closes on one of them.

Built with three.js, the Rapier physics engine, TypeScript and Vite. All sound is synthesized at runtime.

## Run it

```bash
npm install
npm run dev        # http://127.0.0.1:5188
```

Production build: `npm run build`, then `npm run preview` (http://127.0.0.1:4188).

## Controls

| Input | Action |
| --- | --- |
| W A S D | Move (steer while dropping) |
| Mouse | Look |
| Left click / right click | Fire / aim |
| Shift | Sprint |
| Space | Jump, or vault when running at low cover |
| C | Crouch |
| V | Switch third / first person |
| E | Pick up or swap a weapon, open a project cache, get in or out of the Toyota |
| R / Q | Reload / use mend gel |
| 1, 2, mouse wheel | Switch weapon |
| M or Tab | Full map |
| G | Horn (in the Toyota) |
| Esc or P | Pause |

In the Toyota: W/S accelerate and brake/reverse, A/D steer, Space handbrake.

Gamepad (standard layout): left stick move, right stick look, RT fire, LT aim, A jump, B crouch, X reload/interact,
Y or RB next weapon, L3 sprint, R3 view, D-pad down mend gel, Start pause. In the Toyota: RT accelerate, LT brake.

## Make it yours

- **Projects:** `src/config/projects.ts` is the single place for each project's name, tagline, plaque text, role,
  "in progress" line, brand colours, street name, cache and image paths. It feeds the lit signs, interior screens and
  plaques, billboards, banners, street names, accent lighting, minimap, announcements, kill feed and caches.
- **Project images:** `node scripts/build-project-art.mjs` rebuilds everything in `public/projects/` from the logos
  and screenshots in your project folders (the source file for every image is listed at the top of the script).
  Run it after changing text or colours in the config, or to swap in new screenshots.
- **Buildings:** one file per project in `src/world/buildings/<project id>.ts`. `docs/building-brief.md` explains the
  building kit; `node tests/building-check.mjs 3` tests one building on its own and takes screenshots of it.
- **Street dressing:** billboards, street-name gantries and signs, the plaza's walk of projects: `src/world/dressing.ts`.
- **Tuning:** movement and camera in `src/config/tuning.ts`, weapons in `src/game/weapons.ts`, zone stages in
  `src/game/zone.ts`, the Toyota in `src/entities/vehicle.ts` (`CAR`).
- **Settings in the menu:** graphics quality, rival difficulty, look sensitivity, volume, music, invert Y, FPS counter.
- `?sandbox` on the URL opens a firing range with every weapon and standing targets.

## Tests

With the dev server running:

```bash
npm test             # everything below, one line each
npm run test:walls   # walks, drives and shoots into every building and prop; fails if anything passes through
```

| Test | What it checks |
| --- | --- |
| `tests/wall-test.mjs` | Character-controller probes sprint, jump and crouch into every building and prop from many directions and outwards from every floor level; test cars drive flat out at them; the weapon raycast is fired at every collider. Physics is compared with the rendered triangles, so geometry without a collider fails. `--self-check` removes some colliders and confirms the test then fails. |
| `tests/smoothness-test.mjs` | Samples the player after every physics step along several routes; fails if steady movement stalls. |
| `tests/drive-test.mjs` | Enter, accelerate, brake, turn, reverse and exit the Toyota. |
| `tests/weapons-test.mjs` | Every weapon eliminates a target through the real firing path. |
| `tests/real-input.mjs` | Real mouse and keyboard: menu, drop, pick up, fire, pause, lose, replay, restart. |
| `tests/autoplay.mjs` | An autoplayer plays whole matches through the same inputs a person uses. |
| `tests/match-sim.mjs` | Bot-only matches fast-forwarded to a single survivor. |
| `tests/gamepad-test.mjs` | A simulated standard gamepad drives movement, combat and the car. |
| `tests/audio-test.mjs` | Audio context runs, every bus carries signal, nothing clips, each event category triggers its sound. |
| `tests/replay-test.mjs` | The final-elimination replay plays and hands over to the results screen. |
| `tests/perf-test.mjs` | Frame pacing during a live match at 1440×900 and at a MacBook retina canvas. `--uncapped` shows headroom. |

## Assets

See `CREDITS.md`. The character and the Toyota are your own models; textures are CC0 from ambientCG; everything else
is generated in code.
