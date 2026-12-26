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
   - **Cinder Titan Boss (Nights 3, 6, 9 and 12, then every third night):** Arrives with an imp escort, resists passive camp turrets (`50%`) and knockback, surges forward with **Cinder Charge** if kited from range, gains super-armor during its telegraphed **Ground Slam** (knocking the hero flat for 1s if not dodged), and enrages below 50% HP. From night 12, an enraged Titan follows its first slam with a wider, separately telegraphed Cinder Echo.
4. **Dawn & Progression:**
   - Surviving until dawn banishes remaining foes, restores `+35 HP`, ticks down portable torch lifetimes, and awards `150 × nightsSurvived + fire.fuel` points.
   - **Hero levels and equipment.** Dawn after nights 1, 3, 5, 7 and 9 grants a hero level with extra max HP and attack damage. Day 3 unlocks Trailcoat. Torin's first upgrade or a surface Titan kill unlocks the forged class weapon. Daily marked cavern caches offer rolled weapons and outfits, including Hearthplate from Day 7 and Rimeweave from Day 10. Equip items from the Hero sheet. Equipment lasts for the run, including when a Wanderer's temporary craft bonus expires.
   - **Milestones.** Surviving night 6 (the end of Act II) awards a Hearth Ward that reduces damage from enemies to the fire. Night 12 is the Cinder Trial. Surviving it masters the class, awards bonus score and opens Valhalla (see "Valhalla" below). Night 6 brings a giant Titan (×1.5 health, ×1.2 damage), drawn from its own rig at ×1.4 the size (`giant` on the foe, `GIANT_RIG_SCALE`).

## Acts (from the original VR game)

Status: built (3.3.3): storm nights, the act frame, Act II's village, Act III's guardian, class skills, Act IV and Valhalla (see "Build order"). Source: the Unity notes under "A Little Fire — Original Unity Reference" in `docs/arcade-game-ideas.md`.

Today a run is one loop repeated. The Titan nights (3, 5, 8, 10) and the Cinder Trial are its only landmarks, and after night 10 it turns endless. The original VR game told the same survival story in four acts of three chapters, each ending in a boss, with Valhalla after the last. This plan brings that shape across **without leaving the valley**: each act changes the seeded world you already know instead of swapping maps. The river, the project bridges and the camps are what make the world yours, and a map swap would throw them away.

### Shape of a run

Four acts of three days. The third night of each act is its boss night. A full run ends at dawn after night 12, close to where the Cinder Trial sits now.

| Act | Days | The valley changes | Goal and boss | Reward at dawn |
|-----|------|--------------------|---------------|----------------|
| I · The Clearing | 1–3 | As now | Night 3: the Cinder Titan, *A Contender* | Armor (as now, after night 1) and the act's class skill |
| II · The Burned Village | 4–6 | The village from Act I burns: smouldering ruins, named after workspace notes | Night 6: *An Even Larger Contender*, a giant Titan | Hearth Ward (moved from night 5) and the act's class skill |
| III · The Cavern | 7–9 | Storms; the cavern is the act's goal | Beat the cavern guardian by night 9, or it climbs out on the storm night | The guardian's chest, and the act's class skill |
| IV · The Long Winter | 10–12 | Snow stays; blizzard nights | Night 12: the Cinder Trial, moved here as the finale | Valhalla opens |

A banner and a short card (the same card as the cave screens) open each act: its fixed name, one line of story, and what changed. Where it fits, the story line names a project or note, for example the project whose bridge leads to the ruins.

### Act II: the burned village

