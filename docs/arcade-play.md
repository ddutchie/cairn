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
| `g` | none (live `ArcadeMenu`) | Game: `menu`, `workspace` (or `office`), `task-force`, `wayfinder`, `inbox-zero`, `stacker`, `breakout`, `basecamp`, `tideglass`, `powder-run`, `angler`, `little-fire` |
| `w`, `h` | `233`, `320` | Logical canvas size in game pixels (the Duo folded is about 233×320, unfolded about 320×320) |
| `k` | `2` | Display zoom (CSS pixels per game pixel) |
| `duo` | off | `duo=1` applies a rough iPhone Duo HUD cut-out, so HUD placement inside `hudFrame()` can be checked |
| `touch` | off | `touch=1` starts the sim in `inputMode: "touch"` (on-screen buttons, swipe controls) instead of pointer + keyboard |

Examples:

- `http://localhost:4179/?g=wayfinder&w=320&h=320&k=2`
- `http://localhost:4179/?g=powder-run&w=233&h=320&k=3&touch=1`
- `http://localhost:4179/?g=basecamp&w=320&h=320&duo=1`

Mouse and keyboard go to the sim as on desktop (`down` / `move` / `up`, `setKey`; Task Force, Stacker and Breakout use the same adapters as their app wrappers). The line above the canvas shows the average draw time over the last 30 frames and the sim's `state`.

## Console helpers

| Global | What it does |
|--------|--------------|
| `sim`, `ren` | The live sim and renderer. Poke state directly, e.g. `sim.state = "sail"; sim.land(sim.islands[0])` |
| `paused` | `paused = true` stops stepping the sim (drawing continues), so a scene holds still |
| `measure(n = 60)` | Average `ren.draw()` time in ms over `n` frames, advancing only `sim.t` |
| `calls()` | Surface calls one frame makes (`drawRect`, `drawStack`, `drawImageRect`…) |
| `landAt(i?)` | Wayfinder: park the boat beside island `i` (default: the first unexplored one) and land, to get straight to the 3D island stage |

`measure()` is the CPU cost of drawing in Chrome. **`calls()` is the better predictor of mobile cost:** on the Skia backend every surface call crosses into native code, so a frame of a thousand `drawRect`s is slow on a phone even when Chrome draws it in 2 ms. The 3D games render into a `Framebuffer3D` and hand it over in one `drawImageRect`, which is why they make tens of calls per frame, not thousands. Confirm on a device before trusting either number, or start with the benchmark below.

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

## Adding a game

Add it to `GAMES` in `scripts/arcade-play/games.ts` (the play page, home page and benchmark all read that list) and to the default list in `bench.mjs`. A game needs no extra wiring if its sim takes the standard `{ width, height, hud, inputMode, projects }` spec and its renderer takes `(backend, sim)` — the same contract `PixelGameView` (mobile) and `ArcadeView` (desktop) rely on. The harness feeds it `DEMO_ARCADE_PROJECTS`; its title and blurb come from `CARTRIDGES`.
