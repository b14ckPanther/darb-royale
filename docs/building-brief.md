# Darb Royale — project building authoring brief

You are authoring bespoke, enterable buildings for "Darb Royale", a premium-looking browser battle royale
(three.js + Rapier, TypeScript, Vite) at /Users/zangeel/Documents/GitHub/darb-royale.
Setting: Darb Island at NIGHT. Palette: dark greens with GOLD light. Stylized energy-weapon combat.
Each building is one of the owner's projects; it must have its OWN architecture (recognisable silhouette from
the air and from the street) and an INTERIOR the player fights through. The bar is "premium game", not
"prototype": a plain box with a door is a failure.

## Files you own
Only `src/world/buildings/pN.ts` for the building numbers assigned to you. Create them (the directory exists).
Do NOT edit any other file (kit.ts, materials.ts, furnish.ts, buildings.ts, district.ts, tests, ...). If you need
a helper or a material that does not exist, write it as a local function / module-level constant inside your
own building file. Another engineer is authoring the other buildings in parallel in their own files.

## Read first (short files)
- `src/world/kit.ts` — the `Kit` builder (box, slab, cyl, mesh, wall, room, stairs, light, lootAt, cache).
- `src/world/furnish.ts` — shared furniture/lighting helpers (desk, table, shelf, serverRack, counter, sofa,
  plant, crateStack, ceilingLight, pendant, wallLamp, column, railing, screenWall, lockers). Use them.
- `src/world/materials.ts` — the `MATS` table: the material keys you may pass as `matKey`.
- `src/world/buildings.ts` — `Builder` / `BuildingDraft` types and the placeholder `genericBuilding` (the
  contract example; your building replaces it automatically once `pN.ts` exports `build`).
- `src/world/props.ts` — `PropName` list for yard props.

## The contract
```ts
import * as THREE from 'three';
import type { Builder } from '../buildings';
import { ceilingLight, desk /* ... */ } from '../furnish';

export const build: Builder = (k, lot, index) => {
  // add parts to k ...
  return {
    kit: k,
    doors: [[x, y, z], ...],          // one point ~1.2 m OUTSIDE each ground-level entrance (bot nav hints)
    signs: [{ x, y, z, yaw, width }], // 1–2 lit name signs; see "Signs"
    props: [{ name: 'crate', x, z, ry }, ...], // yard props around the building, inside the lot
    hx, hz,                            // half-size of the footprint bounding rectangle (outer walls)
    height,                            // overall height in metres
    outline: [[x, z], ...],            // optional footprint polygon for the minimap if not a rectangle
  };
};
```
Coordinates are LOCAL: origin = lot centre on the lot surface (y = 0 is the ground you stand on outside),
+Y up, **+Z is the FRONT** (main entrance side; the system rotates the building to face the plaza/harbour),
+X is to the right when you stand inside looking out the front... simply: keep the plan symmetric-ish or
don't care about left/right. Units are metres. Never use world coordinates.

## How geometry becomes collision (important)
Every part you add gets a physics collider generated from that part's own geometry: `box`/`slab`/`wall` →
cuboid, upright `cyl` → cylinder, `mesh` → convex hull (`hint: 'hull'`) or triangle mesh (`hint: 'trimesh'`,
default for `k.mesh`, fine for static concave shapes like a dome shell or an arch slab). Visuals are merged per
material afterwards. Consequences:
- Everything you can see is solid and blocks players, bots, the car and shots. That includes `glass` (it is
  "energy-hardened": make panes >= 5 cm thick; they block shots and movement).
- `solid: false` ONLY skips the collider when the part is paper-thin (<= 3.5 cm in its thinnest dimension):
  use it for glow strips, painted lines, screens' lit faces, decals lying flush on a solid part. Anything thicker
  still gets a collider.
- Avoid coplanar overlapping faces (z-fighting): let trims stand 1–3 cm proud, never exactly flush.
- Do not leave slots 0.35–0.9 m wide between solids (players wedge in them). Either close them or make
  gaps >= 1.2 m.
- Walls >= 0.25 m thick, floors/roofs >= 0.16 m thick (upper floors >= 0.25).
- Budget: at most ~480 parts per building (`k.parts.length`). Prefer large clear forms plus trims over
  hundreds of tiny pieces. Curves: `k.cyl` (seg <= 16) or `k.mesh` with a three.js geometry.

## Player and bot dimensions (design to these)
- Player capsule: radius 0.32 m, height 1.78 m (crouched 1.18). Jump apex 1.2 m. Auto-steps up to 0.42 m.
  Can vault obstacles 0.45–1.45 m high.
- Doors: >= 2.2 m wide x 2.5 m high clear opening, no threshold higher than 0.3 m. At least TWO ground-level
  entrances on different sides, three is better. Corridors >= 2 m wide. Clear ceiling height >= 3 m.
