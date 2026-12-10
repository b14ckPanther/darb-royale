# Darb Royale

A single-player battle royale for the browser, set on Darb Island at night.

![Dropping onto Darb Island](docs/readme/drop.webp)

## What it is

You drop in unarmed with twelve bot rivals, loot energy weapons, healing items and backpacks from eight buildings,
and try to be the last one standing while a wall of gold light closes in over five stages. The eight buildings are my
own side projects, each built in code with its own signs, screens and plaques. It runs entirely in the browser with no
backend, and all sound is synthesized at runtime.

![Walking the street between the project buildings](docs/readme/street.webp)

## Controls

| Input | Action |
| --- | --- |
| W A S D, mouse | Move, look |
| Left click, right click | Fire, aim |
| Shift, C, Space | Sprint, crouch, jump (or vault low cover) |
| V | Switch third and first person |
| E | Pick up or swap a weapon, open a cache, get in or out of the car |
| R, 1, 2, mouse wheel | Reload, switch weapon |
| 3, 4, 5, Q | Bandage, first aid kit, med kit, best healing item |
| Tab or I, M, Esc or P | Inventory, map, pause |

A standard gamepad works as well. The full list is on the title screen.

## Highlights for engineers

- **Character and vehicle physics on Rapier.** The player and bots move with Rapier's kinematic character controller
  (`src/physics/motor.ts`): vaulting over low cover, crouching, swimming and landing impacts. The Octavia RS car uses
  the ray-cast vehicle controller (`src/entities/vehicle.ts`). Collision groups keep shots, line of sight, camera and
  movement queries separate (`src/physics/physics.ts`). Physics runs on a fixed step with render interpolation.
- **A collision suite that can fail.** `npm run test:walls` runs inside the real game. It sprints, jumps and crouches
  into every building and prop from many directions, drives test cars into them flat out, and fires the weapon ray at
  each collider. Physics is compared against the rendered triangles, so geometry without a collider fails.
  `--self-check` removes colliders on purpose and confirms the suite catches it.
- **Bots that navigate the real level.** `src/game/nav.ts` samples a walk grid from the physics world after the
  district is built, then runs A* over it. Doors, walls, props and water are in the grid because they are colliders.
  Bots loot, open caches, roam, hold position and chase, with three difficulty settings.
- **An asset pipeline for the car.** `scripts/build-car.mjs` turns a source model of about one million triangles into
  three levels of detail (about 91k, 21k and 3.7k triangles; 35.6 MB down to 1.3 MB for the close-up) with named parts,
  wheel pivots, separate lamps and collider hulls. `tests/car-model-test.mjs` checks the output.
- **Animation retargeting.** `scripts/bake-anims.mjs` retargets a CC0 clip set onto the game's own 52-bone skeleton in
  world space, uses two-bone IK for the feet, and rebuilds the walk and jog cycles for the speeds the game moves at.
  Clips are split into upper and lower body, so jogging legs can carry a rifle torso. `/lab` shows the source, the
  plain retarget and the game clip side by side, and `tests/animation-test.mjs` fails on sliding feet.
- **Rendering.** three.js with a half-float post-processing chain (bloom and a custom colour-grade pass) through
  `postprocessing`, a GLSL zone wall, GPU-animated rain, soft shadows, and low, medium and high quality tiers.
  Resolution scale adapts to measured frame time.
- **All audio is synthesized.** The Web Audio engine in `src/audio/` builds every effect, ambience bed, engine tone and
  a generative music sequencer from oscillators and noise at runtime. There are no audio files, and
  `tests/audio-test.mjs` checks that every bus carries signal and nothing clips.
- **Testing through the real game.** `npm test` runs twenty Playwright checks against the dev server: an autoplayer
  that plays whole matches, a real mouse and keyboard loop, a simulated gamepad, bot-only matches, a recorded-frames
  flicker test for black patches and NaN pixels, and a frame-pacing test. Test hooks live in `src/test/`.
- **Final-kill replay.** `src/game/replay.ts` keeps a ring buffer of every combatant's pose and every shot (seven
  seconds at 30 snapshots per second), then plays the end of the match back from a cinematic camera.
- **Data-driven world.** `src/config/projects.ts` is the single source for every sign, screen, plaque, minimap entry,
  kill-feed line and accent colour. `scripts/build-project-art.mjs` rebuilds the project images from their source folders.

![The zone wall closing in](docs/readme/zone.webp)

## Stack

| Area | Tools |
| --- | --- |
| Language and build | TypeScript, Vite |
| Rendering | three.js, postprocessing, custom GLSL |
| Physics | Rapier (WebAssembly) |
| Audio | Web Audio API |
| Asset tooling | glTF-Transform, Blender (scripted), pngjs |
| Tests | Playwright, Node scripts |

## Run it locally

```bash
npm install
npm run dev              # http://127.0.0.1:5188
npm run build            # type-check, then production build into dist/
npm run preview          # http://127.0.0.1:4188
npm run typecheck        # tsc only
npm test                 # all browser tests, one line each (the dev server must be running)
npm run test:walls       # collision suite, including its self-check
npm run test:play        # autoplayer
npm run test:perf        # frame pacing in a live match
```

`/lab` on the dev server is an animation and car viewer. `node scripts/build-car.mjs` needs Blender on the path and
the source car model in `car-source/`.

## Project structure

```text
src/
  core/       engine, input, math, events
  physics/    Rapier world, collision groups, character motor
  entities/   character, bots, vehicle, camera, IK, item use
  game/       match, zone, combat, weapons, loot, nav, replay
  world/      district layout, buildings (one file each), props, sky, water, weather
  audio/      synthesis engine, effects, ambience, music
  ui/         HUD and menus
  lab/        animation and car viewer
  test/       in-page hooks and suites used by the browser tests
scripts/      car build, animation bake, texture fetch, project art
tests/        Playwright and Node tests
docs/         building brief, car model notes, reshape brief
```

## Status

In build. A match is playable from drop to victory and covered by the tests above. It is single player only. The car
model's licence is still to be confirmed (see [CREDITS.md](CREDITS.md)), so treat it as not cleared for
redistribution. [PROGRESS.md](PROGRESS.md) is the working log.

## Credits

Character animations are the CC0 Mesh2Motion human set, retargeted by the bake script. Textures are CC0 from
ambientCG. The player character is my own avatar, the car is a model I supplied, and the buildings, props, weapons and
sound are generated in code. Full attributions and licences are in [CREDITS.md](CREDITS.md).

## Contact

Nour Alden Mousa, junior developer open to junior roles.

[nouraldenmousa.is@gmail.com](mailto:nouraldenmousa.is@gmail.com) · [GitHub](https://github.com/b14ckPanther) · [LinkedIn](https://www.linkedin.com/in/nouraldenmousa/) · [Portfolio](https://zangeel.dev)
