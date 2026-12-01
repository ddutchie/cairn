# A Little Fire — Game Design & Tuning Notes

## What It Is
**A Little Fire** is a 3D day-to-night resource and wave-based survival game recreated for the Cairn Arcade (`shared/arcade/little-fire/`), rendered through our pure-TypeScript software 3D Z-buffer rasterizer (`Framebuffer3D`) and faceted low-poly mesh builder (`LowPoly`).

You start in a mossy forest clearing beside a crackling campfire pit and your tent. Choose one of three hero classes:
- **Range (`RANGER` · Oak Bow):** Fast long-range arrows (`range: 135`, `cooldown: 16`, `speed: 2.15`) for kiting night waves. Trees must still be chopped at close range.
- **Magic (`MYSTIC` · Teal Staff):** Arcane bursts with teal diamond particles and splash damage (`range: 112`, `splash: 36`, `damage: 18`) against grouped waves. Trees must be chopped at close range.
- **Melee (`WARDEN` · Hearth Axe):** Wide forward axe cleave (`range: 48`, `damage: 26`), 1.8× tree-chopping power, `120` max HP, 25% incoming damage armor, and `+4 HP` sustain per kill.

## The Core Loop
1. **Lit Campfire Start:** Dawn of Day 1 begins with a live campfire (`fire.lit = true`, `fuel = FIRE_START`) so fuel burns steadily from frame 1. Gather wood to keep it blazing through night waves.
2. **Day (56% of the 90-second cycle) & Dusk (10%):**
   - Chop down faceted low-poly oak and birch trees at close range to collect firewood logs.
   - **Multi-Day Tree Regrowth (`TREE_RESPAWN_DAYS = 3`):** Outer-wood trips become essential from Day 2 onward.
   - **Portable Camp Torches (`2` wood, max `4`, lasts `2` nights, placed outside camp):** Plant torches along river approaches or deep trails to illuminate dark zones and chip approaching night foes.
   - **Dynamic Weather & Snow Melt:** A 4-day weather cycle (`clear` → `breeze` → `snow` → `squall`) brings snowfall starting Day 3. Snow accumulates across the valley (`snowCover`), buries meadow grass, leaves snow footprints, and draws penguins in faster—while your campfire (scaled by fuel), wanderer fires, and portable camp torches melt warm damp rings into the snow around them.
   - **Distant Alpine Ranges:** Faceted snow-capped ridgelines ring the world on a square layout outside the playable ±1000 bounds (so corners stay clear), oriented tangentially into a near-continuous horizon wall that reads over the treetops from camp and Cozy Mode.
   - **Campfire Penguins & Cozy Ambient Mode:** Friendly penguins waddle and swim up from the river to cozy up beside the fire pit, warming their flippers and occasionally sneaking off with a glowing ember (`-3` fuel, never extinguishing a low fire). Walk up to an ember thief to playfully shoo it and reclaim the ember (`+3` fuel, `+25` score). Click/tap a penguin by the fire (or press `E` beside one) to take a breather in **Cozy Mode** — the camera glides down into a warm fireside close-up framing your hero, the penguin, and the crackling flames with drifting embers, fireflies, and calm hearth audio while the clock, fire burn, and combat pause safely until you click/tap or press `Esc`.
   - **Seeded River, Project Bridges & Wanderer Camps:** Your workspace projects deterministically seed the winding river, 2–4 arched bridges named after active projects, split-rail roadside fences, daytime outer-rim events (from Day 2+), Bram the nomadic Rim Peddler, and the 4 outer biome camps carrying workspace note lore (`noteTitle`):
     - **Gloomstone Cavern (`TORIN · CAVERN SMITH`):** Weapon & Chop upgrades.
     - **Amber Crags (`LYRA · CRAG WAYFARER`):** Trail Boots & HP upgrades.
     - **Ancient Stone Ruins (`ORIN · RUIN KEEPER`):** Pitch Resin fire longevity upgrades.
     - **Peat Hollow (`VELA · HOLLOW MYSTIC`):** Orbiting Ember Wisp guardians.
3. **Night (34% of the cycle):**
   - Raiding packs of **Shadow Imps** (pack flankers), **Forest Stalkers** (hero-hunting wolves with a lunging pounce), **Dusk Bats** (flying enemies from Night 2+ that cross the river unimpeded and swoop low to strike), and **Task Brutes** (high-poise fire siege tanks) spread around terrain obstacles and route cleanly across bridges to extinguish the campfire or strike the hero.
   - **Cinder Titan Boss (Nights 3, 5, 8 and 10, then every third night):** Arrives with an imp escort, resists passive camp turrets (`50%`) and knockback, surges forward with **Cinder Charge** if kited from range, gains super-armor during its telegraphed **Ground Slam** (knocking the hero flat for 1s if not dodged), and enrages below 50% HP. From night 10, an enraged Titan follows its first slam with a wider, separately telegraphed Cinder Echo.
4. **Dawn & Progression:**
   - Surviving until dawn banishes remaining foes, restores `+35 HP`, ticks down portable torch lifetimes, and awards `150 × nightsSurvived + fire.fuel` points.
   - **Hero levels and equipment.** Dawn after nights 1, 3, 5, 7 and 9 grants a hero level with extra max HP and attack damage. The first dawn unlocks the Trailcoat and Hearthplate. Torin's first upgrade or a Titan kill unlocks a class weapon with its own attack pattern. Equip items from the Hero sheet. Equipment lasts for the run, including when a Wanderer's temporary craft bonus expires.
   - **Milestones.** Night 5 awards a Hearth Ward that reduces damage from enemies to the fire. Night 10 is the Cinder Trial. Surviving it awards bonus score and opens continued endless play.

## Code layout

- **`sim.ts`** runs the tick (`step`), starts runs, builds the world and handles the hero and input. Everything else is a system in `systems/`, each taking only the slice of `SimCtx` it names (`systems/ctx.ts`). The foe loop is `systems/foes.ts`.
- **`foes/`** has one file per foe kind; `FoeArchetype` in `foes/types.ts` documents every hook. A new kind is a new file plus an entry in `FOES`.
- **`world/`** generates the surface from a seed and the projects; `world/terrain.ts` answers height, zone, river and bridge questions.
- **`render.ts`** sets up the camera, light and frame context; the drawing is in `passes/`, listed in draw order in `passes/index.ts`, with the HUD in `passes/hud/` and the cavern in `passes/cave/`.

Before and after any refactor, run `npm run arcade:fingerprint` (about 15 seconds). It prints four hashes (`hash` for gameplay, `world` for generation, `pixels` and `screens` for drawing); a behaviour-preserving change must leave all four the same. The full history of the split is in `docs/archive/little-fire-extraction.md`.