- Ground floor: put a floor slab with its top at y = 0.16 (e.g. `k.slab('tiles', -hx, 0, -hz, w, 0.16, d)`).
  Bots only navigate ground level: adjacent ground-floor areas may differ by at most 0.3 m in height.
- Keep 1.2 m clear around door openings and >= 1.6 m aisles between furniture so bots can path through.
- Upper levels (mezzanines, galleries, roof terraces, towers, skybridges) are strongly encouraged for the
  player: reach them with `k.stairs(mat, x, y, z, width, rise, run, ry)` (rises along the stair's local +X,
  rotated by ry; width >= 1.6; run >= 1.3 x rise so the slope is walkable) or ramps (a rotated box, slope <= 35°).
  Give open edges a `railing(...)` or parapet.

## Gameplay content per building
- Exactly one `k.cache(x, floorY, z, ry)` — the project cache with the best loot. Ground level, deep inside
  (a vault / back room / centre piece), with >= 1.3 m of clear floor on at least one side.
- 5–8 `k.lootAt(x, floorY + 0.3, z, 1)` spots spread through rooms; 1–3 of them may be on upper levels.
- Interior cover: counters, shelves, racks, crates, columns, half walls. Rooms should offer sightlines AND
  places to break line of sight. Windows (glass or open) let you see in and out.

## Lighting (night scene — this is what makes it look premium)
- The renderer can only afford ~9 real point lights at a time (nearest fixtures are picked automatically),
  so the building must ALSO read through emissive geometry: `glow_gold`, `glow_warm`, `glow_mint`,
  `glow_gold_soft`, `glow_mint_soft`, `glow_red` strips along rooflines, door frames, window heads, floor edges,
  stair nosings. Lit windows: put a thin `glow_warm`/`glow_gold_soft` panel or lit ceiling behind glazing.
- Interior: 6–12 fixtures via `ceilingLight(k, x, ceilingUndersideY, z, len, ry)` / `pendant(...)` (each
  registers a pooled light). Exterior: 2–4 `wallLamp(k, x, y, z, nx, nz)` near entrances.
- Gold is the dominant light colour; mint/green is the accent. No other hues.

## Signs
Return 1–2 anchors `{ x, y, z, yaw, width }`. The system builds a solid housing 0.34 m deep,
`width + 0.3` wide and `width * 0.25 + 0.3` tall centred on that point, with the project name glowing on the
face that points along yaw (yaw 0 faces +Z/front, PI/2 faces +X, PI faces -Z). Main sign: above or beside the
front entrance, width 8–12 m. It must be physically supported: back against a wall face (place its centre 0.17 m
in front of the wall) or on a roof edge/posts you build. Not floating in the air.

## Yard props
`props` places shared instanced props in the lot around the building (names: crate, crateTall, barrier, lamp,
bollard, bench, planter, container, containerGold, containerGrey, dumpster, barrel, pallets, sandbags, palm,
shrub, kiosk, spool, lowWall, rock, acUnit, tyreStack). 6–14 of them, composed (loading area, garden, forecourt),
not random. Keep them >= 2.5 m away from doors and inside the yard limits given for your building.
`acUnit` etc. on roofs: pass `y` (roof top height).

## Verify — required before you call a building done
The dev server is ALREADY running on http://127.0.0.1:5188 (do not start or stop it; do not run `npm run dev`).
From the project root:
```
npx tsc --noEmit -p .
node tests/building-check.mjs N
```
`building-check` loads the game with ONLY building N, runs the collision suite on it (walks/jumps/crouches into
it from 16 directions and outwards from every floor level, fires at every collider and compares physics with
the rendered triangles) and the bot-navigation audit, then writes six screenshots
`artifacts/shots/bN-{ext-front,ext-front-left,ext-back-right,ext-aerial,int-a,int-b}.png`.
- Both lines must say PASS. Read the failure details; they name the type and location.
  `walk-through-visible` / `shot-through-visible` = something is drawn without a matching collider
  (usually a `solid:false` part that is actually thick, or geometry passed with the wrong hint).
  `walk-penetration` = a probe ended inside a collider (overlapping solids with a pocket between them,
  or a stair/ramp that is too steep).
- LOOK at the screenshots with the Read tool and critique them honestly: is the silhouette distinct from a
  box? Does it glow gold at night? Is the interior furnished, lit and readable? Fix and re-run. Expect at
  least two or three visual iterations per building.
- Extra close-ups: `node tests/building-check.mjs N '[["stairs", 4,1.7,6, 8,3,0]]'` (camera x,y,z then
  look-at x,y,z in LOCAL building coordinates) writes `artifacts/shots/bN-stairs.png`. Add `--no-shots`
  to only run the tests.

## Report
When all your buildings pass, reply briefly: for each building one line with what it is, part count, the
PASS lines, and any compromise or known weakness. Do not paste code.