**Built (3.3.3), as a village that changes with the run** (`systems/village.ts`, drawn by `drawVillage` in `passes/camp.ts`). It lies straight out from the fire on a compass axis, 520–760 out, at the end of its own road (`isGround`, 20 wide, cut through the woods beyond the camp's own trees). The axis away from the river comes first, since the bridges and the near camps' roads take the others; the spot must have a clear road (no water, crags or boulders) and a clearing of its own: the most open, dry ground, at least 170 from any wanderer's camp and clear of the river. A blocked axis may turn up to 7°. Its trees and loose stones are cleared from the world for good. Four half-timbered cottages on stone footings carry workspace note titles, each with its door facing a trodden square round Bram's fire; dirt lanes run to the doors and a road leaves toward the camp (`isGround`, drawn as dirt path by the ground bake, so it also speeds the hero).

- **Standing (Act I).** Cottages with a pitched roof, a chimney with a thread of smoke, and lit windows, solid to walk into. A broken split-rail fence rings the clearing with a gap for each lane and the road; fenced gardens run off the cottages' back walls, with woodpiles, barrels, a haystack by the gate and a roofed well on the square (`villageDressing`, derived from the layout, so saves need nothing). Bram keeps his fire in the middle. Tapping him opens a trade panel like the camps' (`nomadTrade`), and the same NPC camera frames him, pulled wider while he is at home so the village shows round him. Beside his one trade a day, NEWS gives a free line per press, cycling through what is true now (`nomadNewsLines`: the cavern's direction, the next Titan, tomorrow's storm or snow, a camp running low or waiting for wood, and a line for the act).
- **Burning (Act II).** At dawn on day 4 the village has burned (the act card says so). Bram got out and wanders the rim from then on, as before. Each ruin has charred wall stubs, two smouldering beams and a patch of embers. Beams are **salvage**: hit like a tree (the action button reads PRY), each gives 3–4 wood and +40 score and never grows back. The gardens, woodpiles and hay are gone, and most of the fence with them; the well's stones stand. Embers burn a hero standing in them (4 health every 24 ticks), so salvage takes care. Half of Act II's raider packs come from the village's side of the valley. The compass shows the ruins by day while beams are left.
- **Remnants (Act III on).** The ruins go cold: lower stubs, grass between them, no embers, weeds in the gardens and bare fence posts. Beams nobody took are still there to salvage, safely.

A save keeps the village whole, burned state and salvaged beams included (`village` in the save; optional, so older saves load and build it from the seed).

### The cavern's length

**3.3.3:** a cavern is 8 chambers, down from 12 (`buildCave` in `cave.ts`): the descent, two fights, the Spring Basin, a fight, then the built crypt from the fifth chamber (`CRYPT_FROM = 4`) through the Quiet Grotto to the sanctum. The traps live on the crypt's stairs and halls, so they now start at chamber 5 instead of 8. The Spring Basin always holds the lake and its sluice, so the drain never cuts off a trapped stair; the Quiet Grotto has a fountain. Two secret walls a run. Foe budgets were tuned on 12 chambers, so `planCaveEncounter` reads a chamber as deep as its place in the descent: the last fight is as hard as before, and fights get harder faster. If no other crypt stair has room, the dart wall shares the boulder's stair below its plate.

### Act III: the cavern as the goal

Builds on the 3.3.3 cavern work: day-scaled foes, the fall and exit screens.

- The cavern opens each day as now. Falling or leaving costs that day's attempt, not the run.
- Beating the guardian ends the act early, and the remaining Act III nights are ordinary.
- If the guardian is still alive at dusk on day 9, it climbs out and comes for the fire on the storm night, with the health it had left.

**Built (3.3.3).** Each day's cavern still has its own layout, but in Act III one guardian waits at the end of every one: its look and name come from a seed fixed for the run (`GuardianState` in `systems/cave.ts`), and it keeps its wounds between visits. It is a true boss: 1,200 health (`GUARDIAN_HP`), about twice a day's cavern boss, and heavier blows. Once a visit has taken 40% of its health (`GUARDIAN_VISIT_SHARE`), it escapes in a short scripted scene (`stepGuardianEscape`): it roars and its shockwave knocks the hero flat, charges off away from the hero, and burrows down into the rock. It takes no damage and makes no attacks meanwhile. Then the chamber counts as cleared and the chest opens, so every visit pays, but no single visit can kill it from full. Killing it in time takes a strong visit on each of days 7, 8 and 9; below 40% it fights to the death.

- The Act III card names the guardian; the cavern's button shows its health left ("ENTER CAVERN · GUARDIAN 60%").
- Slaying it, underground or on the surface, wins Act III (+1,500) and night 9 has no boss.
- Alive at dusk on day 9: the dusk and night banners warn, and it climbs out as the night's boss with the health it has left and ×1.35 a Titan's damage, named on the boss bar. On the surface it moves and fights as a Titan.
- Saves keep the guardian (an optional field).

### Storm nights (Acts II–III)

A storm is a new weather kind beyond `squall`: rain and **gusts** that strike the fire.

- A gust is telegraphed (wind lines and a sound cue across the valley 2 s ahead) and takes 4–6 fuel.
- **Windbreak:** build one at the fire for 3 wood. It lasts the night, blocks gusts and cuts storm burn back to squall level. Brutes target it first, so it is also a decoy.
- Storm burn without a windbreak is ×1.45 (squall is ×1.32).

**Built (3.3.3).** `systems/storm.ts` owns the gusts and the windbreak; `weather.ts` gives each day's burn, and the act table sets which days storm: night 6, and nights 8 and 9.

- Gusts come only at night, every 8–14 s (`GUST_GAP_*`), each announced 2 s ahead (`GUST_WARN`): wind lines across the screen, a "GUST COMING" line and a rising howl. A gust alone never puts the fire out (it leaves at least 1 fuel).
- The windbreak is a fence of stakes on the windward side of the fire. It can go up any time on a storm day, from the fire's action button (it comes before Feed Fire), and comes down at dawn. It has 60 health: brute bites on the fire land on it instead, it loses stakes as it is hit, and it falls when emptied. Other foes still bite the fire.
- Dusk on a storm day warns "A STORM IS COMING · BUILD A WINDBREAK"; the HUD tag reads STORM.
- A save keeps the windbreak and the time to the next gust (optional fields, so saves from before storms still load).

### Mist (Acts I and III)

- Sight falls to the fire's light, torches, wisps and the hero's own small light radius. Foes outside it draw only as eyes.
- Torches and wisps become worth more, and the light work in 3.3.3 carries the look.

### Weather by act

**Built.** Each act sets its days' weather (`ACTS` in `acts.ts`, read by `weatherForDay`):

- **I:** clear, breeze, mist.
- **II:** ash, squall, storm.
- **III:** mist, storm, storm.
- **IV:** snow, snow, blizzard. This is the first snow of the run.
- **Valhalla:** clear, mist, snow, storm, blizzard, round again.

**Mist** thickens the valley's height mist and lifts it over the hero's head (eased in by the renderer, `fogK`), greyed toward daylight, with the fire's clearing kept open. Raiders come out of it closer: night spawns sit at 72% of the usual distance (`MIST_SPAWN`). The damp air slows the fire's burn a little (×0.95), and the birds go quiet.

**Blizzard** is snow with a storm's wind (`isSnowy` and `isGusty` in `weather.ts`): snow piles up, gusts strike at night with the storm's warning, the fire burns at the storm rate, and a windbreak can go up and brings the burn down to snow's.

### Class skills (one per act, Acts I–III)

From the original's special arrows, throwing axe and shields, made passive: no new buttons, each skill changes the attack the hero already has. Act I's comes with the run; each later act's arrives at its first dawn. The act card names it (`NEW SKILL · …`). The menu's HERO page has a slot per skill (I–III) with its line; those still to come are dimmed with the day that brings them. A skill the sheet has not shown yet puts a dot on the HERO button (`newSkill`, against `skillsSeen`); opening the sheet then goes to HERO with that slot tagged NEW (`sheetFresh`). A resumed run counts its skills as seen. The menu's other pages are WORLD (the map, and a row for each place: which way it lies and what it needs, `systems/places.ts`) and SETTINGS, which keeps the live view of the hero wherever its rows leave room. HERO opens with DO THIS NEXT, the most pressing thing just now (`nextStep`); a tap goes to the place or the gear it names. Built in `skills.ts` (the table and tuning); the skills follow from the day, like the act, so saves need nothing new.

- **Ranger:**
  - Fire arrows: a hit sets the foe burning, a bite of 14% of the arrow every 25 ticks for 150 ticks.
  - Explosive tips: arrows burst on a hit (28 reach), like a smaller Mystic burst.
  - Rope arrows: every fourth arrow pins a ground foe for 100 ticks (a boss for 30). Fliers can't be pinned.
- **Warden:**
  - Throwing axe: with no foe in the blade's reach, a swing throws the axe at one up to 130 out, for 80% of a swing. It bites, turns and flies back to the hand. There is one axe, so there is no second throw until it is back.
  - Shield bash: a blow on a foe winding up breaks the wind-up, and the foe reels for 50 ticks. On the Titan it breaks the ground slam (`interrupt` on the foe kind).
  - Hearth shield: standing within 52 of the fire, the Warden takes 60% off every blow on it, from bites, globs, bats and the Titan's slam. A gold ring at the fire shows it while foes are about.
- **Mystic:**
  - Chained bursts: a burst leaps on to the nearest foe past its splash, up to 80 away, for half its damage.
  - Frost ward: foes on the ground within 46 move at 55% speed. An icy ring shows it when foes are near.
  - Ember blink: a blow that would land instead blinks the Mystic 44 away from the nearest foe, then not again for 600 ticks (10 seconds).

### Cave relics

**Built (3.3.3)** in `relics.ts`. The cavern chest gives relics, and they stack: a hero carries up to three (`MAX_RELICS`). Taking one already carried raises it to level II, which is stronger; with three carried, taking a new one asks which to give up, or leaves the new one in the chest. Their numbers combine (`relicStats`: multipliers multiply, additions add).

The chest offers three, drawn from a seed for that visit (`relicOffer`), so a resumed run sees the same offer: one for the hero's class, then two of the stat and camp relics. In Act III the chest is the guardian's, and the third is always the cursed crown. A relic carried at level II is never offered again.

| Kind | Relics |
|------|--------|
| Stat | Heavy edge, Long reach, Basalt lining, Silk lining, Deepwell boon, Dawnlight boon (the old six rewards, now with a level II) |
| Ranger | Pitch fletching (burns last longer), Blast powder (wider arrow bursts) |
| Warden | Rune-bound axe (the thrown axe hits harder), Hearth iron (the hearth shield blocks more, from farther) |
| Mystic | Ember heart (the blink comes back sooner), Storm glass (chained bursts leap farther and harder) |
| Camp | Slow coal (the fire burns slower), Tallow candles (torches last longer), Woodsman's charm (more logs per tree) |
| Cursed | Ashen crown: +40% power for -40 max HP (II: +70% for -60); only in the guardian's chest |

The gear slots round the hero on the HERO page open a fitting room; a green dot marks a slot with something better in the pack. The camera moves closer to the hero in the world, with GPU depth of field where available. Weapon and armor rows show a unique icon for each item. Choosing a row changes the model and shows the trade-off over **Put on**, which applies the change. Relics have their own rows, with the same icons used in cavern chests. The portrait sits above the controls on a narrow viewport and to their left on an expanded viewport, with touch controls to the right of center. Resizing keeps the current selection. HERO also opens the sheet underground, where the portrait uses the cavern and its lantern lighting. It opens the same way up the World Tree, in the dream camp and every realm, without the WORLD page: it shows the valley. The valley's weather, hour and mist stop at the tree too, so a realm looks the same whatever day it is below. The encounter waits while the sheet is open. Every class has four weapon bases, and all six outfits are shared. Common, Rare and Legendary rolls boost a base's attack or guard. Rares add an affix. Legendary rolls add a perk tied to the base. For instance, Rime Staff bursts on a chilled target, Groundwire holds its charge longer, and Rimeweave sheds chill faster near warmth. The fitting room keeps one roll per base; choosing a new roll for that base replaces the previous one.

Each cavern has a marked cache, usually in a side wing. Clear the room to choose one of two rolls or leave both. Caches offer a weapon for the active class and an outfit from Day 1. The first cave offers the class’s early cave weapon and Delver’s Leathers. Hearthplate first appears on Day 7 and Rimeweave on Day 10. Each item has a 0.5% chance to roll Legendary in the campaign. Valhalla raises that to 19% and also increases Rare odds. The final chest still grants relics. Cache offers use their own seed and a claim is saved against the surface checkpoint, so a reload can replay the expedition with the claimed gear and no second pick.

### Valhalla

**Built** (`oaths.ts`). After Act IV the run continues as Valhalla, in place of the old endless mode. The Titan keeps its every-third-night schedule. Dawn on day 13 opens a VALHALLA card (the Cinder Trial won, the class mastered); from then on each dawn offers three **oaths**, drawn from the run's seed and the day (so a resumed run is offered the same), and the world holds still while the panel is up. An oath is sworn for the rest of the run and adds to the score multiplier (shown in green beside the score, and applied to every point scored); refusing all three is allowed.

| Oath | Hardship | Multiplier |
|---|---|---|
| No Torches | Torches gutter out and can't be planted | +0.25 |
| Swift Foes | Foes, the Titan too, move 20% faster | +0.30 |
| Hungry Fire | The fire burns 25% faster | +0.30 |
| Dark Nights | A third more raiders a night | +0.30 |
| Lone Road | No camp, Bram included, will trade | +0.25 |
| Glass Hero | One hit point, double damage | +1.00 |
| Cold Hearth | The fire takes no wood at night | +0.35 |
| No Bridges | The bridges are barred at night (by day you roam; be home by dusk). At nightfall they catch fire, rails and deck, so they read as barred (`bridgeFire` in the renderer) | +0.30 |
| Open Ground | No windbreaks | +0.20 |
| Lantern Bearer | No torches, but a warm light goes with the hero. Not offered with No Torches (`EXCLUSIVE`) | +0.20 |

**The oath screen**, after Hades' boon choice (`drawOathPanel` in `passes/hud/overlays.ts`, `oathLayout` in `sim.ts`): three tall cards rise in one after another over a dimmed world. Each card's frame and label show its weight (`oathTier`: light under +0.30, heavy, dire from +0.60), with a medallion icon, the name, the hardship and the bonus. The first tap raises a card and shows its flavour line (`quote`) in a strip below; a second tap on the card or the strip swears it (`oathFocus`), since an oath lasts the run. On a keyboard 1–3 swear at once, the arrows raise a card and Enter swears it. The oaths already sworn sit as small medallions under the title. After the oath, the story ticker (its own row under the banner, `tellStory`) carries a line of Valhalla's story (`valhallaLine` in `acts.ts`, one names a cottage of the burned village). The runestone by camp opens the story so far (`storySoFar`, `readRunestone`) as a `lore` story card that holds the world still.

**Valhalla mode.** Once a player has reached Valhalla, the title screen shows a VALHALLA toggle (or `V`). A run started with it on is a Valhalla run (`valhallaRun`): the acts play as usual, but oaths are offered from the first morning (after the Act I card) and at every dawn. Reaching Valhalla is remembered with no new host storage: every save carries `valhalla: true`, and when a run ends the stored value becomes a small record (`{ v, kind: "record", valhalla: true }`, `ValhallaRecord`) in place of nothing; `checkSave` treats the record as no saved run. Sworn oaths and the Valhalla-run flag are saved (`oaths`, `valhallaRun`).

**The afterlife look** (`sim.afterlife`): a Valhalla run, any run past the Cinder Trial, and the title screen while the toggle is on. The renderer eases it in (`hellK`): the sky burns ember red by day and blood dark by night, the grade pushes reds and pulls greens and blues down, embers and ash drift over the screen (unless it snows or rains), and the world burns, as the VR game's Valhalla set vegetation alight. `passes/afterlife.ts` puts small voxel flames (the campfire's fire, in its `lite` build: a core, two body cubes and a spark) on a mesh's upper vertices, spread as far apart as they go (cached per mesh): six on each tree's crown, swaying with it; six along each bridge; four on the tent's ridge; three on crags, ruins, runestones and cave arches. Every other fence post carries one. Trees, bridges, fences and the tent are charred dark under them. The flames cost about 0.7 ms a frame at the camp on desktop (about 1.2 ms before the `lite` build).

