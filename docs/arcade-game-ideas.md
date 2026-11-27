# Arcade game ideas

Candidate games for the Cairn Arcade, evaluated against three rules:

1. **Workspace data is the mechanic, not decoration.** Overdue tasks, due times, priorities, notes, and projects must drive the loop — a player should learn something about their week.
2. **One-thumb phone play.** Tap or drag only; desktop keys are a bonus, never required.
3. **Fills a gap in the lineup.** No second sailor, climber, or gardener while obvious holes remain.

Shared tech referenced below lives in `shared/arcade/pixel/` (see `docs/arcade-new-game.md`): 2D `ParticleBatch`, the LDR forward light rig (`raster3d.ts` `setLights`), `LowPoly` scenery, `daycycle` sun paths, `weather`, `post` (bloom/vignette/grain), and the projected ground shadows.

## Short Order (rejected)

Lunch-rush diner: today's due tasks queue as tickets with draining patience bars (overdue arrive **burnt**, half value); tap to serve for tips scaled by priority + a speed bonus. Three walkouts ends the shift; clearing the queue is SHIFT CLEAR.

- **Verdict: cut.** A working scaffold was built and play-tested in the harness (order-window variant with project-tinted voxel customers on stools), but the loop stays too thin — tap-the-timer with no spatial or timing skill — and full-ticket rows read flat next to the 3D games' bar. Removed entirely rather than shelved.
- **Salvageable bits, if ever wanted:** the patience-bar ticket renderer, burnt (half-value) task handling, and the `serve`/`sizzle` sound + haptic entries.

## Firewatch (recommended next)

Lookout-tower defense and the thematic mirror of A Little Fire: instead of *feeding* fire, you *fight* it. Overdue tasks ignite as wildfires across project sectors on a 3D panorama; tap to dispatch water drops or cut breaks before fronts join. Day sun does the spotting for you; at night it's your lamp plus the fire fronts themselves. Storms throw lightning strikes as surprise ignitions; calm mode stops new ones.

- **Why it fits:** reuses the little-fire renderer pattern almost whole (raster3d + daycycle + weather + particles + rig lights + ground shadows); new work is mostly sim. Strongest visual payoff per hour of any candidate.

## Astro Miner (built — from Unity)

Shipped as the `astro-miner` cartridge; full design in [`shared/arcade/astro-miner/DESIGN.md`](../shared/arcade/astro-miner/DESIGN.md). Adapted from the original Unity project (`/Volumes/WD_Black/SLEE_AMD_DATA/Unity_Projects/Games/AstroMiner`): seeded galaxy & star systems (`Galaxy.cs`, `PlanetObject.cs`), trade routes (`TradeRouteManager.cs`), warp-drive jumps (`WarpDriveCapture.cs`), 6 crystal tiers (`ResourceManager.cs`, `MineableObject.cs`), asteroid mining (`SpawnAstroids.cs`), fixable ship subsystems (`FixableItem.cs`), pirate drones (`DroneAI.cs`), and the news/contract terminal (`NewsManager.cs`) which became the Orbital Comms portrait HUD.

- **Workspace data:** Projects are star systems linked by note-wikilink Trade Routes (+35% on warp). Open tasks are crystal contracts (priority sets ore tier); overdue tasks are pirate raiders that disable `Thrusters`/`Laser`/`Warp Core`. Each system's planet sets a +60% high-demand crystal and a discounted surplus crystal at the Station.
- **Shipped:** 3/4 belt camera on the shared 3D rasterizer, Orbital Comms HUD (NOVA / UNIT-7 / VEX / KAI pixel portraits), Station Trade & Upgrade Outpost (market, Laser/Thrusters/Magnet LV 1-4, overhaul, warp cells), 3-phase 3D hyperspace warp.
- **Tuning backlog:** forward targeting cone with lock-on, PULSE as a scan ping, a dome radar with enemy blips, and difficulty that scales per warp (playtest: upgrades made the third system trivial).

## Neon Ninja (from Unity — recommended)

Adapted from the original Unity project (`/Volumes/WD_Black/SLEE_AMD_DATA/Unity_Projects/Games/NeonNinja`): beat-driven synthwave action (`SpawnController.cs`, `SpectralFluxAnalyzer`) centered on a **5×5 Enemy Grid** (`EnemyGrid.cs`, `GridEnemy.cs`) where shielded drones drop shields on beat peaks and kamikaze-lob toward the player to be sliced in half (`EzySlice`) or blasted with timed Smart-Gun power-ups (`Rocket Launcher`, `Charged Gun`, `Plasma Shotgun`, `Electro Gun`, `Physics Pull`), across `grid`, `homing`, `jetski`, `boss`, and `obstacle` wave types over procedural neon wireframe terrain Acts/Chapters (`StoryManager.cs`, `TerrainBiome.cs`).

