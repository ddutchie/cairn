# A Little Fire — cavern network

Goal: the caverns should read as one connected cave and dungeon system, not
a chain of rooms. The target is the "90%" bar set on 2026-11-30, after the
tidy-up in 791eb7f7.

## Where it stands

`buildCave` (`shared/arcade/little-fire/cave.ts`) lays out 12 chambers in a
single north-running chain. Each chamber is joined to the next by one
winding passage. Each chamber also has a side spur with a spring pocket and a
short dead-end gallery. Every third chamber has a gallery link that loops out
and back into the next one. All chambers sit at floor level 0. Relief
(terraces, pits, a chasm, balconies) varies the inside of a room, but the
system as a whole is flat.

What makes it feel like a chain:

- One route. Apart from the occasional gallery link there is no choice of
  way, and nothing ever loops back to somewhere you have been.
- No depth. You never go *down*. Every room starts at the same level, so
  ledges are features rather than layers of the cave.
- One building material. Ruined courtyards are props set on cave floor. There
  are no built corridors, doorways, stairs or rooms, so "dungeon" never comes
  through.
- Same-shaped passages: 4–5 tiles wide, the same meander, the same length.
- Nowhere to orient. The player can't see how the parts relate, so even the
  loops that exist go unnoticed.

## What the code requires (keep these, or change them on purpose)

- **Northward progression.** `cave.index` advances when the hero crosses
  `next.origin - 72`. Encounter gates are horizontal lines: `caveSolidAt`
  blocks everything at `y >= closedGateY`. The camera looks north. Scenery is
  bucketed and culled by `y`. → Keep a north-running spine and add width and
  depth around it. A fully 2D graph would mean rewriting the gate, camera and
  culling models.
- **Autopilot.** `caveTravelTarget` follows each region's `passage`
  polyline. → Route it by `CaveFlow` to the next gate (or the chest) instead,
  so it copes with forks.
- **Camera height.** The camera is fixed at z 155 over level 0. → It must
  follow the hero's floor level before chambers can sit lower.
- **Chunk baker.** Wall rules (a low south lip, a tall north slab, side slabs
  in runs) are written for rock. → Built walls need their own material
  path.
- **Tests.** The connectivity test, the full-cavern walkthrough and the
  `arcade:sim` cavern clears must stay green after every phase.

## Phases

Each phase ships on its own, keeps every test green, and gets a changelog
line.

### 1. Descend: every chamber sits deeper than the last

**Status: done.** Chambers step down `CAVE_DESCENT` (12) at a time, to −132
at the sanctum. Every floor cell carries a `base` level, and ledges, water,
wall tops, perch bands and crystal perches are measured from it. Passages
are stairs of 3-unit treads with pale nosings and a wall lantern at each
tread. The camera eases to the hero's floor level.

- Give each chamber a base level that steps down through the run: 0, −6,
  −12, … to about −60 at the sanctum. Passages between chambers become
  stairways: 3-unit treads cut into the passage, with a landing halfway.
- The camera and its focus follow the hero's floor level, smoothed. The mist
  layer, the lake and the water levels (−4, −8, −14) become relative to the
  room's base level.
- Wall height grows with depth, so the lower halls feel vast.
- Done when: the hero visibly walks down into the earth, and every existing
  test passes with the levels offset.

### 2. Braid the spine: forks, loops and side wings

**Status: done, except shortcuts back.** Each stretch outside the first, the
last, the gallery-link bands and the sluice band can get a side tunnel: a
2-tile stair from the far corner of a chamber to the next chamber's mouth,
running through a lamplit grotto with two pots and two crystals. A tunnel is
carved as a dry run and dropped if it would come within a tile of the main
passage, so the two routes never merge. Every cave has 4–5 tunnels plus its
4 gallery links (8–9 loops). The connectivity test walks each tunnel without
setting foot on the main passage. The main passage varies between 1, 2 and 3
tiles of half-width, staying wide at the mouths and on landings. The
encounter gate is also drawn across each tunnel. Autopilot still follows
the main passage, which is always there. Shortcuts back move to phase 3:
walking south is never gated, so they only matter with one-way drops between
layers.

- Between consecutive chambers, generate one to three routes instead of one.
  The **main passage** is as now. There is often a **side tunnel** (narrower,
  2 tiles, darker, with a pot cache or a spring). Sometimes there is an
  **upper gallery** (see phase 3). All of them meet at the next chamber's
  mouth, so the encounter gate still works.
- Some depth bands get a **wing chamber** beside the main one (east or
  west). It's a smaller room with its own small encounter and loot, joined to
  the main chamber and to the next passage. That makes a loop.
- **Shortcuts back.** Once a chamber is cleared, a sealed door or a rubble
  slope opens toward an earlier chamber, so a cleared stretch can be crossed
  quickly. (This builds on the secret-wall code: `hits`, `hidden`.)
