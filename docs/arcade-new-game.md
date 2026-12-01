# Making a new Arcade game

The Cairn Arcade is a set of small pixel games built from the user's own projects, tasks and notes. Each game is written once in `shared/arcade/<game>/` and runs on desktop (HTML canvas) and mobile (Skia) through thin wrappers. This guide walks through adding one, from an empty folder to a cartridge in the menu.

Play-test it in a browser as you go: [`docs/arcade-play.md`](arcade-play.md).

## 1. The shape of a game

```
shared/arcade/<game>/
  sim.ts      fixed-step state, input and system orchestration
  render.ts   frame orchestration and drawing from simulation state
  models.ts   exported voxel assets and model factories (optional)
  DESIGN.md   what the game is, its loop, and the tuning notes behind its numbers.
```

Keep the split strict. The sim never draws, and the renderer never changes game state (it may keep its own caches and animation timers). Tests drive the sim alone, and the harness and both apps drive the same pair.

Everything under `shared/` must be pure TypeScript: no Electron, Node, DOM or React Native APIs.

### Where to put a new system

Keep `sim.ts` and `render.ts` as the game entry points. As a system grows, give it a game-local module named for its responsibility. Pass the state it needs as arguments and return the result. A system such as world generation should be usable from tests without constructing the simulation.

| Responsibility | Example |
|---|---|
| Build a seeded world or answer geometry queries | `wayfinder/world.ts`, `little-fire/bridge-collision.ts`, `angler/lake-shape.ts` |
| Define game rules, tuning, and scoring | `astro-miner/economy.ts`, `powder-run/run-scoring.ts` |
| Define assets, joints, and reusable poses | `little-fire/character-rigs.ts`, `pixel/rig-animation.ts` |

Export voxel models through the game's `models.ts` so the model viewer can discover them. Register a new game's model module once in the viewer catalogue. For parameterized or animated models, add a preview that calls the same rig and animation code as gameplay. Keep game-specific attack timing in the game and put animation primitives used across games in `pixel/`.

When extracting existing code, keep its import surface compatible where callers rely on it. New consumers should import directly from the module that owns the behavior. Run the arcade tests and exercise the game through its normal entry point. Use the simulation bench for changes to seeded gameplay and the model viewer for changes to rigs and poses.

## 2. The sim

Copy the constructor and input surface from an existing sim (`powder-run/sim.ts` is a compact one). Every sim takes the same spec and exposes the same members, because the harness, `PixelGameView` (mobile) and `ArcadeView` (desktop) all rely on them:

| Member | Purpose |
|--------|---------|
| `constructor({ width, height, hud, inputMode, best, projects })` | `projects` is `ArcadeProject[]` from `pixel/arcade-data.ts`: the user's projects, tasks (with priority and due scope) and notes. `best` is the stored high score. |
| `state` | A string union (`"title" \| "play" \| …`). The title screen is a state, not a separate component. |
| `step()` | One fixed 60 Hz tick. All time is counted in frames, never wall-clock. |
| `events: E[]` | Things that just happened (`"hit"`, `"clear"`…). The app reads and empties it each frame to play haptics. |
| `down(x, y)`, `move(x, y)`, `up()` | Pointer or touch, in game pixels. |
| `setKey(code, down)` | Keyboard (desktop): return `true` if the key was used. |
| `resize(width, height)` | The iPhone Duo folds and unfolds mid-game; recompute layout, keep state. |
| `best`, `calm` | High score; `calm` turns off screen shake and flashes (Reduce Motion). |

Rules of thumb:

- **Seed everything.** Use `mulberry32`, `hash2` and `fbm` from `pixel/terrain.ts`, seeded from the projects, so the same workspace gives the same world. Tests depend on it.
- **Use the user's data for meaning, not decoration.** Overdue tasks are threats, priorities are value, notes are discoveries, projects are places. A player should learn something about their week.
- **Lay out against `hudFrame(hud, W, H)`** (`pixel/hud.ts`). It returns the `top`, `bottom` and `content` rows clear of the iPhone Duo's rails, sensor housing and safe areas. Never hard-code a margin.
- **`inputMode`** is `"touch"` on mobile and `"pointer"` on desktop: touch needs on-screen buttons and swipes where desktop has keys.

