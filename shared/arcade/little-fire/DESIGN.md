# A Little Fire — Game Design & Tuning Notes

## What It Is
**A Little Fire** is a 3D day-to-night resource and wave-based survival game recreated for the Cairn Arcade (`shared/arcade/little-fire/`), rendered through our pure-TypeScript software 3D Z-buffer rasterizer (`Framebuffer3D`) and faceted low-poly mesh builder (`LowPoly`).

You start in a mossy forest clearing beside an unlit stone fire pit and your tent. Before lighting the first spark, you choose one of three hero classes:
- **Range (`RANGER` · Oak Bow):** Fast long-range arrows (`range: 135`, `cooldown: 16`, `speed: 2.15`). Great for kiting night waves and picking off enemies before they reach the clearing.
- **Magic (`MYSTIC` · Teal Staff):** Arcane bursts with teal diamond particles and splash damage (`range: 112`, `splash: 36`, `damage: 18`). Excels against grouped night waves.
- **Melee (`WARDEN` · Hearth Axe):** High-damage wide axe cleave and 1.65× tree-chopping power (`range: 42`, `damage: 28`). Fells outer-wood trees rapidly and holds the fire ring up close.

## The Core Loop
1. **Unlit Start:** You begin at Dawn of Day 1 with 2 kindling logs beside an unlit fire pit (`fire.lit = false`). Sparking the fire (`E` or tapping the fire prompt) lights the camp and starts the fuel burn.
2. **Day (56% of the 90-second cycle) & Dusk (10%):**
   - Chop down faceted low-poly oak and birch trees to collect firewood logs.
   - **Multi-Day Tree Regrowth (`TREE_RESPAWN_DAYS = 3`):** Felled trees leave a stump for 2 days and a sapling on the 3rd day before regrowing. Because the inner ring of 16 trees around the clearing doesn't respawn for 3 full days, Days 2, 3, and 4+ force you to wander further along the dirt trails, past the split-rail fences, and across the arched wooden river bridges into the outer forest.
   - **Scattered Wanderer Camps & Terrain Biomes:** Four distinct outer zones surround the forest, each home to a Wanderer NPC camping beside their own little fire (which casts a warm safe light pool at night and slowly mends your HP while you rest beside it):
     - **Gloomstone Cavern (`TORIN · CAVERN SMITH`):** North-West across the West Bridge. Sunken slate amphitheater with a cavern mouth arch and glowing teal/amethyst crystals. Trades wood for **Forge Weapon** (`+32% attack & +35% chop damage` per tier).
     - **Amber Crags (`LYRA · CRAG WAYFARER`):** North-East across the East Bridge. Stepped ochre rock plateau ringed by tall faceted cliff pillars. Trades wood for **Trail Boots** (`+18% move speed, +25 max HP & full heal` per tier).
     - **Ancient Stone Ruins (`ORIN · RUIN KEEPER`):** South-West woods. Circle of mossy monolith pillars. Trades wood for **Pitch Resin** (`+25 max fire fuel & -18% burn rate` per tier).
     - **Peat Hollow (`VELA · HOLLOW MYSTIC`):** South-East basin. Sunken dark peat glade with glowing crystal and mushroom rings. Trades wood for **Ember Wisps** (orbiting teal fire guardians that automatically zap enemies approaching your main campfire).
   - The HUD shows a directional beacon (`TORIN'S FIRE NW (22M)` when near camp by day, or `CAMP S (35M)` when roaming far out) so you can find wanderer fires and race back at dusk.
3. **Night (34% of the cycle):**
   - Darkness closes in outside the campfire's warm amber light radius (`fireLightRadius` scales from `115` to `300` units with fuel).
   - The fire burns faster at night (`BURN_NIGHT = 0.0135` vs `BURN_DAY = 0.0055`).
   - Waves of forest creatures spawn from the dark treeline (`5 + day * 3` foes per night): fast **Shadow Imps**, mid-tier **Forest Stalkers**, and heavy **Task Brutes**.
   - Enemies march toward the campfire (routing over the arched bridges if they spawn north of the river) to drain its flame, or attack you if you intercept them.
4. **Dawn & Progression:**
   - Surviving until dawn banishes remaining night foes, restores `+35 HP`, and awards `150 × nightsSurvived + fire.fuel` points.
   - Surviving 5 nights (`SURVIVE_NIGHTS = 5`) triggers the endurance victory fanfare (`+500`), while endless survival continues for high score.
   - If the fire's fuel drops to `0` or your HP reaches `0`, the run ends.

## Workspace Data Meaning
- **Projects → Arched River Bridges:** The wooden bridges crossing the whitewater river are named and accented after your active projects.
- **Open & Overdue Tasks → Night Wave Threats:** Stalkers and Brutes carry your workspace's open tasks (overdue tasks first). Slaying them during night defense records the task title in `sim.cleared` so the post-run results card links straight to the tasks you conquered.