- Passage widths vary from 2 to 5 tiles, with chokepoints and wider
  "landings" where fights can happen.
- Autopilot switches to flow routing.
- Done when: every cave has at least 3 loops (a cycle check in the
  connectivity test), every band has two or more routes, and the sim still
  clears every cavern.

### 3. Layers: upper galleries that cross over

**Status: done, except the foe roles.** In most gaps between chambers (7–8
of 11 on average) an overpass climbs from the corner of the chamber the main
passage swings toward, rises `OVERPASS_RISE` (18), crosses the passage on a
two-tile bridge, and steps down into the opposite corner of the next chamber.
It is carved as a dry run and kept only if it reaches the far end, touches no
tunnel or gallery, and meets the main passage only by bridge or across a
cliff. Bridge tiles are `decks`: a second walkable level over the passage
floor. `caveSurfaceAt(floor, decks, key, z)` picks the level from the
walker's height, so collision, cliff lips (the deck's open sides act as
rails), `surfaceZ`, `caveBaseAt` and `CaveFlow` routing (deck tiles are their
own nodes, joined at tread height only) all work on both levels. Decks bake
into their own chunk layer, which the renderer drops near the hero while
the hero is beneath one. Overpasses end at chamber floor level rather than on
a balcony. Spitters holding galleries and crawlers changing levels are left
for later: climbers never step up onto a deck.

- Ledge walkways at +18 to +24 run along a chamber's flank. They leave over
  a **rock bridge** that spans the passage below and join the next chamber's
  balcony level. The terraces and balconies from the relief pass become the
  ends of these routes rather than isolated shelves.
- Under a bridge, the passage below stays walkable. A floor cell carries a
  `bridge` level as well as its ground level, as overworld bridges already
  do (`bridgeDeckAt`).
- Spitters and crawlers use the layers. Spitters hold the galleries;
  crawlers climb between levels.
- Done when: you can see a route above or below the one you're on in most
  bands, and you can take it.

### 4. Build the dungeon: crypt stretches between the natural caves

**Status: done, with the courtyards left as props.** From `CRYPT_FROM` (7)
down, every chamber, including the sanctum, is a crypt hall. Crypt halls are
carved square, and their necks, the main-passage stairs and any overpass
in those bands are marked `built`. Tunnels and grottoes stay natural rock.
The chunk baker reads `built` as a material:

- flagstone floors with joints, laid per tile;
- walls of one height, dressed with a plinth, a cornice, a pilaster every
  third tile and a candle niche every fourth;
- dressed retaining walls on the risers;
- a lit coping strip along the top.

Gates in the crypt are drawn as doorways, with jambs on plinths, capitals,
a lintel and a keystone, and each crypt hall has another at its south mouth.
Crypt halls get three lanterns per side wall and a pair at the north door.
Up to two side vaults per band (`cryptCells`) open off the crypt stairs:
3×2 tiles behind a one-tile doorway, each with a lamp and a pot. Blobs of
built tiles within two tiles of rock are knocked back to cave, so the
natural rock breaks through. The natural chambers above the crypt got
organic outlines in exchange: a superellipse that narrows into the mouths,
with walls that wander a tile or two in and out mid-hall, so the change of
material reads at a glance. Pots are settled onto the curved floor. The
ruined courtyards stay props: they now sit on flagstones inside built halls,
which reads well enough, and turning them into walled rooms is left for later.
The cave explorer has a Crypt layer (built tiles and vaults). Stress rose from
8.9 to 9.8 ms per frame.

- Alternate materials along the run: natural cavern, then a built crypt
  stretch (chambers 7–11, where the ruins already are), then the sanctum.
- Built stretches get:
  - dressed stone walls in straight runs with pilasters;
  - flagstone floors;
  - doorways with lintels at every gate;
  - proper stairs with stone treads;
  - side cells and niches;
  - collapsed sections where the natural cave breaks through.
- The chunk baker gets a `built` material per tile (a set of tile keys),
  with its own wall, floor and riser rules.
- The ruined courtyards become rooms of the crypt rather than props.
- Done when: a crypt stretch reads as built at a glance, even in a still
  screenshot.

### 5. Orientation: a cave map that shows the system

**Status: done, landmarks as light colours.** Underground, the MAP pill
(bottom left, under EXIT) or `M`/`Tab` opens the cave map, and the sim holds
still as it does on the surface. The sim keeps `caveSeen`: every floor tile
within `CAVE_SIGHT_TILES` (8) of the hero, updated once per tile stepped
onto. A glimpse of any tile of a side tunnel or overpass adds it to
`caveGlimpsed` (`t<band>` / `o<band>`; each tunnel and overpass now carries
its `tiles`), and the map draws the rest of that route at low alpha, so a
fork you passed shows where it goes. The map is north-up at 3 px a tile,
centred on the hero. Dragging or `W`/`S` scrolls it, and a tap, `Escape` or
`M` closes it. It colours tiles by route:

