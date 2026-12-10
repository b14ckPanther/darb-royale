# Darb Royale — "my world" reshape brief

The eight placeholder buildings are being turned into the owner's REAL projects. You reshape existing buildings so
each one is recognisably that project: its architecture says what the project is, its screens show the project's
real images, a plaque says what it is and the owner's role, and its lighting takes the project's brand colours.

Read these first (short):
- `docs/building-brief.md` — the building contract, collision rules, player/bot dimensions and the check tool.
  Everything there still applies (it predates this pass: where it says `pN.ts`, files are now named by project id).
- `src/config/projects.ts` — the single source of names, colours and image paths. NEVER hard-code a project name,
  colour or image path in a building; take them from the `project` argument (4th parameter of `build`).
- `src/world/brand.ts` — helpers you must use for branded content:
  - `screen(k, p, i, x, y, z, w, ry)` framed display showing `p.images.screens[i]` (16:10; w = width in metres)
  - `display(k, imagePath, x, y, z, w, ry, { aspect })` any image (e.g. `p.images.art`, `p.images.billboard` aspect 2)
  - `plaque(k, p, x, y, z, ry)` what it is + my role + "in progress" line. At least one per building, at eye height
    (y ≈ floor + 1.5) beside the main entrance INSIDE, on a wall.
  - `poster(k, p, x, y, z, ry, w)` (2:3), `mural(k, image, x, y, z, w, ry, aspect)` frameless, flush on a solid wall
  - `logoPlate(k, p, x, y, z, size, ry)` the project's mark on a solid dark plate
  - `accentStrip(k, color, sx, sy, sz, x, y, z, ry)` thin glow strip in a brand colour (flush on a solid part)
  - `neonBar(...)` same but solid (free-standing neon), `accentLight(k, p, x, y, z, intensity, range)` pooled light
  - special materials: `liveMapMat`, `globeMat()`, `mirrorMat()` (see the building notes below)
- `src/world/buildings.ts` — `BuildingDraft` now also takes `effects` (light beams / radar sweeps / beacons, pure
  light with no collider, in local coordinates) and `carSpawn`.

`build` signature: `export const build: Builder = (k, lot, index, project) => { ... }`. `project.rooms` holds
sub-projects that live as rooms (only Darb Budokai has them).

## Rules for this pass
1. KEEP what already works: outer shell, entrances, stairs, floor levels, cache, loot spots, door list. Change the
   CONTENT and the READING of the building. Every existing building passes the collision suite and the bot
   navigation audit today; it must still pass when you are done.
2. Colour: the base stays Darb dark green + gold. Replace most generic gold/mint glow strips and interior light
   colours with the project's `accent` (and `accent2` as the secondary) so the building reads in its own colour from
   the street: roofline/edge strips, door frames, interior fixtures (`ceilingLight`/`pendant` take a colour; for
   arbitrary colours use `accentLight` + `accentStrip`). Do not use any hue outside accent, accent2, gold and white.
3. Screens: put the project's real images where a player sees them: at least 3 `screen(...)` displays inside
   (index 0 is the most important image; make one of them BIG, 4–7 m wide), 1 `plaque`, and 1–2 `poster`/`mural`
   on outside walls facing the street. Keep each display on a wall or on a stand you build (not floating).
4. Remove props/decor that contradict the project (e.g. a boat hull, a forklift, crates of "cargo") and replace
   them with furniture that fits it. Use the existing `furnish.ts` helpers plus small local helpers.
5. The lit name sign is added automatically from `signs` (4:1, the real logo). Keep the sign anchors.
6. Nothing from these may appear anywhere, not even as a word in a comment: BudgetPal, Darb REST, Caramel,
   Raghad Beauty, Ludo, StabilityTracker, lzbedat3. Use only images listed in `src/config/projects.ts`.
7. Budget: at most ~500 parts per building (hard limit 520 in the check). Displays cost 2 parts each.
8. Do not edit any file other than the building files assigned to you.

## Verify (required)
Dev server is already running on http://127.0.0.1:5188; do not start/stop it.
```
npx tsc --noEmit -p .
node tests/building-check.mjs N        # N = the project's number 1..8; writes artifacts/shots/bN-*.png
```
Both result lines must say PASS. Then LOOK at the screenshots with the Read tool (they load the real images) and
check: is the project's name/logo visible outside? Do the screens show that project's images, upright and
unstretched? Does the accent colour read? Is the plaque readable? Take extra close-ups with
`node tests/building-check.mjs N '[["name", camX,camY,camZ, lookX,lookY,lookZ]]'` (local coordinates).
Save early and often: get a passing version on disk first, then enrich.

## Report
One short paragraph per building: what you changed, part count, the two PASS lines, and known weaknesses.
