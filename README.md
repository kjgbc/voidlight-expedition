# Voidlight Expedition

[![make.fun · best-space-exploration-game-20261204-1200](https://make.fun/badge/best-space-exploration-game-20261204-1200.svg)](https://make.fun/bounty/best-space-exploration-game-20261204-1200?utm_source=github&utm_medium=readme&utm_campaign=best-space-exploration-game-20261204-1200)
[![rank](https://make.fun/badge/best-space-exploration-game-20261204-1200/kjgbc/voidlight-expedition/rank.svg)](https://make.fun/bounty/best-space-exploration-game-20261204-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-space-exploration-game-20261204-1200)
[![reward](https://make.fun/badge/best-space-exploration-game-20261204-1200/kjgbc/voidlight-expedition/reward.svg)](https://make.fun/bounty/best-space-exploration-game-20261204-1200?utm_source=github&utm_medium=readme&utm_campaign=best-space-exploration-game-20261204-1200)

**Voidlight Expedition** is an offline, static-file space exploration game for the [make.fun best space exploration game bounty](https://make.fun/bounty/best-space-exploration-game-20261204-1200). Pilot the survey ship *Voidlight* out of Lighthouse Station, cross three original worlds, land the rover, sample alien sites, dodge planetary hazards, and bring the discoveries home.

## How to play

1. **Fly** — leave Lighthouse Station and steer the ship with inertia physics. Click anywhere to set an autopilot course, or thrust with `W A S D` / arrow keys. Flying burns fuel; hitting the asteroid belt damages the hull.
2. **Land** — slow down inside a planet's orbit ring and press `E` to land and deploy the rover.
3. **Explore on the surface** — drive the rover with `A` / `D` (or arrow keys), hold `E` near a sampling site to collect it, and press `Space` to fire a scan pulse that reveals hidden sites and hazards.
4. **Bring it home** — sample all 9 sites (or reach 1,000 data), then fly back and dock at Lighthouse Station to complete the expedition. Fuel or hull at zero ends the run stranded.

## The three worlds

| World | Character | Sites | Hazard |
| --- | --- | --- | --- |
| **Pyra** | Volcanic magma world | Lava Rift, Obsidian Plain, Ember Crater (+ hidden relic "The Cooling Throne") | Lava flows sweep the ground |
| **Pelagia** | Ocean moon | Tidal Flats, Sunken Atoll, Eye of the Storm (+ hidden relic "The Sunken Beacon") | A wandering storm drags the rover |
| **Sylvane** | Fluorescent jungle world | Sporewood, Giant Fern Vale, Glowmoss Tundra (+ hidden relic "Heart of the Old Tree") | Spore fog drains the hull |

## Resources

- **Fuel** (0–100): thrust burns it; refuel free at Lighthouse Station or at fuel buoys in orbit. Empty means drifting, mission failed.
- **Hull** (0–100): asteroid hits, storms and lava cost hull. Repaired at the station.
- **Samples**: Mineral / Bio / Relic, counted separately. Relics only appear at hidden sites found by scanning.
- **Data**: earned by first discoveries, scans and samples; the main score.
- **Credits**: samples cashed in at the station.

The discovery log (bottom right) timestamps every first discovery. First discovery of anything pays +50 data.

## Controls

| Input | Action |
| --- | --- |
| `W A S D` / arrows | Ship thrust (in orbit) / drive the rover (on the surface) |
| Mouse click | Set an autopilot course |
| `E` | Land at a planet / sample (hold near a site) / return to the ship |
| `Space` | Scan pulse: briefly reveals hidden sites and hazards |
| `R` | Restart after completing or failing |
| `M` | Mute |
| `Esc` / `P` | Pause |

## Run it

```sh
node serve.ts
# open http://localhost:8080
```

No build step, no network requests: `game/` is plain HTML/CSS/JS, all art and sound are generated in code (canvas vector art, WebAudio synthesis). Screenshots are real renders of the game: `?shot=start`, `?shot=play`, `?shot=survey`, `?shot=end` jump straight to each scene (`?seed=` fixes the layout for reproducible shots).

## Hand in

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` (Node 22, standard library only) copies `game/` and `screenshots/` to `/output` and writes `/output/dossier.json` with `buildDossier` from `vendor/makefun-game.ts` (the kit's copy, unchanged).

## Originality

All names, planet names, site names, story text, art and sounds are original. No commercial game's characters, places, art or music are used. Gameplay mechanics (inertial flight, landing, rover sampling) are generic space-exploration combinations; the numbers, map layout and hazard rules are this game's own.