Sound effects and haptics start with named events on `sim.events`. See [Arcade audio](#arcade-audio) for cue design, spatial playback, ambience, and reflections.

Results card: a game whose runs clear tasks pushes each title onto `sim.cleared` and empties it when a new run starts; both apps list them when the run ends (mobile also needs `state` and `cleared` getters on its `PixelGame`).

### Arcade audio

#### Start with named cues

Push a cue when the action happens in `step()` or an input handler. For an attack, emit a tell when the dodge window opens and an impact when the blow lands, including a miss. Emit damage separately when health changes. Tie footsteps to the movement animation and water drops to their landing tick. A renderer may redraw or skip a frame, so a draw call should never be the source of a gameplay cue.

Add a game-specific name and a short tone or noise recipe to [the shared sound bank](../shared/arcade/pixel/sound.ts). Emit that string on `sim.events` for a centered effect. The desktop app, native mobile game host, WebView host, and browser harness consume these events. Add a `HAPTICS` entry for a cue that also needs tactile feedback on mobile. The host drains the events, so producers should append once per occurrence. Use a separate sound-only cue when an effect shouldn't vibrate the device.

#### Position sources and mix ambience

[A Little Fire's sim](../shared/arcade/little-fire/sim.ts) is the reference for positional effects. At the source event, calculate distance gain, stereo pan in camera/listener coordinates, and attenuation from world geometry. Send the resolved cue with its event, position, gain (0–1), and pan (−1 to +1). Geometry should continue to affect sounds outside the viewport. Keep enemy warnings intelligible and cap idle calls so a crowd doesn't mask the next attack.

To use positional one-shots in another game, implement the optional members in [`pixel/host-contract.ts`](../shared/arcade/pixel/host-contract.ts) on its sim: `soundCues` for positioned cues, plus `weaponReflection`, `impactEcho` and `acousticDebug` for reflections. [The desktop game loop](../src/components/arcade/PixelScreen.tsx) and [the mobile WebView runtime](../scripts/arcade-play/gpu-arcade-standalone.ts) check for these members, not for a game's class, so no host change is needed. The same file has the touch options (`pressActionButton`, `multiTouch`). The browser harness and native `PixelGameView` currently play the centered event path, so extend those hosts if your game needs positional audio there too.

For continuous sound, expose `sim.ambience` with [layer targets](../shared/arcade/pixel/ambience.ts) between 0 and 1. The hosts smooth the levels. Fire and surf support `firePan` and `surfPan`. Reserve loops for sustained sounds such as wind, fire, or a waterfall. Use one-shots for individually timed sounds such as footsteps or water drops. Mix ambience below essential cues with conservative layer gains.

#### Keep playback in the hosts

Desktop uses Web Audio. Mobile synthesizes and caches WAVs, quantizes stereo placement for reuse, and keeps [16 pooled effect voices](../mobile/src/games/pixel/arcade-voices.ts) separate from ambience. A voice is available after its completion event and rewind. At capacity the mixer evicts an idle voice first, or a lower-priority active voice. Put new cues in an appropriate class in `cuePriority()` if they should interrupt a footstep or yield to a warning. Preserve intentional rapid repeats when a WebView delivers several fixed steps together. Changing a cached sound recipe may require incrementing the WAV cache key in [the mobile player](../mobile/src/games/pixel/arcade-audio.ts).

#### Add reflections selectively

[Screen-space acoustics](arcade-play.md#screen-space-acoustics-in-a-little-fire) is an opt-in WebGL enhancement. Supply source and listener positions, units per meter, and a space identity on the framebuffer's `gpuAcoustics` probe. The renderer samples depth and normals and reads results back asynchronously. Follow the Little Fire probe wiring for reusable weapon reflections near the hero and one-shot impact reflections at the actual source. Play the direct cue immediately. Extra echoes may be dropped when the sample is stale or the surface is outside the camera's view. Use the Acoustics render view and logs to check delay, confidence, and direction.

For a new game, test cue timing in the sim and verify the host drains a burst without repeats or stuck voices. Listen on a phone speaker and headphones with ambience on. Check that a danger cue, a missed impact, and the next player action are all audible during a busy encounter.

## 3. The renderer

Subclass `PixelPainter` (`pixel/painter.ts`). It gives you `rect`, `circle`, `line`, `text`/`textC` (the 3×5 font in `pixel/font.ts`; add a glyph there if you need a character, or it renders as `?`), `image`/`imageRect`, and `stack` for voxel models drawn as stacked slices. `draw()` paints a frame and returns `this.snapshot()`.

Two ways to draw a world:

- **2D and stacked voxels** (Task Force, Stacker, Wayfinder's sea). Cheap when the scene is a few hundred calls. Every painter call is a native call on mobile, so a frame of a thousand `rect`s is slow on a phone even when Chrome draws it in 2 ms. Bake anything static into an image once (`makeImage(w, h, rgba)`) and draw that.
- **Real 3D** (Tideglass, Powder Run, Wayfinder's islands). Render into a `Framebuffer3D` (`pixel/raster3d.ts`), sized with `fbSizeFor(W, H)`, then hand it over in one `imageRect`. Use `makeCam3D` for the camera (+Z up), `drawTri` for ground, `drawMesh` for models, and `fogR/G/B` with `fogStart`/`fogEnd` for distance haze. Then draw the 2D HUD on top. `project()`-style helpers (see `wayfinder/island3d.ts`) hang 2D labels on 3D points.

### Shared FX & Prototyping Kit (`shared/arcade/pixel/`)

Prefer reusing the shared kits below instead of writing game-local copies:

| Module | What it gives you |
|---|---|
| `raster3d.ts` | Software Z-buffer 3D rasterizer, `Framebuffer3D`, `ensureFB`, `makeCam3D`, `meshFromModel`, `raycastHeightfield`, `projectGrid3x3` |
| `lowpoly.ts` / `flora.ts` / `props.ts` | Procedural flat-shaded trees (`getFlora`), trunks, rocks, cairns, fences, lanterns, signs (`propMesh`, `bannerMesh`) |
| `rig.ts` / `assemble.ts` | Articulated voxel part rigs (`buildRig`, `drawRig`, humanoid/quadruped/hover poses), shatter debris, build-in / crumble assembly |
| `daycycle.ts` | Orbital sun/moon `rigSun`, `phaseGrade` ACES filmic grading, `fireLightAtten`, `skyBandTarget`, `easeSky`, `sunVisibility` |
| `camera3d.ts` | Terrain-avoiding `FollowCamera`, `projectToScreen`, `sightlineOccluded` foreground fade |
| `decals.ts` | `GroundDecals` (scorch/impact splats) and `castGroundShadow` (sun-to-fire blended grounding shadows) |
| `voxels.ts` | 3D voxel fires (`drawVoxelFlame`), continuous chimneys/motes/plumes (`drawVoxelPlume`), and pooled `VoxelParticles` (`burst`, `spray`) |
| `weather.ts` / `wake.ts` / `trails.ts` | Rain/snow/ash/dust/fireflies (`WeatherFx`, `WorldFireflies`), reactive grass bend & ground fog (`WakeField`, `GroundFog`), footprints (`FootprintTrail`, `SnowCarveTrail`) |
| `flashes.ts` / `post.ts` | Transient point-light pops (`LightFlashPool`) and half-res bloom + vignette + grain (`PostFx`) |
| `scene3d.ts` | Frame-rate-safe catch-up stepper & reset detector (`FxTicker`) |
| `particles.ts` / `fx2d.ts` | 2D pooled particles (`ParticleBatch`), `DarknessMask` cutout lighting, and `drawFlame2D` for 2D/stacked-voxel games |

For 3D models:

- **Characters and hero props:** voxel `Model`s through `meshFromModel` (greedy-meshed, with an automatic LOD).
- **Scenery in bulk:** `LowPoly` (`pixel/lowpoly.ts`), which builds trees, rocks and crags from a few dozen flat-shaded triangles with the same lighting as the voxel meshes. A voxel tree costs about 700 triangles; a low-poly palm about 60.

Budget: keep a 3D frame near **10k triangles**, and keep `npm run arcade:bench` for the game under about 16 ms (the Wayfinder island is about 15 ms at the Duo's size). Check it in the harness with `calls()` and by counting `drawTri` calls (see `docs/arcade-play.md`), and choose each prop's detail by its size on screen.

Colours: arcade pixel code uses hex strings (the CSS-variable rule is for the app's UI, not the game canvas).

## 4. Wire it into both apps

1. **Menu:** add the id to `ArcadeGameId` and a cartridge to `CARTRIDGES` in `shared/arcade/menu.ts`, and a little animated card scene in `shared/arcade/menu-render.ts`. The menu paginates by itself (`PER_PAGE`).
2. **Desktop:** add a `GameFactory` to `GAMES` in `src/components/arcade/ArcadeView.tsx` (copy `createPowderRun`).
3. **Mobile:**
   - `mobile/src/components/<Name>Game.tsx`: a `create<Name>` factory returning a `PixelGame`, an `onEvent` that maps events to `haptics`, and a view wrapping `PixelGameView` with a `bestKey`.
   - `mobile/app/<id>.tsx`: the route, wrapping the view in `PixelGameRoute`. The file name must be the game id: the menu opens `/<id>`.
   - Add the id to `PIXEL_GAME_ROUTES` in `mobile/app/_layout.tsx`.
4. **Harness:** add the pair to `GAMES` in `scripts/arcade-play/games.ts`, and the id to the default list in `scripts/arcade-play/bench.mjs`.

## 5. Tests

Add `mobile/src/games/<game>/<game>.test.ts` (Vitest, runs in plain Node). Cover:

- The loop: start, win and lose states, and a retry, by stepping the sim and feeding input.
- The rules that use the user's data (an overdue task is a threat, priority sets value…).
- A render smoke test with a no-op backend (copy `noopBackend` from `basecamp.test.ts`), including a `resize` to a Duo-unfolded width.
- Update `mobile/src/games/arcade/arcade.test.ts` for the new cartridge order.

```bash
cd mobile && npx vitest run src/games
```

```bash
npm run type-check:all
```

## 6. Before you ship

- **Play it in the harness** at folded and unfolded Duo sizes (`w=233&h=320`, `w=320&h=320`, with `duo=1` and `touch=1`).
- **Measure.** Chrome numbers flatter both kinds of game; Skia's per-call cost and Hermes's interpreter don't show there. `npm run arcade:bench -- <game>` times a frame under an interpreter and counts painter calls (see `docs/arcade-play.md`); then confirm on a device.
- **Write `DESIGN.md`:** the loop, what each piece of user data does, and the tuning notes (with the numbers a bot or a playthrough produced).
- **Changelogs:** add a line to `changelogs/` and `mobile/changelogs/` (see AGENTS.md for which file), and a What's New entry if it's a headline feature.
