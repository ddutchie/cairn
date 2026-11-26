# A Little Fire — Game Design & Tuning Notes

## What It Is
**A Little Fire** is a 3D day-to-night resource and wave-based survival game recreated for the Cairn Arcade (`shared/arcade/little-fire/`), rendered through our pure-TypeScript software 3D Z-buffer rasterizer (`Framebuffer3D`) and faceted low-poly mesh builder (`LowPoly`).

You start in a mossy forest clearing beside a crackling campfire pit and your tent. Choose one of three hero classes:
- **Range (`RANGER` · Oak Bow):** Fast long-range arrows (`range: 135`, `cooldown: 16`, `speed: 2.15`) for kiting night waves. Trees must still be chopped at close range.
- **Magic (`MYSTIC` · Teal Staff):** Arcane bursts with teal diamond particles and splash damage (`range: 112`, `splash: 36`, `damage: 18`) against grouped waves. Trees must be chopped at close range.
- **Melee (`WARDEN` · Hearth Axe):** High-damage wide axe cleave (`range: 48`, `damage: 34`), 1.8× tree-chopping power, `120` max HP, 25% incoming damage armor, and `+4 HP` sustain per kill.

## The Core Loop
1. **Lit Campfire Start:** Dawn of Day 1 begins with a live campfire (`fire.lit = true`, `fuel = FIRE_START`) so fuel burns steadily from frame 1. Gather wood to keep it blazing through night waves.
2. **Day (56% of the 90-second cycle) & Dusk (10%):**
   - Chop down faceted low-poly oak and birch trees at close range to collect firewood logs.
   - **Multi-Day Tree Regrowth (`TREE_RESPAWN_DAYS = 3`):** Outer-wood trips become essential from Day 2 onward.
   - **Portable Camp Torches (`2` wood, max `4`, lasts `2` nights):** Plant torches along river approaches or deep trails to illuminate dark zones and zap approaching night foes.
   - **Seeded River, Project Bridges & Wanderer Camps:** Your workspace projects deterministically seed the winding river, 2–4 arched bridges named after active projects, split-rail roadside fences, and the 4 outer biome camps carrying workspace note lore (`noteTitle`):
     - **Gloomstone Cavern (`TORIN · CAVERN SMITH`):** Weapon & Chop upgrades.
     - **Amber Crags (`LYRA · CRAG WAYFARER`):** Trail Boots & HP upgrades.
     - **Ancient Stone Ruins (`ORIN · RUIN KEEPER`):** Pitch Resin fire longevity upgrades.
     - **Peat Hollow (`VELA · HOLLOW MYSTIC`):** Orbiting Ember Wisp guardians.
3. **Night (34% of the cycle):**
   - Waves of Shadow Imps, Forest Stalkers, and Task Brutes steer around terrain obstacles and route over bridges to extinguish the campfire or strike the hero.
4. **Dawn & Progression:**
   - Surviving until dawn banishes remaining foes, restores `+35 HP`, ticks down portable torch lifetimes, and awards `150 × nightsSurvived + fire.fuel` points (`SURVIVE_NIGHTS = 5` victory milestone + endless score).