### The World Tree and the Bifröst

**Built** (`systems/realm.ts`, `systems/realms/bifrost.ts`, `dream-camp.ts`, `passes/realm/`, `passes/world-tree.ts`). The cavern goes down; the World Tree goes up. The whole plan, later realms included, is in `REALMS-PLAN.md`.

**The fire rule.** The hearth never leaves the valley, and by default the hearth waits for the hero. The Bound Ember oath keeps it burning outside the dream camp. Going in is free. The valley stands still while the hero is inside: the trip reuses the cavern's `suspendSurface`, so the clock, the fire's burn and every surface system wait. Out on the bridge the ember is everything: it burns down (0.25 a second), its fuel sets the lantern's light (`emberLight`), and the bridge only takes colour where a light reaches. If it goes out, the hero wakes by the hearth (which has only lost what was taken) and the bridge is closed until dawn. Fire left in the lantern goes back into the hearth, from Heimdall or by walking back out through the camp's doorway.

**The dream camp.** Through the root the hero wakes in a dream of their own camp at the tree's roots (`DREAM`): the valley's camp again, with the tent, runestone, crags, trunks, stones, torches and windbreak standing round the reflected hearth exactly where the run's seed put them round the real one (`RealmSystem.reflection`; only the arches' and doorway's own spots are cleared). They stop the hero as they do at home. The hearth's flame is the real fire's, and Ratatoskr sits on the runestone. The ember is taken there, `EMBER_STEP` (10) at a time into a lantern that holds `EMBER_MAX` (30), refused when the real hearth would keep less than `HEARTH_KEEP` (35). Nothing burns in the camp. An arch stands on the rim for each realm; the Bifröst's is a window of rainbow light, and the hero steps out of the same window onto the bridge. No arch opens for an empty lantern. The day's expedition is spent on going through an arch, not at the door, so a hero can look in, take nothing, and walk back out. Ratatoskr and the branch arches guide the choice of expedition. Muspelheim lets the hero return a share before setting out.

