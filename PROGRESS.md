# Darb Royale — progress log

Re-read this file whenever work resumes.

## Intent and constraints (from the brief)

- Original browser battle royale on Darb Island. One ~250 m district, 6–8 enterable project buildings,
  streets, cover, waterfront. Player drops unarmed, loots, fights 12 bots, zone shrinks to a random building.
- Night, dark green palette, gold light. Energy weapons, no blood, eliminations dissolve into gold light.
- Rapier for everything: character controller on foot, vehicle controller for the car (a Toyota until pass 5, the
  owner's Skoda Octavia RS since), shots are physics raycasts.
- Every wall/prop gets a collider generated from its mesh at load. Automated wall test must pass after every phase.
- Only the user's two models (character + Toyota, plus the character animation file) and CC0 assets. No paid APIs.
- No code copied from MyPortfolio. Only model/animation files were copied.
- Unattended single run: no questions, finish all 8 phases, then the stretch list.

## Decisions

- Stack: Vite + TypeScript + three 0.187 + @dimforge/rapier3d-compat 0.21 + pmndrs `postprocessing`.
- Dev server: http://127.0.0.1:5188 (`npm run dev`). Production preview: http://127.0.0.1:4188.
- Player model: `public/models/character.glb` (copied from MyPortfolio `owner.glb`, 52-bone rig, no clips inside).
- Animations: `public/models/character-anims.bin` (copied `visitor-anims.bin`). Custom "VANM" container, decoded by
  our own loader (`src/entities/vanm.ts`), format reverse-engineered from the bytes:
  `VANM` + u16 version + u16 pad + u32 jsonLen + JSON {bones[18], clips[{name,fps,frames,meta,curves}]},
  then for every clip `frames × 57 int16` (hip xyz /4096 m, then 18 quats as smallest-three:
  a=(va<<1)|bit0, b=(vb<<1)|bit1, c=vc, scale 0.7071/16383, dropped index = bit0|bit1<<1),
  then 4-byte align, then float32 root-motion curves. Hip height retargeted ×(0.9856/0.9129) for the owner rig.
- No crouch/aim/strafe clips exist, so crouch = hip drop + leg IK, aiming = spine twist + two-bone arm IK onto the weapon.
- Bots reuse the character rig (animations fit) but wear procedural masked helmets/armor with per-bot accent light.
- Car (pass 5): `octavia-lod0/1/2.glb`, built by `node scripts/build-car.mjs` from `car-source/`. The Toyota files and
  every mention of it in the game are gone; the Toyota notes further down this log are history.
- No generation API keys are set (and paid APIs are forbidden), so art is procedural + CC0 PBR textures.
- Collision test compares the render meshes (three.js raycasts) against the physics world, so a wall with a
  missing collider is caught, not just tunnelling.

## Phases

- [x] 1. Movement, both cameras, collision, wall test passing (verified: `npm run test:walls` PASS, scripted play run 5.0 / sprint 7.4 m/s, jump apex 1.2 m, vault, crouch, swim, FP/TP)
- [x] 2. Weapons, looting, shooting feel (verified: `tests/p2-play.mjs` picks up/fires/reloads/heals/opens cache; wall test PASS through `Game.fireRay`)
- [x] 3. Bots and full match loop (verified: `tests/match-sim.mjs` bot-only matches end with one survivor in 3–5 min, kills spread out, mostly weapon kills; `tests/real-input.mjs` real mouse+keyboard menu→drop→play→pause→death→restart (18 ms); wall test PASS)
- [x] 4. District: all 8 bespoke buildings (p1–p8) PASS building-check (collision + bot nav), lit signs from projects.ts, rain/mist, plaza beacon landmark, warmer lamps
- [x] 5. HUD, menus, audio — built; `tests/audio-test.mjs` PASS (context running, all four buses carry signal, 29 distinct sounds triggered in a match, master peak 0.77). Big map on M wired. Still to do: capture set for HUD states once all buildings are in.
- [x] 6. Toyota: enter, exit, drive, collide (verified: `node tests/drive-test.mjs` PASS — 0-50 km/h 2.6 s, top ~85, brakes 83→0 in 22 m, turns, reverses, exits; wall test drive probes: 1486 runs / 10.6 km flat out at every building and prop, PASS)
- [x] 7. Visual polish pass (scorecard in `artifacts/final-evidence.md`: every category >= 2, self-scored average 2.2)
- [x] 8. Performance pass (`tests/perf-test.mjs`: 60 fps locked in drop/street/brawl/interior/driving at 1x and at a 2268x1473 retina canvas; 160-350 fps with vsync off on this M5 Pro)
- [x] Stretch (done early while workers build): bot variety = 4 personas × skill spread (done in phase 3); more weapons = Needle SMG + Sunburst Launcher enabled in loot (`tests/weapons-test.mjs` PASS, 5 weapons); destructible props = crates/barrels/pallets break and are restored on restart; final-kill replay = `src/game/replay.ts` (`tests/replay-test.mjs` PASS); gamepad = `tests/gamepad-test.mjs` PASS with a simulated pad (never tried with a physical controller)

## Current status

Phases 1–3 and 6 done. Phase 4 in progress. Session restarted 2026-11-12 05:49 (dev server had to be restarted: `npm run dev` in background). Buildings p1, p2, p5, p6 exist and PASS building-check. Two NEW workers (started 05:55) are authoring p3+p4 and p7+p8; brief now lives in `docs/building-brief.md`. Rain/mist done (`src/world/weather.ts`).

## User feedback during the run (2026-11-11 evening)

- "replace the crouch animation with one you make ... it's so bad" → done: `CharacterRig.applyCrouch` is a fully
  procedural crouch pose + IK stepping gait (the portfolio clip set never had a crouch; the old one was my hip-drop).
- "improve the moving ... it keeps moving and freezing in place" → real bug, fixed in `Motor.step`: on the ground the
  capsule is no longer pressed down each step (that made Rapier's controller return blocked/zero moves ~1/3 of steps).
  Now: no downward velocity while grounded, controller snap disabled, a narrow ball probe + capsule-limited follow keeps
  the feet down, and walls only remove the velocity component pointing into them. `node tests/smoothness-test.mjs`
  samples every physics step and fails on stalls. Keep that test green.

## Findings worth remembering

- Rapier kinematic bodies: `setNextKinematicTranslation` from the previous step overrides a later `setTranslation`.
  `Motor.teleport` sets both plus the collider translation.
- Rapier's character controller can, in degenerate contacts (capsule exactly over the centre of a huge cuboid),
  snap ~0.18 m INTO the surface. `Motor.step` has a safety net: if the result overlaps level geometry it redoes the
  move without snap/autostep, else stays put. The wall test reports how often it triggers.
- Kit rule: a part flagged `solid:false` only skips its collider when it is <= 3.5 cm thin (paint, glow strips).
  Anything thicker gets a collider, otherwise shots graze past trims (found by the wall test).
- Shots/camera/LOS filters must include the BOUNDARY group or the containment field is see/shoot-through.
- Headless Chromium uses the real GPU here (`--use-angle=metal`, Apple M5 Pro), so fps numbers from tests are real.
- Test tooling: `tests/shot.mjs` (screenshots, `SHOTS` env for sequences, `look()/free()` helper cameras),
  `tests/eval.mjs` (evaluate JS in the game), `tests/p1-play.mjs` (scripted movement), `tests/wall-test.mjs`.
  Scripted input: `game.input.script = {...}` (held) and `game.input.scriptOnce = {...}` (one frame).

- GLSL `pow(x, n)` with x slightly negative (interpolated UVs) gives NaN, and one NaN pixel blacks out the whole
  frame through the bloom mip chain. Always clamp the base. (Cost an hour in phase 2.)
- Third-person shots: crosshair ray finds the aim point, the damaging ray goes from the character's eye to it.
- The clip set has no aim/crouch poses: weapon hold = two-bone arm IK + wrist orientation (`HAND_GRIP_Q`).
- Visual debt noted for phases 4/7: scene too uniformly green, lamps need warmer/stronger pools, buildings are
  placeholders, FP weapon model chunky, sandbox targets are plain clones of the player.

- Nav grid (`src/game/nav.ts`, 1.25 m cells from physics) must probe ground from y=2.3, not from above door lintels,
  or doorways read as blocked. Cells not connected to the street network are dropped (bots never get sent there).
- Bots: out-of-ammo counts as unarmed; unreachable loot/caches are blacklisted per bot; opening 34 s of a match bots only
  react to threats within 16 m (stops a first-minute massacre); landing spots use farthest-point sampling.
- Pointer lock does not work in Playwright's headless shell; `launch({ fullBrowser: true })` (channel chromium) does.
- Test states for captures: `__THREE_GAME_TEST_HOOKS__.setState('menu'|'drop'|'active-play'|'combat'|'late-zone'|'victory'|'defeat'|'sandbox')`.
  `game.fastForward(seconds)` simulates without rendering. `?only=N` builds a single building; `?sandbox` = firing range.
- Building authoring: each project building is `src/world/buildings/pN.ts` exporting `build` (loaded with import.meta.glob,
  falls back to the placeholder). `node tests/building-check.mjs N` = collision suite + bot-nav audit + 6 screenshots.
  Entrance side is local +Z; rotations in `BUILDING_ROT`. Signs are generated from `src/config/projects.ts`.
- Toyota (`src/entities/vehicle.ts`): model is Z-up centimetres nose -Y → converted to metres, Y-up, nose -Z at load;
  wheels are split out of the merged meshes by a cylinder test so they spin/steer; chassis collider = convex hull of the
  body vertices (clamped to 0.19 m clearance); Rapier DynamicRayCastVehicleController with forward axis Z (index 2),
  forward thrust = negative engine force. Character capsules do NOT collide with the car in the solver (kinematic capsule
  would stop it dead); run-overs are handled in `Vehicle.fixed`. Bots' LOS ignores the car the target sits in.
- Drive probes live in `src/test/driveSuite.ts` (20 pooled test cars, TESTER group).
- The wall test now starts "inside → out" probes on every floor level it can find (roof, mezzanines, ground).

## Delegated work

- CC0 textures: done, 14 ambientCG sets in `public/textures`, credits in `artifacts/texture-credits.md`.
- Buildings: p1,p2,p5,p6 done by earlier workers (they died twice on API errors). p3+p4 and p7+p8 with two new workers.
  If a worker dies again, check which files exist/pass with `node tests/building-check.mjs N --no-shots` and re-spawn only for
  the missing ones (or write them myself). When they report: run
  `building-check` for all 8 myself, look at the screenshots, run full wall test + match sim, then critique/polish.
- Synth audio engine: done, `src/audio/` (54 SFX, beds, generative music). Numerically checked only, not listened to.

## Test suite (all in `tests/`, dev server must be running)

Also: autoplay (autoplayer plays whole matches through real intents), perf-test [quality] [--uncapped],
`node scripts/inspect-threejs-canvas.mjs --manifest artifacts/evidence.json --url http://127.0.0.1:5188 --seed 42`.
Tests block Vite's HMR websocket (workers editing files used to reload pages mid-test). `window.__DARB__.api` exposes
modules to tests so they also run against the production preview (http://127.0.0.1:4188, `npm run build && npm run preview`).

wall-test (collision, `--self-check`), smoothness-test, drive-test, weapons-test, gamepad-test, audio-test, replay-test,
real-input (full Chromium), match-sim N seed, building-check N, p1-play / p2-play (older scripted plays; p1 needs `?sandbox`).

## PASS 2 — "my world" (started 2026-11-12 ~09:30): real projects replace the placeholders

Baseline committed on branch `my-world`, tag `v1-placeholders` (undo this pass: `git restore . && git clean -fd` or
checkout the tag). Nothing from this pass is committed yet (user only asked for the baseline commit).

User's rules: 8 buildings in order Darb City, YellowShifts, Darb Kinton, Darb Juryoku, Darb Ki, Darb Budokai (rooms:
Darb Capsule, Darb Genki), Darb Sennin, Darb Scouter. NOTHING from BudgetPal, Darb REST, Caramel, Raghad Beauty, Ludo,
StabilityTracker, lzbedat3 (incl. MyPortfolio media: `media/darb-rest`, `media/caramel`, `media/lite/caramel`,
`media/lite/raghad-beauty`, `brand/budgetpal`, `media/darb/screens` (shows products), Darb-City `showroom/` and its
`business-*-narrow` screens which show Caramel). No questions; report design choices + which projects lacked material.

Done so far:
- `src/config/projects.ts` = single source (names, taglines, plaque text, role, status line, accents, streets, cache, image paths).
- `scripts/build-project-art.mjs` renders all images into `public/projects/<id>/` (logo, sign, plaque, billboard, poster,
  banner, screens, art) from the user's folders with Playwright. Designed-from-README visuals: Kinton/Ki/Capsule/Genki
  screen-1, Scouter mark + screen-3 (its favicon and two screenshots show a starred orb = third-party franchise item,
  deliberately not used). `scripts/contact-sheet.mjs` for reviewing images.
- `src/world/brand.ts` (display/screen/plaque/poster/mural/logoPlate/accentStrip/neonBar/paintMat/liveMapMat/globeMat/
  mirrorMat), `src/world/districtFx.ts` (beams, radar sweep, beacons from `draft.effects`), buildings load by project id
  (`src/world/buildings/<id>.ts`), `BUILDING_ROT`, signs use the real sign image, `carSpawn` in drafts.
- Layout: Darb City = centre lot (lot 4), plaza moved to SW lot (lot 6), PROJECT_LOTS reordered. Old p4 (market) and p6
  (boathouse) deleted (in git history).
- Accents chosen: city gold, YellowShifts yellow/crimson (brand), Kinton cyan (invented), Juryoku violet (invented),
  Ki ember/mint (brand), Budokai red/gold (its tokens), Capsule green/orange, Genki warm white, Sennin ivory, Scouter phosphor/amber.

In flight: worker A reshapes darb-juryoku, darb-budokai, darb-sennin; worker B reshapes darb-kinton, darb-ki
(brief: `docs/reshape-brief.md`). Lead writes yellowshifts.ts (new fuel station, car spawn), darb-scouter.ts (new radar
tower), darb-city.ts (add tall tower + live map to old glass HQ).

Lead done since: yellowshifts.ts (fuel station, PASS, car parks under the canopy via `carSpawn`), darb-scouter.ts (radar
tower, PASS), darb-city.ts (44 m tower + live maps + real screens, PASS, 475 parts), `src/world/dressing.ts` (10
billboards, 10 street gantries, corner signposts, promenade/pier signs, walk of projects in the plaza, painted road names,
lamp banners, lamps tinted to the nearest project's accent), game text (locationName uses streets/plaza/buildings, kill
feed shows the place, caches named + coloured + fixed gilded weapon per project, menu list, minimap colours + names),
sandbox + tests moved to `game.clearLane()`; legacy p1-play/p2-play removed.

Session 4 (2026-11-12 15:27, after another usage-limit stop):
- User feedback mid-pass: "do not show the map of darb city like this but the identity" → tower faces now carry a designed
  Darb identity panel (`art.jpg`: mark, Darb · درب · דרב, promise); the interior live map is redrawn in Darb's green/gold
  (`screen-1`, pins = CITY_PLACES in the art script / CITY_PINS in darb-city.ts); light map screenshots are no longer used.
- Motor: engine auto-step removed; `Motor.tryStep` (capsule sweeps up/forward/down + ray check that the ledge tops out
  within step height) handles kerbs/plinths, also when approached at an angle. Wall test + smoothness test PASS again.
- Wall test start points must fit the FULL capsule (probes dropped into palm fronds started out penetrating).
- Buildings: darb-kinton, darb-juryoku, darb-budokai reshaped by workers and PASS. Workers resumed at 15:30 for
  darb-sennin (worker A) and darb-ki (worker B). If they die again: write those two myself from `docs/reshape-brief.md`.

PASS 2 COMPLETE (2026-11-12 ~16:20). All 8 buildings reshaped (workers finished Sennin + Ki). `npm test` all green,
`tests/project-shots.mjs` PASS (each building shows only its own project's images; only the 10 allowed project folders
appear anywhere; shots in `artifacts/shots/final/`), perf 60 fps at 1x and retina, production build tested on :4188.
Image panels are matte (glossy ones glared). Not committed: pass 2 sits uncommitted on branch `my-world` on top of tag
`v1-placeholders` (user only asked for the baseline commit). Final report delivered.

## Status: complete (2026-11-12 ~08:50)

`npm test` all green on the finished district; evidence pass-2 captured and checked; production build tested through the
preview server (real-input, edge-cases, smoothness, drive, weapons, wall test, perf). Final report delivered.
Not done / open: nothing committed to git; audio never listened to by a person; gamepad only simulated; independent code
review never completed (usage limits) and was replaced by `tests/edge-cases.mjs`; project names are still placeholders
(user asked whether they were from their GitHub — they are not; offered to fill them in).

## Pass 3 — five problems from the owner's hand playtest (started 2026-11-14)

Order fixed by the owner: 1 black spots, 2 weapon in hands, 3 animation set, 4 Toyota wheels, 5 death camera.
One commit per problem. Verification by frame sequences, not stills; `/lab` page for the owner to judge motion.

### 1. Flickering black spots — FIXED
- Symptom reproduced: a black block covering up to half the screen for exactly one frame, about once every 500 frames
  at retina resolution (never seen at device-pixel-ratio 1, which is why earlier test runs missed it).
- Chain of cause: stair / extruded profiles with collinear corners are triangulated into zero-area triangles; three.js
  gives those zero-length normals; 4x MSAA occasionally catches one as a sliver; `normalize(vec3(0))` in the standard
  shader is NaN; the hemisphere-light term (the only lighting term without a clamp) carries it into the HDR buffer;
  the bloom mip chain spreads one NaN texel over the coarsest mip, i.e. a block hundreds of pixels wide.
- Bisect notes: MSAA 0 or 2 = gone, flat shading on that mesh = gone, hiding the hemisphere light = gone (program
  changes), bloom intensity 0 = NOT gone (NaN * 0 is still NaN). Centroid interpolation of the normal did not help
  (the vertex normals themselves were zero) and was reverted.
- Fix: `repairDegenerateNormals` in `src/world/kit.ts`, called from the kit's geometry intake (`normalise`). The
  degenerate triangles stay (no T-junctions) and take the normal of the face they lie in. 5 building meshes were affected.
- Test: `node tests/flicker-test.mjs` (in `npm test`). Records 2,160 consecutive frames at retina resolution in six
  scenes and checks (1) frames for a solid black block that is lit before and after, (2) the HDR buffer for NaN/Inf
  texels, (3) all scene geometry for zero-length normals. A self-check injects a zero-normal quad for one frame and
  requires 1 and 2 to catch it. Verified to FAIL on the pre-fix code (sweep scene, frame 437) and PASS after.
  `--off=bloom,msaa,...` switches features off for bisecting; `--save` keeps every frame.
- A dark pillar sliding past the third-person camera in one frame makes a ~40 px black strip; that is real geometry
  and the test's minimum block size (80 px of 960) is set above it on purpose.

### 2. Weapon not attached to the hands — FIXED
- Cause: the weapon model lived in world space and was placed from the CHEST every frame; the arms were then posed
  towards it. Nothing tied it to a hand, so it floated rigidly in front of the torso whatever the arms did.
- Now: `CharacterRig.weaponMount` is a child of the `HandR` bone (seated so the grip sits in the palm, using the
  rig's own `extras.rig.grip` point). `poseWeapon` (1) works out the wanted weapon pose, (2) steers the right hand
  there with two-bone IK — the weapon follows the hand because it is its child, (3) puts the left palm on the weapon's
  fore-end with two-bone IK. `reachAssist` slides a shoulder forward when a target is beyond arm's length (this rig has
  no clavicles); without it the left hand was up to 28 cm short in first person.
- `tests/weapon-attach-test.mjs` (in `npm test`): idle, walk, run, sprint, crouch, crouch-walk, jump, aim, aim-walk,
  reload × third/first person, 100 frames each, measured from the bones: parent is HandR, palm-to-grip < 2 mm,
  left palm-to-fore-end < 30 mm, first-person barrel within 1.5° of the crosshair.
- `/lab` (animation lab): `src/lab/lab.ts`. The real game runs on a lit, gridded floor at x=600 (outside the district):
  state buttons, weapon picker, move direction, slow motion / pause / frame step, orbit and first-person camera, aim
  pitch, Toyota patterns. Scriptable for tests through `window.__DARB__.lab` (`setState`, `setWeapon`, `setView`, ...).
  `tests/filmstrip.mjs` records consecutive frames of any scripted scene into one contact sheet (`artifacts/strips/`).
- Seen while verifying, for problem 3: first-person + crouch-walk shows the inside of the collar (hand-made crouch pose).

### 3. Character animation — REPLACED with a CC0 shooter set
- Set: Mesh2Motion human animations (CC0; many originate from Quaternius' Universal Animation Library). Details and
  licence quote in CREDITS.md. Source GLBs in `tools/anim-src/mesh2motion/`; `scripts/bake-anims.mjs` retargets them
  (world-space delta retarget onto a T-pose-aligned reference of our skeleton) into `public/models/shooter-anims.bin`
  (`src/entities/danm.ts` loads it; every clip is split into a legs half and a torso half).
- `visitor-anims.bin`, `src/entities/vanm.ts` and the procedural `applyCrouch` are gone.
- `CharacterRig.update` now: (1) hips heading (legs follow travel; armed + moving more than ~100° off the aim = face the
  other way and step backwards, with hysteresis); (2) legs = stride-matched blend idle/walk/run/sprint or
  crouchIdle/crouchWalk, cycle time = stride of the clips on screen / ground speed; torso = same clips unarmed, rifle
  set armed; shouldered pose and reload laid over by aim amount / reload progress; weights follow a critically damped
  spring; (3) spine turns + pitches to the aim, head looks along it, barrel lined up exactly by chest + right shoulder;
  (4) left hand IK on the weapon (fore-end, or the magazine during reload).
- three.js gotcha: `PropertyMixer.apply` skips bones whose blended value did not change, so anything done to bones
  after the mixer ACCUMULATES on a static pose. `saveClean`/`restoreClean` put the clip pose back before each mixer run.
- First person: the body is slid so its head is at the camera (crouch clip leans the head 30 cm forward).
- Strides: authored root-motion distances × a per-clip correction measured with `node tests/animation-test.mjs
  --calibrate` (walk ×0.946, jog ×0.976, sprint ×0.92, crouch ×0.885). Each gait clip is used alone near its natural
  speed (time-scaled); blends only bridge the gaps, because half-and-half blends of run+sprint slid 14%.
- Decision: crouch speed lowered 2.3 → 1.5 m/s. The crouch-walk stride is 1.43 m; 2.3 m/s needed a 0.6 s cycle.
- Not in any CC0 set found (see CREDITS.md): run-speed strafes / back-pedal, aim up/down poses, crouch with rifle.
  The pack's walk-speed strafe/back clips (0.5–1 m/s) were dropped: the game's slowest armed speed is 2.6 m/s.
- `tests/animation-test.mjs` (in `npm test`): planted-foot slide in 14 moving cases (median must be < 12% of body
  speed; measured 3–5%), and pose pops across state changes (largest single-frame change of course < 9 cm).

### 4. The Toyota has no tires — FIXED
- Model inspection (`toyota-high.glb`, `toyota-low.glb`): the wheels ARE in the files. `Object_59` (material literally
  named `material`, 8,064 triangles) holds all four wheels, and the loader already split it per wheel. But the files
  carry no colours or textures: every one of the 17 materials is plain white (`baseColorFactor ≈ [1,1,1]`). The loader
  recoloured paint, chrome, glass and interior only, and that wheel mesh is tyre AND alloy face in one material. So
  each wheel rendered as one flat white disc = "no tyres".
- Fix in `loadCarModel` (`src/entities/vehicle.ts`): the wheel mesh is split by radius into tyre (rubber material) and
  alloy; the tyre starts at the smallest radius from which the mesh spans the wheel's full width (18.5 cm of the
  22 cm wheel). `black`, `brakedisk`, `mirror` materials also get real looks (window trim was white too).
- Binding: each wheel holder now follows ITS physics wheel from Rapier's vehicle controller — `wheelRotation(i)` for
  the roll (was: one shared angle from the car's speed, so inner and outer wheels turned alike), `wheelSteering(i)`,
  `wheelSuspensionLength(i)` — sampled after every physics step and interpolated for rendering.
- `tests/wheels-test.mjs` (in `npm test`): model (tyre + alloy on all four, both LODs, radius = physics radius),
  picture (side-on render: dark tyre ring, lighter rim), spin (model roll = physics roll, roll × radius = ground
  covered within 8%, inner ≠ outer in a circle), steering (front = physics angle, rear straight), suspension.
- The wheels are small for the body (44 cm outer diameter); that is the model's own geometry and is left as is.

### 5. Death camera shows me driving in the air — FIXED (three causes)
- Reproduced with `artifacts/strips/p5-car-blown.jpg`: the car is destroyed under the player, the player is killed on
  foot a second later, and the replay shows them in the driving pose gliding down the street with no car.
  1. `Replay.update` restored the car's recorded transform only `if (v && !v.destroyed)`, and a destroyed car's model
     is hidden. Every combatant IS restored from the recording, so a driver recorded in the seat was drawn seated with
     nothing under them. Now the car's visibility is recorded per frame (`CAR_STRIDE` 8) and restored with its
     (interpolated) transform, seated combatants are put on the replayed car's seat, and `finish()` puts the car back
     to its present state. Getting in/out is a cut (`rig.snap`), as it is live.
  2. Reverse case: a driver killed at the wheel was `eject`ed (teleported to stand beside the car, or onto its roof)
     while dissolving. `Vehicle.releaseDead` now hands the car back but keeps the body as `corpse` in the seat for
     1.3 s; the car brakes to a stop. Eject's last resort is the ground, not the roof, when the car no longer exists.
  3. Found on the way: any elimination in the 1.7 s between the player's death and the replay replaced `lastKill`, so
     the "final elimination" replay could be about two bots somewhere else. The player's own death is now kept.
- `tests/death-cam-test.mjs` (in `npm test`): on-foot / car-destroyed / in-car, every frame from the kill to the end
  of the replay: seated pose ⇒ car visible and body within 25 cm of its seat; on foot ⇒ within 30 cm of the ground;
  replay subject is the player even though a rival is eliminated right after. Fails on the pre-fix code.

### Pass 3 status
All five done and committed one by one. `npm test` = 16 tests, all green. Lab: http://127.0.0.1:5188/lab
Open / not done: see the final report (no CC0 run-speed strafe or aim-offset clips exist; wheels are small because the
model's are; replay does not spin the wheels; nothing in this pass was judged by a person yet).

## Pass 4 (started 2026-11-14 evening) — A: human walk and run, B: backpacks and healing items

Owner's rules for this pass: no questions; verify motion from frame sequences; servers and long commands in the
background; commit after each part; end with the /lab address, what was wrong, before/after numbers, what is not fixed.

### A. Walking and running — REBUILT (bake + runtime)
What was wrong (measured with `node tests/gait-measure.mjs before --no-check`, strips `artifacts/strips/gait-before-*`):
- "Walk" (2.6 m/s, lab button / half stick / aiming): head bob 14.5 cm, 1.75 m steps at 89 steps/min, both feet off the
  floor 76% of the time. Cause: the pack's walk clip is a 0.7 m/s stroll, so at 2.6 m/s the legs were a 45/55 MIX of
  that stroll and the jog. Run (5 m/s): head bob 24 cm, 2.63 m steps at 114/min, airborne 83%. Cause: the source jog
  itself (`jog.glb`): 0.58 s per step, feet on the floor 18% of the cycle each, hips travel 24 cm. Sprint 13.5 cm.
- Retarget faults found by the frame-by-frame comparison (`node tests/retarget-compare.mjs --old=./artifacts/lab/old-anims.bin`
  after `git show 8f1694d:public/models/shooter-anims.bin > artifacts/lab/old-anims.bin`): hip translation used the
  pelvis bone's origin scaled by the ratio of the origins' heights (1.075); the two rigs put that origin in different
  places, the leg-length ratio is 1.010. Up-down hip travel came out 4-6% too big, side-to-side 13%. Feet were never
  placed (rotations only): ankles up to 6 cm off the source position, knees up to 17 degrees. Elbows and upper arms
  matched the source (within 1.6 degrees); the jogging look of the walk's arms was the jog clip in the mix.
- Movement snapped: full speed in 0.07-0.15 s, stop in 0.08-0.2 s (accel 52 / decel 44 m/s^2).

What exists now:
- `scripts/bake-anims.mjs` (rewritten). Retarget: hip JOINT midpoint scaled by leg length; ankles placed by leg IK
  (height from the sole's clearance so planted is planted on our flatter foot). Gait shaping per clip (table `CLIPS`):
  re-timed to a human cadence, in-cycle re-timing so each foot is down a human share of the cycle (`stance`), airborne
  lift scaled by (flight time ratio)^2, hip travel limited (`bob`), walk hips vault over the planted leg (`vault`),
  swing-foot carry / toe tilt / elbow bend / arm swing / spine rocking scales. Planting: through each stance the
  CARRYING POINT of the sole (heel on landing, ball once the heel lifts) is made stationary on a floor moving at the
  clip's speed (zero slide by construction); the swing's fore-aft path is then re-solved for least acceleration with
  the stance frames fixed (`swingStiff`), which took the sharpest ankle turn from 8.7 to 3.8 cm/frame^2 (run).
  Writes `shooter-anims.bin` (game) and `shooter-anims-raw.bin` (plain, for the lab). `--report` prints source and
  result measurements; `artifacts/gait/bake-report.json`.
- Gaits (`CharacterRig.legMix`): exactly ONE gait clip on the legs at a steady speed, switched with hysteresis and only
  at a touch-down, cross-faded over ~0.25 s. Unarmed: walk < 2.1 m/s < jog < 3.9 < run < 6.4 < sprint. Armed:
  rifleWalk < 2.1 < rifleRun < 3.4 < the run / sprint legs under the rifle torso. Clips are built for 1.5 / 2.8 / 5.0 /
  7.4 m/s (rifle 1.5 / 2.6); in between, cadence and stride length both follow the speed (`strideWarp`).
  `plantFeet` holds the carrying point of a planted foot on its world spot with `solveLegInPlace` (ik.ts): taken hold
  of with limited acceleration (`PLANT_GRIP`), let go like a damped spring that keeps its speed (`PLANT_RELEASE`).
- `MOVE.walk` stays 2.6 m/s (aim-and-move = rifle jog). A walking pace (1.5 m/s) is the lab's Walk button / a third of
  the stick. `MOVE.accelGround` 52 -> 26, `decelGround` 44 -> 30.
- Lab: "Compare with the source animation" (`src/lab/compare.ts`): source skeleton, plain retarget, game clip, same
  moment, overlay, per-frame measurements; `lab.setCompare(clip, otherClipFileUrl?)`, `lab.compare.report()`.
- Tests: `tests/gait-measure.mjs <label>` (in `npm test`; head bob, stride, cadence, slide, airborne, arms, start/stop,
  with limits), `tests/animation-test.mjs` (24 cases incl. in-between speeds; planted = lower of heel and ball within
  1 cm of the floor, slide measured at that point; `--trace` prints the frames around the sharpest change),
  `tests/retarget-compare.mjs`.
- After (same measure): walk 1.5 m/s head bob 3.9 cm, 0.69 m steps, 131/min, airborne 0%, slide 0.1 cm; run 5 m/s 6.5 cm,
  1.75 m, 171/min, airborne 33% (sole lift 6 cm), slide 0.1 cm; sprint 7.4 cm, 2.04 m, 218/min. Start 0.20 s, stop
  0.18 s from a run.

Findings worth remembering:
- The pack's `walk-relaxed` looks better on paper (1.6 cm bob, straight knees) but glides with both knees bent and never
  lifts the heel; with the hips raised it squats at mid-stance. Rejected; `walk` shaped instead.
- What is planted is the part of the sole that carries the foot (heel, then ball), not the ankle: with the ankle held,
  the toe slid ~7 cm back at every heel-off; with only the ball held, the heel slid on a heel-first landing.
- A warp or scale that depends on a blend weight must fade with that weight, or it pops when the weight snaps to 0.
- Never mix gait clips by speed: joint angles average, feet do not. The mixed foot slides and dips under the floor,
  even for two builds of the same source. Switch gaits (hysteresis, at a touch-down) and warp one clip to the speed.
- Relaxing a swing path towards its running average undoes the reach-and-sweep before touch-down (the corner moves
  INTO the landing frame). Re-solving it (min acceleration, stance fixed) is what works.
- At lock and at release the foot must keep its velocity; stopping it dead or dropping the hold shows as a 12-15 cm
  one-frame kink whenever the clip does not suit the speed (every change of gait).
- three's mixer + 24 fps keys played 2x faster = visible one-frame corners in fast feet; smooth the swing targets.
- The lab comparison must interpolate the loop's dropped closing frame, or the source lags a frame at the wrap.
- Strict "ankle and toe within 3 cm of lowest" finds no planted frames for a forefoot runner; use the toe joint.
- Not done: turning in place still slides the feet round (no turn clips used); stop does not finish the step, the legs
  blend to the idle pose over ~0.25 s; no CC0 rifle run at 5 m/s (rifle torso on run legs).

### B. Backpacks and healing items — BUILT (worker in a git worktree, rebased onto A, checked by me)
- Carry capacity in units: no pack 60, Lv1 "Sling pack" 100, Lv2 "Field pack" 150, Lv3 "Hauler pack" 210. Weights: pulse
  cell 0.2, arc shell 1, lance core 1.5, sunburst charge 4, bandage 3, first aid kit 8, med kit 14. Weapons, loaded
  magazines and worn armor weigh nothing. Numbers in `ITEMS` (`src/config/tuning.ts`); maths in `src/game/items.ts`.
  The limit is enforced in `LootSystem.take` (player and bots); `Combatant.giveItem` / `addAmmo` are direct grants.
- Packs: a better one is taken on walk-over and the old one is left in its place; equal or worse is never taken. Model
  is a group on the `Chest` bone (`Combatant.showPack`), built in `src/game/itemModels.ts`.
- Healing (replaces the mend gel everywhere): bandage 2.0 s, +15, never above 75; first aid kit 4.5 s, to exactly 75;
  med kit 7.0 s, to 100. Consumed only on completion. Movement x0.55 while using. Cancelled (item kept) by firing,
  sprinting, switching / picking up / dropping a weapon, entering the Toyota, elimination, pressing the key again.
  NOT cancelled by taking damage (a 7 s med kit would be unusable).
- Keys: 3 / 4 / 5 = bandage / first aid kit / med kit, Q or H = the one that suits the health, Tab or I = inventory
  (map is M only now). Pad: d-pad left / right / down, View = inventory, map moved to d-pad up.
- Inventory (Tab): backpack + used/total, both weapons, ammo by type, health with the 75 mark, the three items, armor;
  Use / Equip / Drop. The match keeps running and you can walk; pointer lock is released and re-taken without pausing.
- HUD: quick bar with counts and keys, backpack line, tick at 75 on the health bar, progress ring round the crosshair.
- Loot: `LOOT_TABLE` in `src/game/loot.ts`. Per match about 76 bandages, 20 first aid kits, 4 med kits (14 of 16 indoors
  or in caches over four layouts), packs 9.8 / 6.5 / 2.8 of Lv1 / 2 / 3. `MAX_DROPS` 260 -> 420.
- Bots: take pack upgrades and what fits; heal when unthreatened below 70 or behind cover; bandage near 75, kit below,
  med kit when safe and below 45; cancel and fight if an enemy is in plain sight with > 1.2 s left; drop everything on
  elimination (weapons, ammo, items, pack, armor plate).
- Use animation is procedural (`src/entities/itemUse.ts`, runs after `rig.update`; no baked clip), with a hand prop per
  item. `character.ts` was not touched by B.
- Lab: Backpack None / Level 1-3 and Use a healing item buttons (`lab.setPack`, `lab.useItem`).
- `tests/items-test.mjs` (in `npm test`): carry limits, each heal rule, use times, slow-down, every cancel case, quick
  keys, inventory by script and by real mouse + keyboard, bots picking up / using / being interrupted, an eliminated
  bot's whole inventory on the ground, two simulated matches, loot tallies.
- Seen in my own strips (`artifacts/strips/b-*.jpg`): pack sits on the back at all three levels in run, sprint and
  crouch; the shoulder strap stands a few cm proud as a hoop at a sprint lean. Bandage, kit and med kit read in third
  and first person; with a weapon the left hand works and the right keeps the gun; sprint cancels.
- Not done / not verified: sounds never listened to (only three of the new ones are asserted by the audio test);
  gamepad quick-use and inventory navigation untested; item use is not shown in the final-kill replay; bot
  thresholds and loot weights are first tuning. (The open inventory hides the vitals, quick bar and minimap it covers.)

### Pass 4 status
A and B done, one commit each. `npm test` = 18 tests, all green on the combined code (2026-11-15). Lab:
http://127.0.0.1:5188/lab (Compare with the source animation, Backpack, Use a healing item).

## Pass 5 (2026-11-15) - the Toyota is replaced by the owner's car, a 2014 Skoda Octavia RS

Owner's rules: read this file first, commit after each step, keep all tests passing, no questions, long commands in the
background, verify motion from frame sequences, end with the /lab address and a short report.

Mid-pass message from the owner (after playing it): "the car looks perfect ... but the license plate must be 40-588-53
not Darb and must be bold text (numbers)". That replaced the brief's "plates read DARB / do not copy the plate number".
The phone numbers on the plate frame are still not reproduced (the frame line reads DARB ROYALE - DARB CITY - DARB ISLAND).

### Source
- `car-source/skoda-octavia-rs-2014.original.glb` = the supplied file, byte for byte (sha256 c90955ef...; the model test
  checks it). 1,017,801 triangles, 164 meshes named after their MATERIAL (body05, gum12, chrome28...), millimetres, Z-up
  under a rotated root, nose -Y, 1.46x life size, no textures, LEFT-hand drive, has a simple cabin (5 seats, dash,
  steering wheel, tub). No author / license / URL anywhere in the file -> CREDITS says "license to be confirmed by Nour".
- The two photos (`car-source/*.png`) are git-ignored: they show the phone numbers on the plate frame. `/lab` uses
  `public/lab/octavia-photo.jpg`, the same photo with that strip blurred.

### 1 + 2. Model pipeline (`node scripts/build-car.mjs`, needs Blender; about 20 s)
- `scripts/car/build_octavia.py` (Blender): flatten, scale to 4.69 m, nose to glTF -Z, tyres on y = 0; table `T` gives
  every source mesh a part + material + triangle targets + the evidence it was identified by (rendered to
  `docs/octavia-model.md`); wheels found from the four meshes that touch the ground, every mesh inside a tyre's cylinder
  sorted into "spins" (centred on the axle) or "brake"; three levels written. Then gltf-transform: quantize + meshopt.
- Result: 91,486 / 20,860 / 3,708 triangles, 1.3 MB / 369 KB / 124 KB (source 36 MB). 112 / 41 / 28 primitives.
- Nodes (close-up): `octavia` > `body` (carries the lowering) > hood, roof, sunroof_glass, door_fl/fr/rl/rr, mirror_l/r,
  grille, grille_lower, splitter, bumper_front/rear, shell, boot, headlight_l/r, foglight_l/r, taillight_l/r,
  plate_front/rear, badge_front/rear, badge_rs, windows, trim, wipers, underbody, cabin, steering_wheel (pivot);
  `octavia` > wheel_fl/fr/rl/rr (pivot at the hub) > `<wheel>_spin`, `<wheel>_brake`. Far level also holds
  `collider_lower` / `collider_upper` (convex hulls, ~110 triangles each).
- Not in the source, added by the script: sunroof panel (cut out of the roof, tilted 4 degrees as in the photo),
  splitter, both plates, RS plaque on the grille, headliner (so the driver does not see carbon overhead).
- Rebuilt instead of decimated: tyres and brake discs (outline turned round the axle), grille slats (box bars).

Findings worth remembering:
- Blender's Data Transfer modifier did NOT carry custom normals onto the decimated meshes here (result identical to
  plain smooth shading: creases smeared, panels blotchy). `transfer_normals` does it by hand: nearest source triangles
  per vertex, each face picks the one facing its own way, barycentric corner normals.
- The exporter turns a pivot's Blender-local Z into glTF-local Y (steering column axis = local +Y in three).
- Blender renames a new material to `chrome.001` if the imported file already has `chrome`: source materials are
  renamed `src:*` first.
- Collapse decimation cannot thin out a drilled brake disc (hundreds of holes = islands) or tread blocks.
- gltf-transform skips UV quantization when UVs leave 0..1: carbon UVs are metres / 5.12 + 0.5.
- three.js (r163+) ignores `material.envMapIntensity` for `scene.environment`. A gloss black part mirrors the sky at
  full strength. `CarLook.setEnvironment` hands the scene's environment to each car material instead.

### 3. Look (`src/entities/carMaterials.ts`), matched against the photo in `/lab`
- paint 0x0a2890 metal 0.66 rough 0.34 + clearcoat (no flake map: the paint meshes have no UVs); carbon = generated 2x2 twill, 256 px tile =
  12 mm of cloth (3 mm tows), satin; gloss black mirror caps / trim; `grille_black`, `splitter_black`, `smoked_chrome`
  (headlight insides) are separate so each can be dulled on its own; black rims, red calipers.
- Lamps (`CarLook.levels`): off / parked / day / on, + brake, + reverse. Parts: lamp_drl (strip), lamp_head (projector),
  lamp_amber (corner), lamp_fog, lamp_tail (C-shaped guide), lamp_brake (LED row), lamp_reverse. `Vehicle.lightState()`:
  destroyed = off, empty = parked, driven = on; brake = foot brake or handbrake while moving; reverse = rolling back
  or reverse selected at a standstill.
- Plates: canvas texture, stroke-drawn condensed bold digits, 40-588-53, blue band "IL", on both plates.
- Ride height: body lowered until each arch overlaps its tyre by 12 mm: 43 mm front, 26 mm rear.

### 4. In the game (`src/entities/vehicle.ts`, `carModel.ts`)
- `CAR`: 1,390 kg, front-wheel drive, engine 7,400 N + 40% with boost (boost follows the throttle with lag), top
  26 m/s, brake 125, suspension rest 0.22 / stiffness 62 / travel 0.13, centre of mass 0.16 m ahead of the middle.
  Wheelbase 2.696 m, track 1.501 m, wheel radius 0.333 m come from the model.
- The hard points are set so that the car STANDING STILL sits exactly as modelled: the controller's spring force is
  stiffness x compression x chassis mass, so a wheel with weight share s settles g*s/stiffness short of free length.
- Collider = the two hulls from the model (body to the window line, cabin), floor clamped to 0.19 m. `CarBody.owns()` /
  `setEnabled()` replace direct use of `car.collider`.
- Three levels by camera distance (20/24 m, 58/66 m hysteresis). Wheel holder = steer + camber + suspension; inside it
  `wheelSpin[i]` rolls; the caliper hangs on the holder.
- Driver: `points.hip` found by probing the seat mesh under the steering wheel; rig leaned back 12 degrees and shifted
  so the hip joints land there; feet to the footwell and hands to the rim by two-bone IK (`Vehicle.seatRig`, also used
  by the replay). First person: eye height from the model, glass goes clear from inside, lamp glare hidden.
- Replay: `Vehicle.record` / `showRecorded` store and show wheel roll, steering, suspension and lamps per frame (the
  replay used to show a car gliding on still wheels).
- Engine sound (`CarEngine` in `src/audio/beds.ts`): turbo four - whistle + air rush with boost, diverter-valve burst
  when the throttle shuts on boost, exhaust crackle on an upshift, six-speed mapping.
- Crash damage: hp 440, smoke from the engine bay below 45%, darker below 20%.
- Exit spots are beside the driver's door first; entering is measured from the car's side, not its centre.

### Lab (`/lab`)
Turntable, Lights (as the car decides / off / parked / daytime / night, brake, reverse), Steering, Wheel spin, Detail
level, Light on the car (studio / daylight), Car camera (orbit / front as in the photo / side by side with the photo /
driver's seat). The photo camera was worked out from the photo: 0.73 m up, 4.3 m from the nose, 21.4 degrees (50 mm).
`node tests/car-shots.mjs` writes stills to `artifacts/shots/car/`.

### Tests added / changed
`tests/car-model-test.mjs` (no browser), `tests/car-lights-test.mjs`, `tests/wheels-test.mjs` (rewritten for
tyre / rim / brake and the spin holder), `tests/drive-test.mjs` (+ stands at the modelled ride height, two hulls).

### Measured (2026-11-15, Apple M5 Pro, headless Chromium on the real GPU)
- Triangles: source 1,017,801 -> 91,486 close-up / 20,860 middle / 3,708 far (+ 220 in the two collider hulls).
  Files: 35.6 MB -> 1.34 MB / 382 KB / 128 KB.
- Drive: 0-50 km/h 2.1 s (27 / 49 / 64 / 75 km/h after 1 / 2 / 3 / 4 s), top about 92; 79 -> 0 km/h in 22.4 m (the
  real car needs about 36 m from 100, which is the same deceleration); reverse 22 km/h; stands 4 mm off its modelled
  height. The drive test's sprint was cut from 7 s to 4.5 s: the faster car ran out of the 120 m clear lane and the old
  "braking distance" was a crash.
- Wall test: PASS; drive part 1,632 runs, 11.9 km flat out with the new hulls, car walked into and shot at.
- Performance (`tests/perf-test.mjs high`): 60 fps in all five scenarios at 1440x900 and at MacBook retina
  (2268x1473 canvas), driving included; with vsync off, driving runs at 169 fps on the retina canvas.
- `npm test` = 20 tests.

### Not done / not verified (pass 5)
- License of the model: unknown. The 36 MB source is committed; do not publish the repository before it is confirmed.
- Nobody has LISTENED to the engine (turbo whistle, valve, crackle): asserted by numbers only.
- Photo match is by eye in `/lab`: paint is a little brighter and more saturated than the photo in daylight, the game has
  no wet ground or surroundings to reflect, the headlight internals are simplified, the RS plaque and the emblem are
  stand-ins drawn in code, the splitter is a plain lip (the real one has its own profile).
- Doors, hood and boot are separate named parts but do not open; mirrors show the environment, not a reflection of the
  scene; no indicators.
- Driver: clip is the old "drive" sit with hands and feet placed by IK; passengers / bots do not use the car.
- First person: the mouse looks round the cabin; there is no head bob or gauge cluster (the model has no instruments).
- Paint has no flake texture (the paint meshes carry no UVs).
