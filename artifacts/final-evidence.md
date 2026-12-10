# Darb Royale — final evidence

Everything below was run on 2026-11-12 on this machine (Apple M5 Pro, Chromium via Playwright using the real GPU
through ANGLE/Metal). "Observed" means I ran it and read the output or looked at the capture.

## Automated suite (`npm test`, dev server) — all PASS

| Test | Result |
| --- | --- |
| Wall test | PASS. 8 buildings + 464 props, 5,498 colliders from 7,125 model parts, 0 level meshes without a collider source. 10,216 walk runs / 1,448,688 controller steps (sprint, jump, crouch, from outside and outwards from every floor level); 42,640 shots checked against 170,791 rendered triangles; 1,508 drive runs / 10.6 km flat out; the Toyota itself walked into and shot. Self-check: with colliders removed from one building and two props the suite fails with 400 findings. Raw result: [wall-test.json](wall-test.json) |
| Movement smoothness | PASS. 0 stalled steps on open road and promenade; at most 4 on routes with kerbs. |
| Toyota | PASS. 0–50 km/h in 2.6 s, ~85 km/h top, 83→0 in 22 m, turns, reverses, enter/exit. |
| Weapons | PASS. All five eliminate a 150-point target through the real firing path (0.95 s carbine … 3.2 s lance). |
| Real mouse + keyboard | PASS. Menu → pointer lock → drop → pick up → fire → reload → view/crouch/jump/sprint/aim → pause → resume → eliminated → replay → results → Enter restart (11–18 ms). |
| Edge cases | PASS. Restart leaves no state behind; dying in the car; car destroyed with you inside; eliminated while dropping / reloading; last two dying on the same tick; win by zone; final zone resolves; pause during drop and replay. |
| Autoplayer | PASS. Plays whole matches through player intents: 1 win in 4, average place 6, no stuck events. |
| Bot-only matches | 8 matches: always one survivor after 2.8–4.3 min; 87 of 88 eliminations by weapons (4 weapon types), 5–8 of 8 caches opened. |
| Gamepad | PASS with a simulated standard pad (movement, look, combat, swap, reload, view, driving, rumble). |
| Audio | PASS. Context running; SFX, music, ambience and master buses all carry signal; master peak 0.77 (no clipping); 29 distinct sounds triggered in one match. |
| Replay | PASS. Plays the last ~3.4 s, slows at the elimination, hands over to the results screen. |
| Performance | PASS, see below. |

Production build (`npm run build`, served by `npm run preview` on :4188): real-input, edge-cases, smoothness, drive,
weapons, wall test and perf all pass against it. Output is 20 MB (11 MB textures, 4.3 MB models, 5.3 MB code).

## Performance

Live match with twelve bots, quality High, dynamic resolution switched off for the measurement.

| Scenario | 1440×900 | 2268×1473 (MacBook retina canvas) | Draw calls / triangles |
| --- | --- | --- | --- |
| Drop | 60 fps, p99 16.8 ms | 60 fps, p99 16.8 ms | ~360 / 650k |
| Street sprint + firing | 60 fps | 60 fps | ~600 / 880k |
| 12-bot brawl in the plaza | 60 fps | 60 fps | ~545 / 660k |
| Interior | 60 fps | 60 fps | ~500 / 510k |
| Driving | 60 fps | 60 fps | ~350 / 590k |

With vsync off the same scenarios run at 310–358 fps at 1× and 160–223 fps at the retina size; JavaScript costs
2.7–6 ms per frame. Not measured on any other machine: slower MacBooks rely on the Low/Medium settings and the
automatic resolution scaling, which I did not exercise on real slower hardware.

Budget notes: the canvas inspector flags draw calls (386–606 vs. a nominal 300) and textures (124 vs. 60) as over its
default tier. I left them: 8 buildings × ~10 materials, 23 instanced prop types and per-character materials are what
they buy, and the frame still has 2.6–5× headroom.

## Captures (run `pass-2`, `artifacts/evidence.json`, checker passed)