**The root.** A root of the World Tree breaks through the rim at dawn of Act II (`ROOT_DAY` 4): two great roots arching into a doorway that faces the camp, with the trunk rising behind. It is placed with the world from its own seeded roll, on a compass axis clear of the cave mouths, the village, the river, trunks and rocks, and moves nothing. When the Act II card closes the camera flies to it as it breaks the ground (cutaway `tree`, once a run; Reduce Motion gets only the banner with its direction). It is on the map and the compass, bright on days it can be climbed, and the MAP button calls in its colour until the hero first goes in. The arch and trunk stop the hero only. Each day is one expedition: the cavern or the bridge (they share `caveAttempted`), so in Act III a day spent on the bridge is a day the guardian is not wounded.

**The Bifröst.** A bridge of light from the tree's first branch to Heimdall's gate: seven stretches over the void, on the cave's tiles like the other realms (see "Realms built of rooms"). Spans of light join stone piers, and a pier's gate stays shut until its fight is won.

| Stretch | What it asks |
|---|---|
| The First Span | The first snuffer, and the first post to light |
| The Watch Pier | A fight in the open, beside a post |
| The Wind Fork | Race the wind up one arm for three ember, or take the sheltered one |
| The Cold Pier | The biggest fight. Snuffers go for the posts too |
| The Broken Span | Cross on sliding shards of the bridge |
| The Last Light | The Great Snuffer |
| Heimdall's Gate | Six colours up to Asgard |

- **Posts.** Five rune posts cost 2 ember each, stay lit for the run (saved), hold the ember while the hero stands in their warmth, and shelter from gusts (3 ember, telegraphed 2 s ahead).
- **Snuffers** are burned-out flames. They latch onto the lantern and drink until struck, or go for a lit post and put it out if nobody stops them. They do no harm to HP.
- **Falling.** A step off the bridge is caught by the light at the last pier, for 4 ember.
- **The Great Snuffer** takes 30% of a blow. In the dark, the outer platform falls away and it drinks the lantern up close. One lit post brings the platform back. Both at once burn it open for four and a half seconds, then go dark.

