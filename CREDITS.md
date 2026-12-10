# Credits

Darb Royale is an original game. No names, logos, maps, characters or code from existing games are used.

## Your own assets (copied from `~/Documents/GitHub/MyPortfolio/public/media/models`)

Only model files were copied. No code from that project was copied or reused.

| File in this repo | Copied from | Used for |
| --- | --- | --- |
| `public/models/character.glb` | `owner.glb` | Player character (and the body under the bots' armor) |
| `public/models/toyota-high.glb` | `corolla-high.glb` | The drivable Toyota |
| `public/models/toyota-low.glb` | `corolla-low.glb` | The same car at lower detail, shown when it is more than about 40 m away |
| `public/models/toyota-interior.glb` | `corolla-interior.glb` | Copied, currently unused |

## Your projects (logos, screenshots and brand colours)

Read from your project folders in `~/Documents/GitHub` and rendered into `public/projects/<id>/` by
`node scripts/build-project-art.mjs` (the script lists the exact source file for every image). Only images and README
text were used; no code from those projects is reused.

| Project | Logo / wordmark | Screens shown in the game |
| --- | --- | --- |
| Darb City | `Darb-City/apps/web/public/brand/darb-mark-480.webp` | Real: English and Arabic landing pages (`packages/tokens/assets/brand/screens`). Drawn for the game: the identity panel on the tower and the live map in Darb's colours |
| YellowShifts | `PazShifts/apps/web/public/brand/logomark.png`, wordmark from `MyPortfolio/public/brand/yellowshifts` | Real: schedule builder, hours report, worker home (`MyPortfolio/public/media`) |
| Darb Kinton | `darb-kinton/brand/exports/svg` | Real brand artwork (`brand/concepts`, `brand/masters`). Drawn from the README: the "devices as orbs" view |
| Darb Juryoku | `darb-juryoku/brand/exports/svg` | Real: golden-outline overlay, live view, day report (`docs/screenshots`, `docs/screens`) |
| Darb Ki | `darb-ki/brand/exports/svg` | Real brand artwork. Drawn from the README: the attack globe view; the 3D globe in the bunker |
| Darb Budokai | `darb-budokai/brand/exports/svg` | Real: world map, battle log, skills, quests (`docs/screenshots/phase-03`) |
| Darb Capsule | `darb-capsule/brand/exports/svg` | Real brand artwork. Drawn from the README: the home-screen widget view |
| Darb Genki | `darb-genki/brand/exports/svg` | Real brand artwork. Drawn from the README: the Mesh Map view |
| Darb Sennin | `darb-sennin/brand/exports/svg` | Real: verdict, boss problem, today, ranks (`docs/screenshots/phase-03`) |
| Darb Scouter | none in the repo usable as a mark; drawn for the game (radar reticle) | Real: radar and job log (`docs/media`). Drawn from the README: the match-score view |

Signs, plaques, billboards, posters and banners are composed from those logos, the README taglines and the colours in
`src/config/projects.ts`.

`visitor-anims.bin` (your character's own animation file) was used until pass 3 and has been removed from this repo:
it has no crouch, aim, rifle or reload clips. The character is now animated by the set below.

## Character animation — Mesh2Motion human animations (CC0 1.0 Universal, public domain)

- Author: Scott Petrovic / Mesh2Motion — https://mesh2motion.org/ — https://github.com/scottpetrovic/mesh2motion-app
  (commit `5d6918ef67203e68c661b3e32e8e8f227bfd953e`, folder `static/assets/human/animations/`). The site notes that
  many of its human animations come from Quaternius' Universal Animation Library, which is also CC0.
- Licence, quoted from the repository's `LICENSE-CC0.MD` (copied to `tools/anim-src/mesh2motion/LICENSE-CC0.md`):
  "All 3d models, blend files, rigs, animations — CC0 1.0 Universal. By marking the work with a CC0 public domain
  dedication, the creator is giving up their copyright and allowing reusers to distribute, remix, adapt, and build
  upon the material in any medium or format, even for commercial purposes."
- The 16 source clips used are in `tools/anim-src/mesh2motion/`. `scripts/bake-anims.mjs` retargets them onto this
  character's skeleton and writes `public/models/shooter-anims.bin` (the clips the game plays) and
  `public/models/shooter-anims-raw.bin` (the plain retarget, shown in `/lab` next to the source animation);
  `src/entities/danm.ts` loads them.
- The walk, jog, sprint, crouch-walk and rifle walk / run loops are not played as they come: the pack's jog hangs in
  the air for 63% of its cycle and lifts the body 24 cm a step, and its walk is a 0.7 m/s stroll with a high heel kick.
  The bake script rebuilds each gait for the speed the game moves at (cadence, time on the ground, airborne lift, stride
  length, hip travel, arm swing); what it changes and why is described at the top of that script, and `/lab` shows the
  source, the plain retarget and the game clip side by side.

| Clip in the game | Source file | Used for |
| --- | --- | --- |
| `idle`, `walk`, `sprint` | `idle-a`, `walk`, `sprint` | Unarmed standing, walking (1.5 m/s) and sprinting (7.4 m/s); sprint legs when armed |
| `jog`, `run` | `jog` (built twice: for 2.8 m/s and for 5 m/s) | Unarmed jogging and running, and the legs under the rifle torso above 3 m/s |
| `crouchIdle`, `crouchWalk` | `crouch-idle`, `crouch-walk` | Crouch and crouch-walk (replaces the hand-made crouch pose) |
| `air`, `fall` | `jump-air`, `freefall` | Jumping / falling, and the drop at the start of a match |
| `rifleIdle`, `rifleWalk`, `rifleRun` | `rifle-idle`, `rifle-walk`, `rifle-run` | Whole body while carrying a weapon: standing, walking (1.5 m/s), moving while aiming (2.6 m/s); upper body at higher speeds |
| `rifleFire` (first frame) | `rifle-fire` | Shouldered aiming pose |
| `rifleReload` | `rifle-reload` | Reload (the left hand's magazine change is done with IK on the weapon model) |
| `swim`, `tread` | `swim-fwd`, `swim-idle` | Swimming |
| `drive` | `driving` | Seated in the Toyota |

Not available as CC0 anywhere I could find, and therefore done in code: a rifle-carrying run at 5 m/s and above (the
run / sprint legs are used under the rifle torso), run-speed strafing and back-pedalling (the legs run along the
direction of travel, or step backwards, while the torso turns to the aim), aim-up / aim-down poses (the spine pitches
and the barrel is lined up with the camera), and crouching with a rifle (crouch legs under the rifle upper body).
The same pack also has `walk-relaxed`, `walk-backwards`, `strafe-left/right`, `consume` and `pick-up` clips; the relaxed
walk was tried for pass 4 and rejected (it glides with both knees bent and has no heel lift).

## Textures — ambientCG (CC0 1.0 Universal, public domain)

All sets are the 1K-JPG downloads, re-encoded to 1024×1024 (`color.jpg`, `normal.jpg` OpenGL, `rough.jpg`).
Reproduce with `node scripts/fetch-textures.mjs`.

| Folder in `public/textures/` | ambientCG asset | Page |
| --- | --- | --- |
| `asphalt` | Asphalt031 | https://ambientcg.com/a/Asphalt031 |
| `paving` | PavingStones128 | https://ambientcg.com/a/PavingStones128 |
| `concrete` | Concrete046 | https://ambientcg.com/a/Concrete046 |
| `brick` | Bricks101 | https://ambientcg.com/a/Bricks101 |
| `plaster` | Plaster001 | https://ambientcg.com/a/Plaster001 |
| `metal_plates` | MetalPlates001 | https://ambientcg.com/a/MetalPlates001 |
| `corrugated` | CorrugatedSteel005 | https://ambientcg.com/a/CorrugatedSteel005 |
| `wood_planks` | Planks040 | https://ambientcg.com/a/Planks040 |
| `tiles` | Tiles107 | https://ambientcg.com/a/Tiles107 |
| `marble` | Marble012 | https://ambientcg.com/a/Marble012 |
| `grass` | Grass004 | https://ambientcg.com/a/Grass004 |
| `rust` | PaintedMetal012 | https://ambientcg.com/a/PaintedMetal012 |
| `fabric` | Fabric066 | https://ambientcg.com/a/Fabric066 |
| `rock` | Rock030 | https://ambientcg.com/a/Rock030 |

## Made for this game (no external assets)

- All buildings, props, street furniture, weapons, loot, backpacks, healing items (models and icons), bot armor, sky,
  water, rain, zone wall and effects are generated in code.
- All sound effects, ambience and music are synthesized at runtime with the Web Audio API (`src/audio/`). No audio files.
- HUD and menus use system fonts only.

## Open-source libraries (npm)

| Library | License | Use |
| --- | --- | --- |
| three | MIT | Rendering |
| @dimforge/rapier3d-compat | Apache-2.0 | Physics: character controller, vehicle controller, raycasts |
| postprocessing | Zlib | Bloom and the colour-grade pass |
| vite, typescript, playwright, pngjs | MIT / Apache-2.0 | Build and test tooling only |

No paid APIs or generation services were used.
