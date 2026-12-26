# Arcade play harness

`scripts/arcade-play/` runs any shared arcade game (`shared/arcade/<game>/sim.ts` + `render.ts`) in a plain browser canvas, with no Electron app or Expo build around it. Use it to play-test, tune, screenshot and profile a game while you edit it.

```bash
npm run arcade:play
```

It serves `http://localhost:4179` (pass another port as `npm run arcade:play -- 4200` or `PORT=4200`). esbuild rebuilds the page script and everything it imports on each page load, so **refresh the page after an edit**. In the Claude desktop app the `arcade-play` entry in `.claude/launch.json` starts the same server in the browser pane.

The bare address renders the live shared `ArcadeMenu` (`shared/arcade/menu.ts` + `menu-render.ts`) on the canvas with pickers above it for size (`233×320` Duo folded, `320×320` Duo unfolded, `440×320` Desktop wide), zoom, touch input and the Duo cut-out. The same pickers sit above every game page too, so options can change without going back — size, zoom and the cut-out apply live without losing the run, while touch input reloads the page (it is a constructor arg). "← All games" on a game page returns to the menu with those same options intact.

## URL parameters

| Param | Default | Meaning |
|-------|---------|---------|
| `g` | none (live `ArcadeMenu`) | Game: `menu`, `workspace` (or `office`), `task-force`, `wayfinder`, `inbox-zero`, `stacker`, `breakout`, `basecamp`, `tideglass`, `powder-run`, `angler`, `little-fire` — or `models` for the model viewer, or `caves` for the cave explorer (see below) |
| `w`, `h` | `233`, `320` | Logical canvas size in game pixels (the Duo folded is about 233×320, unfolded about 320×320) |
| `k` | `2` | Display zoom (CSS pixels per game pixel) |
| `duo` | off | `duo=1` applies a rough iPhone Duo HUD cut-out, so HUD placement inside `hudFrame()` can be checked |
| `touch` | off | `touch=1` starts the sim in `inputMode: "touch"` (on-screen buttons, swipe controls) instead of pointer + keyboard |
| `debug3d` | `off` | Isolate a WebGL2 G-Buffer or render pass: `scene`, `depth`, `normal`, `ao`, `gi`, `ssr`, `bloom`, `rays`, `shadow`, `wakes` (where movers, fires and the hero's trail part the mist) |
| `crisp` | `4` | Supersampled 3D edges: `0` off, `2` or `4`. The harness and the desktop app default to 4× so captures are clean; phones default to off. |
| `hud` | off | `hud=1` shows the performance overlay with its panel open (FPS, draw time, JS heap; for GPU-rendered 3D frames also draw calls, verts, `GPU:X.XMS` or `GL:X.XMS`, and the render pass) |
| `hdr` | off | `hdr=1` requests the mobile HDR presentation path when the browser reports an HDR display and the WebGL-to-2D transfer preserves above-white pixels. |
| `cpu` | off | `cpu=1` forces the software CPU rasterizer instead of WebGL2 |

Examples:

- `http://localhost:4179/?g=wayfinder&w=320&h=320&k=2`
- `http://localhost:4179/?g=powder-run&w=233&h=320&k=3&touch=1`
- `http://localhost:4179/?g=basecamp&w=320&h=320&duo=1`

Mouse and keyboard go to the sim as on desktop (`down` / `move` / `up`, `setKey`; Task Force, Stacker and Breakout use the same adapters as their app wrappers). The line above the canvas shows the average draw time over the last 30 frames and the sim's `state`.

## Hitch recorder

While the performance overlay is on (panel open or shut), it records every gap between frames over 20 ms. The panel's last row shows the count, with **TMR**, **Copy** and **Clear**. The code is `shared/arcade/pixel/hitch.ts`; it covers the games on `PixelScreen`, the phone's 3D WebView and this harness.

The copied text starts with the screen, settings and build, then totals: how many hitches had a finger down, how many touches were followed by one, how often the panel was open, and how many sim steps on-time frames ran beside what a plain accumulator would have run (the loops step through `shared/arcade/pixel/step-clock.ts`, which keeps a 60 Hz display at one step a frame). Then the last 50 hitches:

- From the frame before the gap: `step`, `draw`, `rest`, `outside` (the part of the gap outside the measured step, draw and rest, which starts when the frame's own work does; it includes the wait for the callback and any work before it), the triangle data sent to the GPU, and tags such as `terrain-rebuild`, `cave-enter`, `cave-chunks` and the sim's events and sound cues.
- From the frame that arrived late: `late` (delay between its timestamp and its callback), the touches handled during the gap and the time they took (phone only), and the `next:` tags.
- `timer`, only with **TMR** on: the longest wait for a 4 ms timer. Near the length of the gap, the page was busy; small, it was idle and the delay came from the GPU, display or system. The timer costs some wake-ups, and switching it clears the record.

A phone's WebView clock may only be accurate to 1 ms.

### Known: one late frame when a finger lands (iPhone)

On an iPhone, the frame after each finger-down arrives 28–33 ms after the last (one dropped 60 Hz frame). It is not the game: with the game stopped (no stepping, no drawing, a plain moving square) 20 of 20 touches still did it, the frames before the gap held no frame code, and the touch handler took 0–1 ms. Switching 120 Hz off and making the touch listeners passive changed nothing, and desktop Chromium never does it. It matches the long-standing WebKit report that a touch delays the next `requestAnimationFrame` ([bug 149578](https://bugs.webkit.org/show_bug.cgi?id=149578), [bug 273336](https://lists.webkit.org/pipermail/webkit-unassigned/2024-July/1173295.html)). The native side (the screen's swipe-back gesture and the WebView's own recognizers) was not tested.

## Console helpers

| Global | What it does |
|--------|--------------|
| `sim`, `ren` | The live sim and renderer. Poke state directly, e.g. `sim.state = "sail"; sim.land(sim.islands[0])` |
| `paused` | `paused = true` stops stepping the sim (drawing continues), so a scene holds still |
| `measure(n = 60)` | Average `ren.draw()` time in ms over `n` frames, advancing only `sim.t` |
| `calls()` | Surface calls one frame makes (`drawRect`, `drawStack`, `drawImageRect`…) |
| `prof()` | Engine census + span sample for the last frames (`tri`, `lit`, per-section ms) — only while the Profiler toggle is on |
| `landAt(i?)` | Wayfinder: park the boat beside island `i` (default: the first unexplored one) and land, to get straight to the 3D island stage |
| `clearSave()` | Forget the game's saved run (A Little Fire keeps one in this browser's `localStorage`, under `arcadePlay:save:<game>`); reload to see the title without CONTINUE |

`measure()` is the CPU cost of drawing in Chrome. **`calls()` is the better predictor of mobile cost:** on the Skia backend every surface call crosses into native code, so a frame of a thousand `drawRect`s is slow on a phone even when Chrome draws it in 2 ms. The 3D games render into a `Framebuffer3D` and hand it over in one `drawImageRect`, which is why they make tens of calls per frame, not thousands. Confirm on a device before trusting either number, or start with the benchmark below.

## Model viewer (`?g=models`)

The viewer draws its game and model pickers in the canvas. Tap either picker, choose an entry and use the page buttons for longer lists. Drag to orbit, use the zoom buttons or wheel, and use Spin and Pause to control the preview. Left and Right switch models in the selected game. `window.models()` lists the catalogue. The harness is at `?g=models`; the reusable scene and input state are in `shared/arcade/model-viewer/`.

Export a voxel `Model` from a registered game's `models.ts` and the viewer discovers it automatically, including models in records and arrays. Register a new game's model module once in `catalogue.ts`. Factories requiring arguments, procedural meshes and animated rigs need explicit preview entries. A Little Fire's existing variants and boss attack previews live in `little-fire-catalogue.ts`; every foe kind in `FOES` plays idle, walk, wind-up and death there (`little-fire-foes.ts`, posed by the game's own foe pass); those previews reuse the game's boss rig, attack planning and drawing code. Games with sprites or assets embedded in renderers need an adapter or extraction before those assets can appear.

A headless contact sheet uses the same scene: `npm run arcade:sheet -- /tmp/models.png [GROUP]`. The optional group filter selects entries across games.

For A Little Fire, run `node scripts/little-fire-sheets.mjs tmp/little-fire-sheets --heroes` with Node 22.2+. Compare all four classes across six outfits in `progression.png`, `backs.png` and `forged.png`. The same grid in `gameplay.png` uses the software renderer at 288×162 per scene. Each outfit also gets a front/back voxel sheet without weapons. Hearthplate appears last for visual comparison. Columns do not indicate unlock order.


## Cave explorer (`?g=caves`)

A top-down map of any A Little Fire cavern, beside the game's own 3D view of the spot you click. Use it to check generation changes across seeds without playing down to them.

- **Seed and style:** step with ◀ ▶ (or `[` and `]`), type a seed, or roll one. Style `auto` matches `buildCave(seed)`; the game itself picks the style from the entrance quadrant.
- **Colour:** height (blue deep to amber high), level (each tile's `base`), relief (`z − base`: raised, level or sunk), route (chamber, main passage, side tunnel, grotto, overpass, other) or chamber.
- **Layers:** rock walls, cliffs (red: a drop over `CAVE_STEP`) and treads; bridge decks (hatched white, over the passage they span); water; crypt (off by default: an outline on each built tile, a gold box round each side vault); solid tiles (`blocked`); props (pots, healing pots, decor, pillars, ruins, springs, falls, secrets, wards, the sluice, the chest); crystals (outlined when solid); lamps (amber, or violet in a side tunnel and blue on a high road, as in the game); routes (passage centrelines, tunnel and gallery ends, grottoes); encounter gates; chamber labels.
- **Inspect:** hover a tile for its position, `z`, level, relief, chamber, route and nearby props. Click to put the hero there in the 3D view (a click in rock snaps to the nearest floor). The chamber list jumps to a chamber. Drag pans and the wheel zooms.
- **Walk:** tick Walk to step the sim and drive the hero with the keys or the pointer. Foes stay off unless Foes is ticked, and the hero can't die.

The URL keeps `seed`, `style`, `color` and `at=<x>,<y>`, so a link reopens the same spot. Console: `cave` (the `buildCave` result), `sim`, `ren`. The page is `scripts/arcade-play/cave-explorer.ts`; it puts its cave into a real `LittleFireSim` after the game's own `enterCave()`, so the 3D view is what the game draws.

## A Little Fire difficulty sim

```bash
npm run arcade:sim -- 10 all
npm run arcade:sim -- --run 10 all 7
```

The first command starts each class at dusk with a prepared loadout. The second runs all three classes from day 1 through night 10 across seven deterministic worlds. The bot gathers wood, feeds the fire, travels to Wanderers and rim events, and equips earned gear. At Wanderer camps it chooses between buying a tier and topping up an existing wood stack while keeping wood for the main fire. The report lists paid upgrades and top-ups separately from active tiers and rim boons. It also shows the lowest health and fuel fractions, supplies at nightfall and at the end of the night, and whether the Titan was slain, survived, or vanished at dawn. Continuous results reflect the bot's choices and route through the world.

## A Little Fire cave sweep

```bash
npm run arcade:cave-sweep -- 1-9 all 4 par
npm run arcade:cave-sweep -- 3,5,7 melee 8 lean,par,strong --runs
```

`scripts/arcade-play/cave-sweep.ts` gears the hero as a run would be by each day (hero level, camp crafts, armour, the forged weapon and relics) at three tiers (`lean`, `par`, `strong`), then sends the cave bot through freshly seeded caverns. Per day, tier and class it prints how many runs cleared and fell, the health share on reaching the boss, at its lowest and at the end, the worst room's cost, foes met and time taken. `--runs` lists every run that fell or timed out, with where it stalled. The bot never panics, so read the numbers as a floor: if it reaches the boss near full health, a player will too.

## A Little Fire with friends

`npm run arcade:net -- [world] [day] [minutes] [cave|realm]` plays autopilots on three devices over a pretend connection with delay and loss, then compares every device's game with the host's. `group-run.ts` and `group-trip.ts` in `scripts/arcade-play/` do the same on one device.

`node scripts/arcade-play/run-ts.mjs scripts/arcade-play/felag-shot.ts out.png [480x270] [touch|pointer|gamepad|remote]` draws the screens for playing with friends on one sheet. `couch-shot.ts out.png [640x360] [gamepad|remote|pointer]` does the same for two players at one screen. For a real connection see [the Apple TV prototype](../prototypes/little-fire-tv/README.md).

## Screen-space acoustics in A Little Fire

For new games, see the [arcade audio integration guide](arcade-new-game.md#arcade-audio).

In the game’s visual effects, turn on **Acoustic reflections** to add directional echoes to bows, blades, and selected impacts such as magic hits and Titan slams. Choose **Acoustics** under render passes to see sampled surfaces, the selected path and an impulse plot. The yellow marker is the hero, gray points are rejected candidates, and the green line identifies the strongest bounce. Fire a shot with the debug view active to log the path length, delay, gain, pan and confidence to the host console.

```bash
node scripts/arcade-play/check-acoustics.mjs /tmp/cairn-acoustics.png
```

The Chromium check prints JSON for the clearing, ruins and two positions inside the cave, and optionally saves a debug screenshot. Its timing is browser draw time on the test machine. Compare frame times with **Acoustic reflections** on and off on the phone to measure the device cost.

## Benchmark (`npm run arcade:bench`)

```bash
npm run arcade:bench
```

```bash
npm run arcade:bench -- wayfinder 233 339
```

`scripts/arcade-play/bench.ts` runs a game's sim and renderer in Node against a no-op painter and prints the draw time (average, p95, max), the first frame, and painter calls per frame. It runs under `node --jitless`, which interprets the code the way Hermes does on the phone. Chrome's JIT hides most of a hot loop's cost; the interpreter doesn't, so this ranks rasterizer and terrain changes the way the phone does. Add `--jit` to compare with a JIT.

- With no game it runs all of them. Arguments are `<game> <width> <height> [frames]`; the default size, 233×339, is the Duo folded.
- For Wayfinder it lands on the first few islands and walks each trail, so it times the 3D island stage, and its first frame is the island bake.
- The painter is a no-op, so the numbers leave out Skia. Keep painter calls per frame low as well (see `calls()` above).

As a guide, a Release build on the iPhone Duo simulator draws in about half to two-thirds of the `--jitless` time (the Wayfinder island: 15.6 ms here, 8–9 ms there). To check an optimisation doesn't change the picture, render the same frames before and after and compare the `Framebuffer3D.buf32` arrays; a rasterizer change should leave them identical.

## Stress (`npm run arcade:stress`) and the profiler (`&prof=1`)

The bench times opening frames. When the heat is late-game (little-fire night 8 runs ~2× its day-1 cost), reach for the stress bench instead:

```bash
npm run arcade:stress -- little-fire 233 339
```

`scripts/arcade-play/stress.ts` plays each game into its registered worst-case scenario (`SCENARIOS` at the top of the file — little-fire's is night 8, mid-wave, fully upgraded, torches out, hero fighting) and prints draw avg/p95/max, sim time, the engine census (tris, mesh tris, `litAt` evals, shadow fans, bloom sources), the renderer span table (terrain, actors, props, post…), and painter calls by op. Same `--jitless` default as the bench. With no game it runs the default scenario (little-fire). Add a scenario by exporting `setup(sim)` + optional per-frame `drive(sim, i)`; keep the setup deterministic so before/after numbers compare.

The numbers come from `shared/arcade/pixel/prof.ts`, the engine's central profiler. `Framebuffer3D` counts hot call sites (`tri`, `grid`, `mesh`, `box`, `lit`, `shadow`) into its `prof` field — null in production, so each hook is a single dead branch — and renderers bracket sections with `prof.begin/end`. `PostFx` counts `post`/`bloom` the same way. Any game whose renderer sets `fb.prof` gets the census free; spans appear as games add them (little-fire has terrain/camp/props/actors/fx/post/blit).

### Profiling the native build's script

`scripts/arcade-play/native-profile.mjs` runs the game script the iPhone and Apple TV apps run (`mobile/modules/native-arcade/js/NativeGame.js`) in macOS's own JavaScriptCore with the JIT off, as it runs on the device. It plays the scripted night bench and prints the frame times, the span table, and what the slowest 2% of frames spend their time on:

```bash
node scripts/arcade-play/native-profile.mjs --frames 3000
```

- `--sample` lists the hottest functions, `--lines` the hottest lines, and `--tree <function>` what one function calls.
- `--hash` runs on a fixed clock and hashes everything handed to Metal. Run it before and after an optimisation: the same hash means the same picture.
- `--day`, `--weather` and `--realm` pick the scene; `--src <dir>` profiles another checkout.

An A19 Apple TV takes about 2.5 times as long per frame as an M-series Mac, more when it is hot. It times the script only, not the GPU.

### Frame-time trace (`npm run arcade:transition`)

The bench and stress runs report averages; occasional dropped frames need every frame. `scripts/arcade-play/transition.ts` plays A Little Fire from the surface into a cavern, fights through it with the autopilot, runs the hero across the whole cave at running speed, and comes back out. It times each frame's sim step, draw (GPU record mode, as the app runs) and the backend's JS bake before WebGL (`bakePortSoup`), then prints p50/p99/max per phase and the slowest frames, each tagged with what happened on it: entering or leaving the cave, the cave chunk cache cleared, chunks baked, static terrain re-uploaded, and overlapping garbage collections.

```bash
npm run arcade:transition
```

It runs with the JIT by default; `npm run arcade:transition:jitless` gives phone-like proportions. Each run bundles into its own temp directory (`scripts/arcade-play/run-ts.mjs`), so parallel runs don't clash. `SLOW_PHASE="cave run"` lists every over-budget frame of one phase. It can't see GPU-side stalls (shader compiles, driver uploads); use the in-browser profiler for those.

In the browser, the View card's Profiler chip attaches a profiler to the live renderer (persists `prof=1` in the URL, so it survives reloads and menu navigation — arming it on the menu carries it into the picked game): the status line extends with tri/lit counts plus the three hottest spans, and `prof()` in the console returns the full sample. Pause (`paused = true`), jump to the heavy scene, read the overlay, `measure()` to confirm — that loop is the development workflow for rasterizer and terrain changes. `?fps=30` previews the in-game 30 fps stopgap (sim stays 60 Hz). The full ledger of what has been tried lives in `docs/arcade-performance.md`.

### Pass audit

The harness controls sit in a side panel of cards (View, Visuals, Pass audit; Go to on the menu). Each dropdown has ‹ › arrows that step through its options without opening it.


The side panel's **Pass audit** card measures the GPU post passes. Turn it **On** and it lists the GPU milliseconds for each pass (scene and shadows, bloom, AO + GI, fog, composite, depth of field), using one timer query per pass instead of the usual single frame query. **Measure** pauses the game and switches off AO, GI, SSR, bloom, fog and depth of field one at a time. It compares each frame against a fresh unmuted one and reports the mean change and the share of pixels that moved. The noise row shows what flames and fireflies change on their own, so a pass at that level adds nothing in this shot. `passAudit()` in the console runs the same measurement and returns the rows. The renderer side is `PortRenderer.setAudit` / `passMs`; the composite's `uMute` bits switch the passes off. The numbers come from the desktop GPU, so use them to compare passes, not to predict cost on the Duo.

## Metal vs WebGL (not built yet)

The harness only runs WebGL. The Metal renderer (`NativeGameView`) is a native view the addon (`electron-native/<arch>/cairn_native_arcade.node`) attaches inside a real macOS window (`cairn_arcade_create` in `electron/native-arcade/MacArcadeBridge.swift`), so a browser page can't show it. To compare the two quickly without the app, a small Electron launcher could open this same page with a preload exposing the native arcade calls (as `electron/ipc/arcade-handlers.ts` does), and the View card could get a **Renderer: WebGL / Metal** switch that lays the native view over the game canvas, the way `NativeArcadeScreen` does in the app. The Visuals and Debug cards would carry over unchanged, since both renderers read the same `ArcadeFx` settings. macOS only (it needs `node scripts/build-native-arcade-mac.js`); about a day's work. Until then, compare in the app's own renderer switch (Visual effects → 3D renderer).

## Adding a game

Add it to `GAMES` in `scripts/arcade-play/games.ts` (the play page, home page and benchmark all read that list) and to the default list in `bench.mjs`. A game needs no extra wiring if its sim takes the standard `{ width, height, hud, inputMode, projects }` spec and its renderer takes `(backend, sim)` — the same contract `PixelGameView` (mobile) and `ArcadeView` (desktop) rely on. The harness feeds it `DEMO_ARCADE_PROJECTS`; its title and blurb come from `CARTRIDGES`.

### Village continuity

Run `node scripts/little-fire-sheets.mjs tmp/little-fire-sheets --village` to compare the market and longhouse on days 1, 4 and 7. Run the same command with one of these flags in place of `--village`.

- `--arrivals` follows the walking camera at 110, 64 and 14 units from each campfire, followed by home, an open cave and the burned village.
- `--camps` compares Torin, Lyra, Orin, Vela and both of Bram’s stops in daylight, at night with low fuel and in snow with full upgrades.
- `--camp-trades` shows the interaction camera across the fire, beside the banner and from the opposite angle before the UI is drawn.
- `--camp-portrait` uses a 233 × 320 viewport and puts the hero behind the camp in the snow column to check occlusion.
- `--chores` follows the forge, garden, wool rack, timber delivery and dusk gathering.
- `--yards` compares the cart, drying rack and vegetable plot on days 1 and 4.
- `--buildings` shows four isolated buildings with their yards before the raid, during the fire and as cold ruins.
- `--craft` isolates the roof, lookout, door and yard props in clear weather and snow.
- `--gate` shows the watchtower and dragon hall in clear weather and forced snow for comparison.
- `--residents` shows day, dusk and night routines and writes a separate household portrait sheet.
- `--refuge` shows each survivor on the road and the growing camp on days 4–6 with a full hearth. In play, keep the fire lit at 35% fuel or above for departures during daylight.

### A Little Fire on Mac

Run `node scripts/arcade-play/compare/run.mjs` from the repo root with Xcode and Google Chrome installed. It opens a temporary Metal window per scene and uses headless Chrome for WebGL. The native bundle must be current (`node mobile/scripts/gen-native-arcade.js`).

- For Metal alone, `node scripts/arcade-play/compare/metal.mjs <out dir> "wet night --wet-ground" "fall day --realm niflheim@F"` saves one PNG per quoted shot (name, scene, CairnEDR launch flags), with ray tracing where the Mac has it. Colours and reflections match the phone; timings do not.
- The default run captures the title scene and day, dusk, night and river variants of the Night 8 fixture. The river view places the hero on the bridge nearest camp. Frozen scenes show the assembled fire pit to avoid freezing the stone drop on its first frame. Use the optional scenes `hearth 60` and `coals 60` for isolated nighttime fire comparisons at high and low fuel. Use `node scripts/arcade-play/compare/run.mjs day 15` to advance 15 extra simulation ticks after fixture setup.
- Both renderers skip the HUD and world labels, hold simulation time, shader time and interpolation fixed, and draw 40 frames for temporal history. The test checks the actual tick, seed, phase, weather, camera and dimensions. It fails on CPU fallback in the browser. GPU noise and temporal history can vary slightly across runs.
- Outputs under `tmp/little-fire-sheets/parity/` include individual PNGs, a pair with WebGL on the left and Metal on the right, and JSON with settings, camera and RGB error metrics. Inspect contacts and moving effects alongside the metrics.
- Defaults are High, 233×339 logical pixels at 2×, TAA on, upscaling and grain off. Set `CAPTURE_SCALE=4`, `CAPTURE_GRAIN=1`, `CAPTURE_QUALITY=low|balanced|high` or `CAPTURE_DIR` to override. The window must fit the screen. Use Apple silicon with hardware ray tracing for the High RT comparison.
- Run `CAPTURE_WEATHER=mist node scripts/arcade-play/compare/run.mjs river` for settled mist at the bridge. Other overrides are `clear`, `breeze`, `ash`, `squall`, `storm`, `snow` and `blizzard`. Weather runs skip the title, prefix filenames with the weather, and draw 180 frames so the fog transition reaches about 97%. They override the current weather without simulating past days of snow accumulation or changing the season.

### A Little Fire realm reviews

Start `npm run arcade:play -- 4188`, then run `PORT=4188 node scripts/arcade-play/realm-review.mjs` in a second terminal with Chrome installed. It covers the dream camp: `camp`, `camp-<realm>` for a realm's arch, and `greybox` for the proving room. Screenshots go to `/tmp/realm-review` unless you set `OUT`. Use `W=320 DUO=1` for the cutout or `W=440 TOUCH=0` for desktop.

`HERO=range` or `HERO=magic` picks the class.

`npm run arcade:realms` plays every realm both ways with each class. It prints time, foes, HP lost and ember, then a `play` and a `draw` hash per realm. Name realms to run only those: `npm run arcade:realms -- niflheim`. Compare the hashes before and after a change that should not affect a realm.

The realms (`systems/realms/`) are fought, so a bot plays them (`realm-bot.ts`), with the gear of the day from `loadout.ts`. `realm-rooms.mjs` captures every room as the bot goes through:

```bash
OUT=/tmp/rooms HERO=melee SIDE=1 DAY=13 AT=1,5 node scripts/arcade-play/realm-rooms.mjs svartalfheim 2 3
```

`AT` is seconds after walking into a room, and the trailing numbers limit it to those rooms. The hero's HP is held above 40% so the trip always ends; set `FAIR=1` to let the bot fall.

Run `node scripts/arcade-play/record-realms.mjs` separately with Chrome and ffmpeg installed. Append lowercase realm IDs to limit the run, for example `muspelheim bifrost`. This replaces the corresponding left and right MP4s in ignored `scratch/realms/`. The recorder renders scripted melee runs offline at 30 fps with brief holds on decisions and no audio. Helheim uses 5,000 HP to isolate cavern navigation. Its right clip skips the shared approach to the altar. Use live play to check sound, challenge and frame pacing.