**Heimdall's gate.** He judges the ember, never the hearth (`giftTier`): 12+ fuel is bright, 6+ steady, less faint, and three or more lit posts raise it a step. Every crossing earns his word: tonight's raiders all come from the side he names (the dusk ticker repeats it). Steady adds a rainbow shard (36 fuel into the hearth). Bright adds Gjallarhorn: a third fewer raiders tonight. A flash of light sets the hero down by the fire with a card.

**Route choices.** Each split rejoins before the destination.

| Realm | Left | Right |
|---|---|---|
| Muspelheim | Straight on past the terraces | Out over the crust at low tide for the chest |
| Bifröst | Race the wind for three ember | Sheltered crossing |
| Niflheim | Straight over the lake | Into the frozen longship for the chest |
| Jötunheim | Straight under the table | Climb into a sleeper's pocket for the chest |
| Svartalfheim | Spend three at the gate forge | Spend six at the rune forge for a later bonus |
| Helheim | Take the lost pack from the one who wears it: four more wood | Leave it: the fire costs four |

**Realms built of rooms.** All six realms are fights like a cave run, on the cave's tiles: rooms in order, gates that stay shut until a room is won, a boss that turns on the realm's rule, then the keeper. A full trip takes a bot 30 to 100 seconds, less for the Keeper class.

- Foes cost HP. Falling by HP or by ember wakes the hero at the hearth, which keeps burning.
- Each kill leaves a cinder worth 1 ember, up to 5 a room.
- Ratatoskr waits by a room's way out (`systems/messenger.ts`). Once the room is won he gives a hint about the next one, then runs on ahead. He is company only: no foe or rule sees him. He skips two of Helheim's rooms.
- Each trip ends face to face with the keeper. Ember and HP hold still, the keeper speaks, and a second later a button offers the way home. Nothing leaves until the player presses it.
- Forges, winches, vents and other props stay out of the lane before a gate or a bridge. A test checks every room; the giant asleep on the Cliff Stair is the one exception.
- What can be used is marked everywhere (`passes/usable.ts`). Across the room, a pale band of light sweeps over it every 3.7 seconds. Within reach it gets a thin outline and a pointer, grey when it can't be used yet. A spent thing loses both. The calm setting swaps the sweep for a faint still edge. That pale light means "usable" and nothing else.
- In the realms the button and the marks read one list, `RoomRealm.uses()`, so they can't disagree. The valley and the caves list theirs in `passes/usables.ts`, in the button's own order. Trees, foes, loot and a burning fire are never marked. Camp folk already carry names. A cracked wall shows only its near mark, so it stays a secret.
- A root at the way in leads home with the lantern's fire and no gift.
- Svartalfheim spends ember. Lighting a forge (3, or 6 for the rune forge) opens the way, mends a fifth of the hero's HP, heats the floor grates and starts the drop hammers. A husk's plate takes about a fifth of a blow until heat or a hammer softens it. The Unfinished takes 30% until it is lured over a slag channel (2 ember). A vault (4 ember) holds the day's cave gear.
- Muspelheim fills the lantern instead, and bursts it after a second and a half at the brim. Venting costs six heat, needs ten, and hits everything within 80 units. Lava covers the low crust and each half of the causeway's slabs in turn, with a glow in the cracks as warning. A cinder brute goes off shortly after it falls. Surtr is a test, not a kill: dodge his blade until it sticks, then vent beside it, three times.
- Jötunheim's button shuts the lantern. Open, it burns double. Shut, it burns half, wargs lose the hero, and a warg caught unaware takes nearly twice the damage. Sleepers are terrain: open light within reach, a fight beside one, or a crow left to watch for three and a half seconds all stir them, and a woken one slams three times. The last giant always wakes: his hand breaks the causeway but never cuts it, and he aims better at an open lantern.
- Niflheim burns the lantern double. A hot spring feeds it back for eleven seconds, then goes cold, and softens the ice nearby while it is in use. Thin ice drops anyone who stands on it for under two seconds, for blood and two ember, and freezes over after eight. Thralls stay frozen, and nearly unhurt, until the lantern is close, then are brittle for a moment; led onto ice, they drown. Gusts in the squall blow east and take ember, but not behind a rock. The brood strikes from three pools along a marked line: if it lands on sound ice, its head sticks.
- Helheim starts at the cavern altar, and is short and quiet on purpose. The dead stand still in any light and take half damage there. Every seven seconds the lantern gutters for two and a half, and they come. Holding it high (2 ember) burns those near and keeps them off for three seconds. Corpse candles never gutter. One of the dead wears the hero's coat and only watches until struck; it carries the lost pack, which sets Hel's terms. A bell calls the ferry over the river of blades. Garmr is chained to his post: fight him, stay beyond the chain, or feed him six ember and walk past. Hel's bargain can be declined.

**Lasting gifts** rise once, on a second full clear: the Giant's Hearthstone adds 15 and then 25 to all the hearth can hold, on top of upgrades, and the Dwarf-forged Grate takes 30% and then 40% off gusts and brute bites. Going home by the root gives no gift.

Return reports retain the destination, outcome and actual hearth gain after caps. For a day after, each wanderer camp has a line about the trip the first time the hero comes by (`campTalk`), and Ratatoskr hops when the hero climbs back up.

The dream camp shows the valley's own camp: the same trees, stones, tent and runestone, where the seed put them. The Bifröst's arch holds a rainbow window that ripples as the hero nears it and after they step through.

### Surfaces and weather on them

A face's finish (`FINISH` in `pixel/raster3d.ts`) says how it takes light: metal, ice, gloss, crystal, wax or thin. Metal and gloss also carry wear. Blades, gilding and trim are polished; plate and fittings are brushed; old iron, hafts and forge work are worn; carved stone in the realms is satin. Wear widens and fades the glint and the reflection.

Rain wets the ground and what stands on it. Matte things darken, worn metal smooths and shines, drops ring on the ground and the river, and the film dries off after. The wet patches belong to the ground, not the camera.

### Touch

A drag steers, a tap walks or acts, and a quick swipe dashes the way it went: 24 pixels or more, finger down to finger up within 13 ticks (`FLICK_REACH`, `FLICK_TICKS`). The dash button still works and they share one cooldown.

### What we are not porting