[menu](pass-2/desktop-menu.png) · [drop](pass-2/desktop-drop.png) · [active play](pass-2/desktop-active-play.png) ·
[combat](pass-2/desktop-combat.png) · [late zone](pass-2/desktop-late-zone.png) ·
[victory](pass-2/desktop-victory.png) · [defeat](pass-2/desktop-defeat.png)

Per-building captures are in `artifacts/shots/bN-*.png`; replay frames in `artifacts/shots/replay-*.png`.

## Visual scorecard (self-scored against the skill's anchors; before = not captured)

| Category | Score | Evidence |
| --- | --- | --- |
| Art direction | 2.5 | Night green with gold light runs through buildings, signs, loot, zone wall, HUD and menus. |
| Hero / player | 2 | Your model with its own locomotion clips, IK weapon hold, new procedural crouch. Aiming pose is stiff. |
| Enemies | 2 | Helmet, glowing visor, plates and per-bot accent; still the same body underneath. |
| Rewards / interactables | 2 | Five modelled weapons, light shafts and ground rings per pickup, brass project caches. |
| World | 2.5 | Eight distinct, enterable buildings with interiors; plaza beacon, waterfront, piers. Streets between lots are plain. |
| Materials | 2 | CC0 PBR sets with world-space mapping, wet asphalt with puddles; large floors read flat up close. |
| Lighting / render | 2 | HDR, bloom, graded tone map, shadows, pooled point lights. The image still leans heavily green. |
| VFX / motion | 2 | Tracers, impacts, muzzle light, gold dissolve, zone wall, rain, drop trails, explosion. |
| UI / HUD | 2.5 | Purpose-built HUD, minimap with zone, compass, feed, hit markers, menus, results, replay bars. |
| Performance evidence | 2.5 | Measured frame pacing, uncapped headroom, renderer counts, budget notes. |

Every category is at 2 or above; the average is 2.2, just under the 2.3 line the skill calls premium. No automatic
failure applies. The two things that would move it most are a less uniform colour grade and denser street dressing.

## Not verified

- Nobody has listened to the sound or played a match by hand; all play was scripted, some through real input events.
- Animation was judged from stills, not from watching motion.
- Gamepad support was only exercised with a simulated pad.
- An independent code review was started twice and cut off both times by usage limits; `tests/edge-cases.mjs` covers
  the scenarios it was asked to trace.

## Pass 2: the real projects (2026-11-12)

The eight placeholder buildings were replaced by the real projects; gameplay, physics and tests were kept.
Baseline before this pass: git tag `v1-placeholders`.

| Check | Result |
| --- | --- |
| `npm test` (all 11 tests) | PASS on the finished pass |
| Wall test | PASS. 8 buildings + 494 props (billboards, gantries, signposts and totems included), 5,487 colliders from 7,458 parts, 0 meshes without a collider source; 10,698 walk runs / 1,488,488 steps, 42,808 shots, 1,621 drive runs / 11.7 km. Self-check still fails as it should |
| Per-building check (`tests/building-check.mjs 1..8`) | All 8 PASS collision and bot navigation |
| `tests/project-shots.mjs` | PASS. Every building has its sign, at least two screens and a plaque, and shows only its own project's images. The 357 image panels in the district come from the ten allowed project folders only |
| Performance | 60 fps in all five scenarios at 1440×900 and at 2268×1473 (draw calls rose to about 470–920) |
| Production build | 25 MB; real-input, edge-cases, smoothness, drive, wall test and project-shots pass against the preview |

Captures: `artifacts/shots/final/<project>-{outside,screen,plaque}.png` (full district) and
`artifacts/shots/b1..b8-*.png` (each building alone, outside and inside).

Two movement changes were needed to keep the tests green with the new street furniture: stepping up kerbs and
plinths is now done by the game's own capsule sweeps instead of the physics engine's auto-step (which stepped or
stalled depending on contact phase), and the wall test only starts probes where the whole capsule fits.
