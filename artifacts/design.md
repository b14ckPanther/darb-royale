# Darb Royale — design artifacts

## Design brief

- **Player promise:** drop into your own island at night, scavenge a glowing arsenal from your own projects, and be the last one standing as a wall of gold light closes in.
- **Target feeling:** tense, readable, stylish. Short matches (3–6 minutes) with a clear arc: scramble → hunt → final circle.
- **Primary verb:** shoot (aimed hitscan energy weapons through real cover).
- **Secondary verbs:** loot, move with the zone, take cover/vault, heal, drive.
- **Every 5–30 seconds:** pick a route between cover, win or avoid a duel, grab or skip a pickup.
- **Across 1–5 minutes:** unarmed → armed → geared (gilded weapon, armor, mend gel); the island shrinks to one project building.
- **Lose / learn / restart:** the feed and the red direction marker say who got you and from where; the result screen shows placement and stats; Enter restarts in under 20 ms.
- **Risk and reward:** the best loot (project caches: gilded weapon, full armor, gel) is inside buildings, which are also where rivals converge and sightlines are short.
- **What a better player does:** lands near a cache but away from other trails, fights from cover at their weapon's range, rotates before the wall forces them, uses the Toyota to cross open ground.
- **How the next decision is communicated:** minimap (current wall in gold, next circle dashed, your arrow), compass marker to the zone centre, zone timer, announcements, loot beams visible across a street.
- **Non-goals:** multiplayer, squads, inventory management, building, realistic ballistics, gore.

## Core loop contract

Player **shoots and loots** to **be the last of thirteen** while **the shrinking gold zone and twelve armed rivals** create risk;
success gives **better weapons, armor and position**, failure causes **elimination and an instant retry**.

| Clause | Proof in the game |
| --- | --- |
| Verb mapped to real input | `tests/real-input.mjs` (real mouse/keys), `tests/gamepad-test.mjs` |
| Objective visible | Alive counter, kill feed, zone panel, minimap |
| Pressure inside the first minute | Zone timer starts at landing; rivals react to you within 16 m immediately, at full range after 34 s |
| Reward changes state | Weapons/ammo/armor/gel change what you can survive and at what range (`tests/weapons-test.mjs`) |
| Failure teaches | Damage direction marker, feed line with weapon, result screen with "Eliminated by …" |
| Fast restart | Enter on the result screen; 18 ms measured |

## Level plan

- **Format:** one 250 m square district on an island: a 3×3 block grid, central plaza, eight project lots, two N–S and
  three E–W streets, a promenade, two piers and a slipway on the south waterfront.
- **Camera:** third-person shoulder camera sees over waist-high cover but not through walls; first person on V.
- **Start:** drop from 168 m with the whole district and every rival's gold trail visible; first decision is where to land.
- **First reward / threat:** street weapons within seconds of landing; first rival usually within 30–40 s.
- **Landmarks:** each project has a distinct silhouette and lit sign (glass atrium, dome, sawtooth roof, arcade tower,
  cantilevered lab, gabled boathouse, ziggurat, twin vaults with a skybridge); the plaza and waterfront orient you.
- **Escalation:** five zone stages (hold 50/38/32/26/18 s, shrink 40/34/30/25/26 s, damage 1.2→12 per second),
  converging on one randomly chosen project; music intensity follows the zone and the number of survivors.
- **Recovery beats:** the hold phase of each stage, interiors, mend gel behind cover.
- **Telegraphing:** 10-second warning and alarm before each shrink, dashed next circle on the map, wall visible from anywhere.
- **Modularity:** buildings are one file each (`src/world/buildings/pN.ts`); props are instanced sets; names in `src/config/projects.ts`.