- **Map swaps** between acts (dissolve, new prop pool, moving lake). The valley changes in place instead.
- **The full eight-weather list.** Storm, mist and blizzard on top of today's four cover it; tall grass stays scenery.

### Decisions (2026-12-01)

- **Run length:** 12 nights, four acts of three days (about 18 minutes).
- **Hearth Ward:** unlocks at dawn after night 6, the end of Act II, as the reward for beating the giant Titan. It no longer unlocks after night 5.
- **Snow:** saved for Act IV. No snow falls before day 10, so the Long Winter is the first snow of the run. Penguins, which snow draws in faster, arrive in numbers with it.
- **Workspace data:** a light touch. Act names and story lines are fixed. The village ruins and the act cards mention project or note names where they fit, as bridges and camps already do.

### Build order

1. ~~**Storm nights and the windbreak.**~~ Built: see "Storm nights" above.
2. ~~**Act frame.**~~ Built: `acts.ts` holds the act table (names, first days, each day's weather, accents), boss nights (`isBossNight`: 3, 6, 9, 12, then every third night), the giant Titan on night 6, boss names, the night banners and the act cards. `night-waves.ts` now reads its milestones from it (Hearth Ward after night 6, mastery and the Cinder Trial on night 12). The act's numeral leads the HUD's day label. Acts II–IV open with a card at dawn on their first day, the same story card as the cavern screens (renamed from `caveOutcome` to `storyCard`). Act I's opens a new run started from the title screen (`requestNewRun`), naming the road to the village; a resumed run shows none. Act II's card names the first project. Night 9's boss is the guardian (step 3). The act follows from the day, so saves need nothing new, and a resumed run shows no card.
3. ~~**Act III, the cavern as the goal.**~~ Built: see "Act III" above.
4. ~~**Act II, the burned village.**~~ Built: see "Act II" above. It grew into a village that stands in Act I, burns for Act II and lies in cold remnants after.
5. ~~**Class skills.**~~ Built for all three classes at once: see "Class skills" above.
6. ~~**Act IV and Valhalla.**~~ Built: see "Valhalla" above. Act IV itself (its card, snow every day, the Cinder Trial on night 12 and mastery) came with the act frame.

Each step runs `npm run arcade:fingerprint` before and after. Steps that change gameplay are expected to move `hash`, and the change must be explained in the PR.

## Save and resume

Status: built (`save.ts`, the sim's "Saved runs" section, the registry's `persist` / `suspend`). A 12-night run is about 18 minutes, longer than many phone sessions, so a run has to survive closing the arcade, switching apps and restarting the app.

### When the game saves

1. **Dawn checkpoint (always).** Each dawn already banishes every foe, clears projectiles and ends any cave trip, so the world is at its simplest. The run is saved right after the dawn bookkeeping: level-ups, score, weather, act changes.
2. **Daytime save (on leaving, and every 30 s).** When the arcade closes or the app goes to the background during the day or dusk, outside a cavern and with no card open, the run is saved where it stands (`suspend()`). The same save is also taken quietly every 30 seconds of daytime, because a phone can kill the game without warning. Day has no foes, so this costs little more than a dawn save.
3. **Night and cavern: replay from the last surface save.** The expedition itself is not saved. A gear-cache claim writes its loot and equipped gear into the pre-entry surface snapshot, including the day of the claim.

**Losing ends the save.** Game over deletes the saved run before the death screen shows. Falling in the cavern is not game over (you wake by the fire), so it keeps the save.

**Known give:** closing the app at night to replay it from dawn is possible. That fits a cozy game and is not worth fighting. If it becomes a problem, add a "night begun" flag that counts a skipped night as a fire-damage penalty on resume.

### What a save holds

A versioned JSON object, `LittleFireSave` in a new `save.ts`, with `v` and the game's build. It holds only what cannot be rebuilt:

- **World inputs:** the project list the world was built from (ids, names, biome data) and the seed. The world is generated from the projects (`seedFromProjects`). A workspace edit between sessions must not move the river or rename a bridge mid-run. A new run uses the live projects again.
- **Run:** hero class, day, phase, `cycleTick`, `nightsSurvived`, weather, `snowCover`, score and its counters (`treesChopped`, `foesSlain`, `tradesMade`, …), act state once acts exist.
- **Hero:** position, hp, wood, level, equipment owned and worn, `hasForgedWeapon`, and the cave relics carried (`relics`; optional. A save from before relics carries one `caveReward`, read by name as the first relic).
- **Camp and fire:** fuel, level, the upgrades, the boons and the Hearth Ward.
- **World changes:** each chopped tree's id and regrowth timer (trees are regenerated from the seed, so only the changes are stored), torches and their nights left, wood drops, and each wanderer camp's level, max level and stack fuel. Also the rim event, Bram's quadrant, and the cavern's entrance and `caveAttempted`.
- **Random state:** see below.

It does not hold foes, projectiles, particles, pops, penguins, the camera or any open card. They are empty at a checkpoint or rebuild themselves. Penguins come back from the river.

### Random numbers

`sim.rand` is `seededRandom` (`pixel/terrain.ts`): the same sequence as `mulberry32`, with its one-number state readable and settable. The save stores that number, so loading the same save twice plays the same way every time (tested).

A resumed run is not guaranteed to roll exactly like the unbroken run would have. Particles and ember effects draw from the same generator, and particles are not saved, so later rolls can shift. The player cannot tell, and saving particles is not worth it. Moving effects to their own generator would fix it, at the cost of a `hash` fingerprint change.

### Where it is stored

Reuse Angler's path rather than add a second one. Angler saves its tank through `persist()` on the registry sim and `anglerSave` in `GameCreateEnv` (`shared/arcade/registry.ts`). Make that generic: `GameCreateEnv.save?: unknown`, `persist?(write: (save: unknown) => boolean)`, and a `saveKey` on each `GameEntry`. Each game then checks its own save's shape and `v`, so Angler moves across unchanged.

- **Desktop:** `ArcadeView` stores it with the renderer's `storage`, keyed by game and workspace (`saveScope: "workspace"` on the registry entry; Angler's tank stays one per device under its old key). Leaving the game (`dispose`) saves where the run stands.
- **Phone:** the game runs in a WebView (`scripts/arcade-play/gpu-arcade-standalone.ts`). The boot payload carries the save in. The page posts `{ type: "save", save }` out (a null save clears it), and `WebViewArcadeView` stores it with `setMeta`, keyed by the active workspace (`getActiveSource()`). On `pause`, which the app sends when it goes to the background or the screen loses focus, the page saves the run where it stands and posts it at once. The boot payload re-reads the save on every reload, so a WebView the system killed in the background resumes the latest save.
- **Harness:** `npm run arcade:play` keeps the save in `localStorage`; `clearSave()` in the console forgets it.