- amber for the main stairs;
- violet for tunnels;
- blue for overpasses, with pale decks;
- stone for the crypt;
- slate for natural floor, lighter on ledges and darker in pits;
- blue for water.

It marks springs (dimmed once used), ward stones (lit or not), the sluice,
the sanctum chest, the closed gate ahead, the names of the chambers reached
and the hero. Beside the map, a depth gauge shows one notch per chamber.

Rather than placed props, each route's recurring landmark is its light,
and the map uses the same colours:

- amber lanterns on the main stairs (and in the crypt);
- violet glow-caps every fourth row of a tunnel and in its grotto;
- pale blue lamps at the bridge heads and down every third tread of a
  high road's far leg.

`CaveLamp.tint` carries the colour, and the renderer sets each flame and
point light from it. Waterfall lines and crystal veins as further landmarks
are left out; the colours turned out to be enough to tell the routes apart.

Fixed along the way: a courtyard column standing on a tile corner blocked
±4 but marked no tile as blocked, so a route could run through it. That left
the ranged hero stuck in the Ruined Court for one `arcade:sim` world after
phase 4. Columns now block within 7.

- A fog-of-war map overlay (on the HUD sheet button) draws the chambers,
  passages, loops and levels the player has seen. It marks springs, wards,
  the sluice and the sanctum.
- Each route through the cave gets a recurring landmark, so one route can be
  told from another: a waterfall line, a crystal vein, a collapsed bridge.
- Done when: a new player can say where the loops are without being told.

### 6. Traps: the crypt fights back

**Status: done, five kinds (2026-11-30).** `cave-traps.ts` places and runs
them; `buildCave` returns `traps`, `trapAvoid` (plates and cracked flags) and
`collapses` (a count, part of the chunk and route stamps).

- Dart walls: one on each crypt stair but the boulder's. A whole row of
  raised, cracked plates (`plates`) spans the stair but for one plain flag at
  the edge furthest from the walk line, with plain flags above and below it
  so there is a way through. A row needs at least three tiles. The plates are
  wired to the row two further down. Treading it clicks; the lane
  glows red for `DART_FUSE` (30) ticks, then three darts cross it from slots
  in the wall for `DART_FLIGHT` (16). It rearms after 150 ticks.
- Spikes: in every vault doorway, on a 150-tick rhythm. The tips creep out 28
  ticks before they shoot up for 40. A crypt with no vaults gets a spike
  strip across a stair instead, so every crypt has all three kinds.
- The boulder: one per run, on the longest crypt stair with room for a plate
  in its top third. Its plate drops it from the roof behind you
  (`BOULDER_FUSE`, 24 ticks) and it rolls the stair to the bottom mouth at up
  to 1.75 a tick (the hero walks about 2), then breaks into rubble.
- Hero and foes both set traps off and both get hurt (bosses and flyers
  excepted). Hero damage goes through `damageToHero`, so armour and the
  lining reward count; the boulder also knocks the hero down. A walker on a
  bridge deck above a trap is untouched.
- Swinging blades: one on each crypt stair but the boulder's, on a dressed
  row of three or more tiles at least two rows from the other traps. A
  pendulum from a beam (`BLADE_PIVOT` 38 up, `BLADE_ARM` 31) sweeps the row
  wall to wall every `BLADE_PERIOD` (120) ticks, so only timing gets you past.
  It hits once per pass (11 to the hero, 20 to foes).
- Collapsing floor: one per crypt hall, a 3×2 patch of cracked flags off the
  hall's middle with a ring of sound floor round it. A walker on it starts a
  `COLLAPSE_FUSE` (20) crumble; then the floor itself drops (`world.floor`
  cell z), 12 for most tiles and 6 for the column nearer the hall centre,
  which is the rubble ramp back up. Anyone on the deep tiles takes fall damage
  (7 to the hero). The pit stays; chunks and routes rebake from the
  `collapses` count.
- A tapped route steps round plates and cracked flags (`heroFlow` vetoes
  `trapAvoid`); steering, or tapping, onto one is the player's doing. Foe
  routes don't avoid them. The autopilot skips passage points on those tiles
  and holds before a live or soon-live lane, armed cracked flags, or a blade
  about to cross (`trapHoldsWay`), so `arcade:sim` keeps clearing.
- The cave map marks a plate once it has gone off, spikes once seen, and the
  boulder's rubble.
- Doorway spikes sit behind the wall from the default camera until the hero
  is level with them; only the tips show from further back.
