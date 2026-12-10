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

**Animation lab:** http://127.0.0.1:5188/lab — the real character, weapons and Octavia RS on a flat, lit floor, with a
button for every movement state (with and without a weapon), slow motion and frame-by-frame stepping, orbit and
first-person cameras, an aim-pitch slider and driving patterns for the car. Use it to judge animation and wheels.
The car has its own controls there: a turntable, lights (off / parked / daytime / night, brake, reverse), steering,
wheel spin, the three levels of detail, the driver's seat, and a side-by-side view against the photo of the real car
from the same viewpoint.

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
| E | Pick up or swap a weapon, open a project cache, get in or out of the Octavia RS |
| R | Reload |
| 1, 2, mouse wheel | Switch weapon |
| 3 / 4 / 5 | Use a bandage / first aid kit / med kit (press again to cancel; firing or sprinting cancels too) |
| Q | Use whichever healing item suits your health |
| Tab or I | Inventory: weapons, ammo, healing items, armor, backpack (Use / Drop with the mouse; you can still move) |
| M | Full map |
| G | Horn (in the Octavia RS) |
| Esc or P | Pause |

In the Octavia RS: W/S accelerate and brake/reverse, A/D steer, Space handbrake.

Gamepad (standard layout): left stick move, right stick look, RT fire, LT aim, A jump, B crouch, X reload/interact,
Y or RB next weapon, L3 sprint, R3 view, D-pad left / right / down bandage / first aid kit / med kit, D-pad up map,
View (back) inventory (D-pad up/down select, A use, X drop, B close), Start pause. In the Octavia RS: RT accelerate, LT brake.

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
- **The car:** `node scripts/build-car.mjs` rebuilds the three game models in `public/models/octavia-lod*.glb` and the
  carbon weave from the untouched source in `car-source/` (needs Blender on the PATH; what every part was taken to be
  is in `docs/octavia-model.md`). Paint, carbon, lamps and the number plate are in `src/entities/carMaterials.ts`.
- **Tuning:** movement and camera in `src/config/tuning.ts`, weapons in `src/game/weapons.ts`, zone stages in
  `src/game/zone.ts`, the Octavia RS in `src/entities/vehicle.ts` (`CAR`).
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
| `tests/drive-test.mjs` | The Octavia RS stands at its modelled ride height on four wheels; enter, accelerate, brake, turn, reverse and exit. |
| `tests/car-model-test.mjs` | The built model files (no browser): 4.69 m long, right way up and round, triangle budgets of the three levels, every named part, wheel pivots at the hub centres, separate lamp parts, collider hulls, source file untouched. |
| `tests/car-lights-test.mjs` | Lamps follow the car: parked, driven, braking, reversing, destroyed; measured on the rendered picture as well as on the materials. The plates read 40-588-53. |
| `tests/weapons-test.mjs` | Every weapon eliminates a target through the real firing path. |
| `tests/real-input.mjs` | Real mouse and keyboard: menu, drop, pick up, fire, pause, lose, replay, restart. |
| `tests/autoplay.mjs` | An autoplayer plays whole matches through the same inputs a person uses. |
| `tests/match-sim.mjs` | Bot-only matches fast-forwarded to a single survivor. |
| `tests/gamepad-test.mjs` | A simulated standard gamepad drives movement, combat and the car. |
| `tests/audio-test.mjs` | Audio context runs, every bus carries signal, nothing clips, each event category triggers its sound. |
| `tests/replay-test.mjs` | The final-elimination replay plays and hands over to the results screen. |
| `tests/death-cam-test.mjs` | Death view and replay, every frame, for three deaths (on foot, car destroyed first, killed while driving): a seated body is always in a visible car, a body on foot is always on the ground, the replay is the player's own death. |
| `tests/weapon-attach-test.mjs` | In every state and both views: the weapon is a child of the right-hand bone, the left hand stays on it, the barrel follows the aim. |
| `tests/animation-test.mjs` | Planted feet do not slide (14 moving cases) and state changes blend without pops. `--calibrate` measures clip stride lengths. |
| `tests/wheels-test.mjs` | All four wheels show tyre, black rim and brake; each rolls, steers and rides with its own physics wheel; the caliper does not turn with the wheel. |
| `tests/flicker-test.mjs` | Records 2,160 consecutive frames at retina resolution and fails on sudden black blocks, NaN pixels in the HDR buffer, or zero-length normals in any mesh. `--off=bloom,msaa,…` bisects a cause. |
| `tests/filmstrip.mjs` | Not a test: records consecutive frames of any scripted scene into one contact sheet (`artifacts/strips/`). |
| `tests/car-shots.mjs` | Not a test: stills of the car in the lab (photo comparison, quarters, cabin, each level of detail) into `artifacts/shots/car/`. |
| `tests/perf-test.mjs` | Frame pacing during a live match at 1440×900 and at a MacBook retina canvas. `--uncapped` shows headroom. |

## Assets

See `CREDITS.md`. Character animation is the CC0 Mesh2Motion set, retargeted by `scripts/bake-anims.mjs`. The character and the
Octavia RS are your own models (the car model's license is still to be confirmed, see `CREDITS.md`); textures are CC0
from ambientCG; everything else is generated in code.
