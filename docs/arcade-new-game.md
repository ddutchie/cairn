# Making a new Arcade game

The Cairn Arcade is a set of small 2D pixel games built from the user's own projects, tasks and notes. Each game is written once in `shared/arcade/<game>/` and runs on desktop (HTML canvas) and mobile (Skia) through thin hosts. This guide walks through adding one.

Play it in a browser as you go: [`docs/arcade-play.md`](arcade-play.md).

3D games don't belong here. A Little Fire and the 3D engine have their own repository; Cairn keeps only the 2D kit.

## 1. The shape of a game

```
shared/arcade/<game>/
  sim.ts      fixed-step state, input and rules
  render.ts   drawing from the sim's state
  models.ts   voxel models (optional)
  DESIGN.md   what the game is, its loop, and the tuning notes behind its numbers
```

Keep the split strict. The sim never draws, and the renderer never changes game state (it may keep its own caches and animation timers). Tests drive the sim alone; the harness and both apps drive the same pair.

Everything under `shared/` must be pure TypeScript: no Electron, Node, DOM or React Native APIs. When a system grows, give it a module of its own in the game's folder (`wayfinder/world.ts` builds Wayfinder's islands), taking what it needs as arguments so a test can use it without a sim.

## 2. The sim

Copy the constructor and input surface from an existing sim (`inbox-zero/sim.ts`). Every sim implements `RegistrySim` in `shared/arcade/registry.ts`:

| Member | Purpose |
|--------|---------|
| `constructor({ width, height, hud, inputMode, best, projects })` | `projects` is `ArcadeProject[]` from `pixel/arcade-data.ts`: the user's projects, tasks (with priority and due scope) and notes. `best` is the stored high score. |
| `state` | A string union (`"title" \| "play" \| …`). The title screen is a state, not a separate component. `pixel/pause.ts` lists the states a host doesn't pause. |
| `step()` | One fixed 60 Hz tick. All time is counted in frames, never wall-clock. |
| `events: E[]` | Things that just happened (`"hit"`, `"clear"`…). The host plays each one's sound and haptic, then empties it. |
| `down(x, y)`, `move(x, y)`, `up()`, `cancel()` | Pointer or touch, in game pixels. |
| `setKey(code, down)` | Keyboard and controller (desktop): return `true` if the key was used. |
| `resize(width, height, hud)` | The iPhone Duo folds and unfolds mid-game; recompute the layout, keep the state. |
| `best`, `calm` | High score; `calm` turns off screen shake and flashes (Reduce Motion). |
| `cleared` | Titles of the tasks a run cleared, emptied when a new run starts. Both apps list them when the run ends. |

Rules of thumb:

- **Seed everything.** Use `mulberry32`, `hash2` and `fbm` from `pixel/terrain.ts` and `fnv1a` from `pixel/hash.ts`, seeded from the projects, so the same workspace gives the same world. Tests depend on it.
- **Use the user's data for meaning, not decoration.** Overdue tasks are threats, priorities are value, notes are discoveries, projects are places. A player should learn something about their week.
- **Lay out against `hudFrame(hud, W, H)`** (`pixel/hud.ts`). It returns the `top`, `bottom` and `content` rows clear of the iPhone Duo's rails, sensor housing and safe areas. Never hard-code a margin.
- **`inputMode`** is `"touch"` on mobile and `"pointer"` on desktop: touch needs on-screen buttons and drags where desktop has keys, and its copy must never mention a key or a click.

### Sound and haptics

Push an event when the action happens in `step()` or an input handler, once per occurrence. Never emit one while drawing: a renderer may redraw or skip a frame.

Add the event to `SOUNDS` in `shared/arcade/pixel/sound.ts` as a few tones, and to `HAPTICS` if it should also buzz. Both hosts synthesise it (`pixel/synth.ts`), so there are no audio files. Loudness is handled for you: each event is scaled to its category's target in `pixel/mastering.ts` (add it to `BIG`, `COMBAT` or `UI` if "world" is wrong), and `pixel/mix.ts` drops instant repeats and turns down pile-ups. A changed recipe needs a new `CACHE` name in `mobile/src/games/pixel/arcade-audio.ts`.

## 3. The renderer

Subclass `PixelPainter` (`pixel/painter.ts`). It gives you `rect`, `circle`, `line`, `text`/`textC` (the 3×5 font in `pixel/font.ts`; add a glyph there if you need a character, or it renders as `?`), `image`/`imageRect`, `bevelPanel`/`bevelButton`, and `stack` for voxel models drawn as stacked slices. `draw()` paints a frame and returns `this.snapshot()`.

Every painter call is a native call on mobile, so keep a frame to a few hundred. Bake anything static into an image once (`makeImage(w, h, rgba)`) and draw that. `calls()` in the harness counts them.

| Module (`shared/arcade/pixel/`) | What it gives you |
|---|---|
| `terrain.ts` | Seeded noise and the scrolling island terrain |
| `models.ts` | `makeModel`: voxel models for `stack`, and clouds |
| `particles.ts` | `ParticleBatch`: pooled 2D particles |
| `ui.ts` | Button and panel shapes, hit tests, scrolling text |

Colours: arcade code uses hex strings (the CSS-variable rule is for the app's UI, not the game canvas).

## 4. Wire it up

1. **Menu:** add the id to `ArcadeGameId` and a cartridge to `CARTRIDGES` in `shared/arcade/menu.ts`, and a small animated picture in `shared/arcade/menu-render.ts`. The menu paginates by itself.
2. **Registry:** add an entry to `GAME_REGISTRY` in `shared/arcade/registry.ts`. Mobile (`/arcade/<id>`) and the harness read it from there.
3. **Desktop:** add the id to `GAMES` in `src/components/arcade/ArcadeView.tsx`.

## 5. Tests

Add `mobile/src/games/<game>/<game>.test.ts` (Vitest, runs in plain Node). Cover:

- The loop: start, win and lose states, and a retry, by stepping the sim and feeding input.
- The rules that use the user's data (an overdue task is a threat, priority sets value…).

Then add the game to `mobile/src/games/arcade/touch-copy.test.ts` and `shared/arcade/pixel/resize.test.ts`, and update the cartridge order in `mobile/src/games/arcade/arcade.test.ts`.

```bash
npx vitest run mobile/src/games shared/arcade
```

```bash
npm run type-check:all
```

## 6. Before you ship

- **Play it in the harness** at folded and unfolded Duo sizes (`w=233&h=320`, `w=320&h=320`, with `duo=1` and `touch=1`), then on a phone.
- **Write `DESIGN.md`:** the loop, what each piece of user data does, and the tuning notes.
- **No changelog entry.** Games are not app-facing (see AGENTS.md).