One saved run per workspace. Saves are not synced between devices.

### Title screen

When a save exists, the title shows **CONTINUE · DAY 7 · RANGER** (with the act name once acts exist) above class selection; Enter continues on a keyboard. The start button becomes **NEW GAME**. Starting over takes two asks: the first turns the button into "TAP AGAIN TO START OVER" with "YOUR DAY 7 GAME WILL BE LOST" above, so a stray tap cannot lose a run.

CONTINUE plays the saved run at once. It used to show the run behind the title first and play on a second press, but a new player took the first press for a dead button (2026-12-25).

### First steps

`systems/first-steps.ts` watches day 1 of the first game on a device (no best score, and no save past day 1) and names one thing to do at a time: move, walk to a tree, chop, pick up the wood, take it to the fire, feed it. It asks for nothing the player has already done, and is silent from the first night. The line is drawn under the top rows (`drawGoal`), and the thing it means has a gold pointer over it and a gold picture on the compass.

### Compass

`passes/hud/compass.ts`: pictures round the edges of the play area, with N, E, S and W. Each stands where a line from the hero to its place leaves the screen, so what is behind is at the bottom. A place in sight has none, unless it is a warning. Pictures that would touch slide apart along the edge, and the most pressing keeps its words when two would overlap.

### Old saves

Tuning changes often. A save with a different `v` is not migrated: the title shows "YOUR SAVED RUN IS FROM AN OLDER VERSION" once, then clears it. Bump `v` whenever the saved shape or its meaning changes. Migration can be added later if runs get long enough to be worth keeping across updates.

### Tests

- A daytime save puts the run back exactly, and saving the resumed run gives back the same save.
- Two loads of one save play a full day and night identically.
- Leaving at night or in a cavern writes nothing new; the quiet 30-second save happens by day.
- Game over clears the save. A cavern fall keeps it.
- Changing the workspace projects between save and load keeps the saved world (the same bridge names and river).
- A save with an unknown `v` is refused and cleared.
- Asking for a new run with a save waiting needs a second ask; Enter continues.

These are in `save.test.ts`. When acts land, their state (act, oaths) goes into the save, with a `SAVE_VERSION` bump.

## Next: weather, gameplay and story (planned 2026-12-04)

The list to work through before the overlay map, easiest first. Strike an item through and point to its section when it is built.