- **Workspace data:** Projects become Neon Acts / wireframe terrain biomes tinted by each project's accent colour. Open tasks populate the 5×5 Grid Formation drones (overdue tasks dive early as unshielded kamikaze beats; high-priority tasks wear shields that drop on beat telegraphs; clearing the grid triggers an Act boss). Notes drop timed Smart-Gun power-up pickups (`R`, `SG`, `EG`) and combo multipliers.
- **One-thumb phone play:** Swipe across the screen to slice incoming beat-synced divers; tap shielded grid drones to snap-fire your active Smart Gun.
- **Why it fits:** High-energy synthwave rhythm-action contrast alongside cozy survival and calm logic games, built straight onto `raster3d` wireframe geometry, `post` bloom, and a procedural beat clock.

## Yardmaster

Shunting puzzler, the lineup's only pure logic game: today's tasks roll in as cars, tap junctions to route each onto its project track before the yard clogs; overdue arrive as expresses that can't be held. No reflexes, no fail cascade — a thinking game for the collection.

## Parked

- **Beacon:** Lighthouse keeper (rotate lamp to guide today's ship tasks into project harbors before hitting rocks; overdue = storm nights with a narrower beam; showcase for 2D `DarknessMask` cutout lighting in `fx2d.ts`). Parked while Astro Miner & Neon Ninja lead.
- **Allotment:** The calm Reduce Motion garden game (notes = plantings that grow on revisit; overdue tasks = weeds/crows tapped away; weather waters for free; no fail state). Parked while Astro Miner & Neon Ninja lead.
- **Arc of Dutchess (from Unity):** Archery & castle-wall lava defense (`/Volumes/WD_Black/SLEE_AMD_DATA/Unity_Projects/Games/ArcOfDutchess`) with special arrow types (`SprayArrow`, `ExplosionTip`, `TeleportTip`, `JoinArrows`), active shield, and rising lava hazards. Overlaps A Little Fire's bow combat too closely for its own cartridge — better mined as future weapon/arrow upgrades for A Little Fire.
- **Switchboard** (route incoming "calls" = due tasks to project desks): fun, but overlaps Yardmaster's routing brain and Beacon's connect-the-dots feel. Revisit if either stalls.
- **Tideglass day cycle**: still needs a design (its phases are weather, not time), independent of the above.
- **Wayfinder island stage**: explicitly not porting the forward rig — its scrolling baked lighting is load-bearing and the fixed per-island sun is a feature.

## A Little Fire — Original Unity Reference (`alittlefire_wk`)

Notes gathered from `/Volumes/WD_Black/SLEE_AMD_DATA/Unity_Projects/Games/alittlefire_wk` (`StoryManager.cs`, `PlaceItems.cs`, `EnvironmentScriptableObject.cs`, `GameEnvironmentManager.cs`, `WeatherManager.cs`, `CheckValhalla.cs`, and `Forest.unity`) for future waves, biomes, and story arcs:

- **4-Act Story Arc (`StoryAct[] Acts`, 3 chapters per Act ending in a Boss):**
  1. **Midgard** (`Forest`) — awake & light the fire → foes gather → *A Contender* boss.
  2. **Village** (`Forest_Village`) — ravaged village (`fireDamage` hazard) → storm whispers → *An Even Larger Contender* giant boss.
  3. **Cave** (`Caves`, `lightIntensity: 0.1`) — shelter from weather → cave ambush → stormy battle & boss.
  4. **Snow Village** (`Snow_Village`) — winter return → ambush → blizzard finale & boss. Completing all 4 Acts unlocks **Valhalla** (`valhallaenabled`, endless/prestige mode with dedicated Valhalla objects).
- **Procedural map swaps between Acts:** Dissolve transition (`StartDissolveManager`) → swap `EnvironmentScriptableObject` (palette, prop pool, light intensity) → clear & procedurally scatter items using Perlin noise thresholds, `minDistance` spacing, and `EmptyZones[]` keep-clear zones (`PlaceItems.cs`) → relocate lake (`RearrangeLake()`) → spawn a reward scroll/item beside the fire.
- **Weather & combat flavor:** 8 weather conditions (`clear`, `windy`, `rain`, `rainStorm`, `snow`, `snowStorm`, `tallgrass`, `misty`), fire-damaging storm chapters (`fireDamage`), throwable axe, special arrows (`Fire`, `Explosion`, `Teleport`, `Rope`), and shield powers.

## How an idea graduates

DESIGN.md first (loop, data mapping, tuning numbers), then sim skeleton with the full test list (loop, data rules, render smoke, Duo-unfold resize), then renderer, then harness/menu/registry/bench wiring, screenshots, bench, changelog lines.