- Fixed alongside (pre-dated the traps): solid crystal clusters favour
  raised floor, so they grew in spring pockets and their two-tile lanes and,
  with the pocket's pots and prop, could seal the ward stone away (about one
  cave in three had a sealed ward; `arcade:sim` world 7 timed out on one).
  No crystal now grows within 42 of a spring or ward, and a solid one needs
  floor all round its tile. `cave-layout.test.ts` checks every ward is in
  reach.

Added 2026-11-30: the crypt now reads as built, so it should
behave like a tomb that was made to keep people out. Traps belong to the
built stretch (chambers 7 onward) and the side vaults, not the natural cave.
Each trap gets a tell the player can read before it fires, and the hero gets
a way through it that rewards attention.

- **Pressure plates** in the flagstones of a crypt stair or a vault doorway,
  drawn as a slightly raised, cracked flag. Stepping on one fires the trap it
  is wired to after a short delay.
- **Dart walls.** Slots in the dressed wall (the niches are already there)
  shoot a line of darts across the stair. A ground marker shows the lane, as
  the foes' telegraphs do.
- **Rolling boulder.** One per crypt run, on a long straight stretch of the
  main stair. A plate near the top starts a boulder rolling down after the
  hero, so the escape is forward, into the next hall or a side vault. It
  crushes foes too.
- **Collapsing floor.** Flagstones near a collapse crumble a beat after the
  hero steps on them and drop to the level below (a pit with a way back up),
  which ties in with the descend layers.
- **Swinging blades or spikes** in vault doorways, on a fixed rhythm, guarding
  the vault pots.

What the code needs:

- Trap placement in `buildCave` (dry-run style, on `built` tiles away from
  encounter gates), with a test that every trap has a safe way round or
  through.
- A trap step in the sim, with the hero (and foes) as triggers and targets,
  and damage that respects `guard`.
- `CaveFlow` and the autopilot avoid armed tiles, so `arcade:sim` keeps
  clearing.
- Readable telegraphs in the renderer: the trap's look, the warning, the
  hit.
- On the cave map: traps that have been sprung, once seen.

Done when: a crypt stretch has three or more trap kinds, each one readable
before it fires and avoidable by a player who is watching, and the sim still
clears every cavern.

### 7. Verticality: the Great Shaft, and fights in waves

Built. One fight room per cavern (`shaft` in `cave.ts`) sinks 48–66 units
below the room before it, and every room past it sits that much deeper. A
ledge (`SHAFT_RING` tiles wide) spirals from the entry landing down the
shaft's walls to its exit landing on the floor, in 3-unit treads; the rest of
the rim is a balcony, where the shaft's wardstone stands. Regions carry `top`
as well as `level`, and `onRegionStory` counts the whole height between them
as the room. At the rim the renderer eases into an overlook (`caveOverlook`):
a wider view, a camera pulled back and up, and mist that thickens with depth.

Rooms from the second fight on send reinforcement waves
(`CaveEncounterPlan.waves`): once a room is empty, the next wave's marks flare
for `WAVE_WARNING` ticks, then it spawns away from the hero. Difficulty is
tuned with `npm run arcade:cave-sweep` (see `docs/arcade-play.md`): at the
`par` tier the bot now reaches the boss with roughly 40–90% health across
days 1–9, where it used to arrive at 92–100%.

Open: a second shaft in long caverns; a view down into the shaft from the
room above it.

## Still open from earlier phases

- Shortcuts back (phase 2): a sealed door or rubble slope that opens toward
  an earlier chamber once a chamber is cleared. They pair well with the map,
  which could show the door as opened.
- Autopilot follows the main passage rather than routing by `CaveFlow`
  (phase 2).
- Spitters holding galleries and crawlers climbing between levels (phase 3).
- Overpasses end on chamber floor rather than on a balcony (phase 3).
- Ruined courtyards as walled crypt rooms rather than props on flagstones
  (phase 4).

## Risks

- **Performance.** More floor and layered geometry means more chunk triangles.
  `arcade:stress little-fire:cave` is at about 8 ms per frame now, and the
  budget is 12 ms. Bake bridges into the chunks; never draw them per frame.
- **Readability at depth.** Lower rooms need more light, not less. Raise the
  ambient light per band so the camera never looks into a black pit.
- **Seed stability.** Saves don't hold caves (they're rebuilt from the seed),
  so changing generation is safe. But the tests pin some layout facts (the
  gallery link index, the sluice room). Update those tests deliberately, never
  loosen them.

## Order and size

Phase 1 is the foundation: depth changes the camera and the levels everything
else is built on. Phase 2 does the most for "interconnected". Phases 3 and 4
are the biggest jobs and can swap order. Phase 5 is small and could land
early if loops feel invisible.