1. ~~**The run's ending.**~~ Built: `epilogueCard` in `acts.ts`, opened by `openValhallaDawn`, with the VALHALLA card after it (`valhallaAfterCard`). An epilogue card at dawn on day 13, before the VALHALLA card: one story line, then what the run did (trees felled, raiders turned back, trades made). It is the same story card the acts use.
2. ~~**Ash weather in Act II.**~~ Built: `ash` in `WeatherKind`; `pickWeather` drifts the shared ash particles everywhere, the renderer adds half a misty day's haze warmed toward smoke (`ASH_DAY_FOG`, `ashK`), the HUD tags it ASH and the birds mostly go quiet. A new weather kind, `ash`, on Act II's first day in place of `clear`. Grey flakes drift down slowly, the haze is warm grey and the sky is dimmed. It reuses the snow particles, the mist fog and the sky tint. The fire burns a touch slower (×0.95, like mist), and no snow piles up. It is mostly mood: the village still smoulders.
3. ~~**More story between the act cards.**~~ Built for Valhalla, the one stretch with none: `valhallaLine` after each dawn's oath (see "Valhalla"). The acts' dawns already had theirs. The dawn banner already carries a line on most days (`dawnLine`), so this is only about filling gaps, such as days 4, 7 and 10 when the act card runs long, or a line that names a project. Low priority.
4. ~~**More Valhalla oaths.**~~ Built, with a new oath screen: see "Valhalla". No Bridges became night-only, so a hero caught on the far bank is never cut off from the fire for good. Add four that change what the player does, not only numbers. Candidates: No Bridges (project bridges are closed), Cold Hearth (no feeding the fire at night), Lantern Bearer (no torches, but the hero glows), Open Ground (no windbreaks). Pick the final list before building. Each moves the fingerprint `hash`.
5. ~~**Lightning on storm nights.**~~ Built (`stepLightning`, `strikeTree` in `sim.ts`; tuning `LIGHTNING_*`): every 40 to 100 seconds on a storm night, a strike on a standing tree within 320 of the hero and outside the fire's light. The tree burns (charred, with flames) for 4 seconds, then falls as logs that count as no chop. Within 26 of the strike the hero takes 15. There is no grass fire: the risk is standing too close. The rest of this entry was the plan: A seeded strike on a tree every minute or two, never inside the fire's light ring. The tree burns, then falls as a free log; a strike near camp lights the grass, which a windbreak protects against. Both a reward and a risk.
6. ~~**The aurora doing something.**~~ Built: the northern lights come out on two snowy nights in three (`auroraTonight` in `weather.ts`, seeded by run and day, so the sky and the sim agree). Those nights bring 0.8× the raiders and say so in the night banner. The plan was: Snowy nights with the northern lights bring fewer raiders (about 0.8×): a calm night as a gift in the long winter. Or it stays pure scenery; decide when building 5.
7. ~~**A note in the ruins.** In Acts III and IV, one charred sign or grave in the village remnants. Walking up to it shows a line naming the burned project. Found, not required.~~ Built: a charred sign on the square (`ruinSign`), with an ember in it until read. It names the first cottage (as Valhalla's line does), gives +50 once, and `noteRead` saves with the village.
8. ~~**Save migration.** Upgrade saves field by field with defaults instead of discarding any save from an older `v`, and discard only when a change cannot be mapped. Do this before the map, whose fog of war changes the save.~~ Built: `migrateSave` runs `MIGRATIONS` steps (keyed by the version they upgrade from) up to `SAVE_VERSION`, and clears only a save from a newer build or one a step cannot map. The fire, upgrades and boons are laid over a new run's, so new fields there need no step.

## The enemy pass (2026-12-04)

Four additions so places and acts have foes of their own, each in `foes/` with tests in `foes-roster.test.ts`.

- **Bone dancers** (`foes/skeleton.ts`, caves). A troupe of three lies dormant in a cavern hall from the second chamber down (`cave-encounters.ts`). Every dancer keeps one four-beat phrase off the sim clock (`danceBeat`, `DANCE_BEAT` 22 ticks): shuffle left, shuffle right, lunge, strike together through the shared wound-up strike, so the reach shows on the ground and the count can be learned. Each troupe comes with a hollow shaman, its caller: while it lives within `RAISE_R` (220), a killing blow only drops a dancer into a bone pile (`BONE_PILE_TICKS` 200) that takes no damage and that the hero's aim passes by (the `ignored` hook, read by auto-target, aim assist, the axe and the cleave), and the pile rises at 60% health, again and again, with violet motes off it. Kill the caller first. Without one, a dancer collapses once, its pile falls to any blow, and left alone it rises a last time. (Added after the Duo: auto-target finished every pile at once.) Bone keeps its colour underground. The dance is our own steps.
- **Ember thieves** (`foes/thief.ts`, Act II on). They ignore the hero, scoop `THIEF_STEAL` (22) fuel from the fire into a glowing sack and run straight out. Caught, the sack spills two logs; past `THIEF_ESCAPE` (380) they are gone, unscored, with a banner. 10% of raiders on nights 4–6, 4% after.
- **Snow lurkers** (`foes/lurker.ts`, Act IV). They travel under the snow, only the ridge of the back and a puff of powder showing, take half damage while buried, and burst out in a leap when the hero comes within `LURKER_BURST_R` (42) or strikes the drift. 14% of raiders on snowy nights from night 10.
- **Champions** (`champions.ts`). From night 3, 4% of surface raiders rising to 10% come as a named champion ("SWIFT STALKER"): drawn a size up, glowing brighter, with a gold label, 1.8× health and one trait: swift (1.45× speed), warded (takes 60%), brooding (splits into two plain imps) or hulking (twice the health again). A kill pays three times the score and an extra log. Never titans or thieves, never underground.

## In development: the overlay map

Status: hidden again behind `MAP_OVERLAY_ENABLED` (sim.ts, false) after trying it on the Duo on 2026-12-04: the full MAP panel still felt better. Everything below is built and kept. The fog moved to the full MAP panel, where it is always on: a new run knows only the fire's clearing (no roads), and the map fills in as the hero walks. A see-through line map drawn over the world while play goes on, like Diablo's automap, instead of the full MAP panel that covers the screen. Drawn by `passes/hud/map-overlay.ts`.

- **Built.** Centred on the hero at `OVERLAY_SCALE` (0.22) of the 3D view, out to 620 world units, and turned and tilted like the camera: the camera's ground axes at the hero are measured each frame with `toScreen2D`, so a road that leads up the map leads up the screen. It shows the world's edge, roads, the river, bridges, the village (dark once burned), camps, cave mouths (bright when open), torches, the fire and its light ring, foes (bosses larger) and the hero. Play, input and saves carry on under it; it costs about nothing to draw. Not shown in the cavern, which keeps its own map.
- **Readability, heading and pointers (2026-12-04).** Every line and marker has a dark outline; roads and the river are two pixels wide; the forest is a soft wash instead of a stipple. Two zooms (`OVERLAY_ZOOMS`, 0.22 and 0.11). The hero is an arrow the way they face. The fire, the village, an open cave, Bram and found camps sit as arrows on the map's edge with a distance in metres when off it; the fire's pulses at dusk and night.
- **Fog of war (2026-12-04).** `fog.ts`: a grid of 32-unit cells, revealed within `FOG_SIGHT` (150) of the hero every 6 steps and saved as hex (`fog`, optional, so no version bump; a save without it starts afresh with its found camps). A new run knows only the fire's clearing. The overlay draws only explored ground; foes show only within sight or the fire's light (bosses always). Edge pointers for the cave and Bram wait until their ground is explored. Unexplored ground lies under a dark shroud on both maps (the overlay scans 3px blocks back into the world; the full MAP panel draws the grid's rows), and the full map hides unfound camps, caves and Bram, and foes out of sight, the same way.
- **Controls when enabled.** Tab goes off → near → far → off; M opens the full map. On touch the MAP button goes off → near → far → full map → off (`cycleMap`).
- **If it comes back.** Tune the scale and reach on the Duo against the full map, which players preferred; the readability pass, fog of war and the button-order test (`fog.test.ts`, skipped while the flag is off) are done.

## Code layout

- **`sim.ts`** runs the tick (`step`), starts runs, builds the world and handles the hero and input. Everything else is a system in `systems/`, each taking only the slice of `SimCtx` it names (`systems/ctx.ts`). The foe loop is `systems/foes.ts`.
- **`foes/`** has one file per foe kind; `FoeArchetype` in `foes/types.ts` documents every hook. A new kind is a new file plus an entry in `FOES`.
- **`world/`** generates the surface from a seed and the projects; `world/terrain.ts` answers height, zone, river and bridge questions.
- **`render.ts`** sets up the camera, light and frame context; the drawing is in `passes/`, listed in draw order in `passes/index.ts`, with the HUD in `passes/hud/` and the cavern in `passes/cave/`.

Before and after any refactor, run `npm run arcade:fingerprint` (about 15 seconds). It prints four hashes (`hash` for gameplay, `world` for generation, `pixels` and `screens` for drawing); a behaviour-preserving change must leave all four the same. The full history of the split is in `docs/archive/little-fire-extraction.md`.
