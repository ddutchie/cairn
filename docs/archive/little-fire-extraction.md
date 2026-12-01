# A Little Fire: breaking up the monoliths

Status: done (all seven phases). Archived; the code layout and the fingerprint check are summarised in `shared/arcade/little-fire/DESIGN.md`.

`sim.ts` was 6,051 lines in one class and `render.ts` 4,688, with each foe kind spread over about eight places. This plan split them along lines that already existed in the code, one behaviour-preserving step at a time. All paths below are under `shared/arcade/little-fire/`.

| Phase | What | State |
|---|---|---|
| 1 | One definition per foe kind (`foes/`) | Done |
| 2 | Sim systems with a shared context (`systems/`), the cave as its own mode | Ports done; the sim still holds more than orchestration and hero/input |
| 3 | Render passes (`passes/`) | Done |
| 4 | Host contract (`pixel/host-contract.ts`) | Done |
| 5 | Named rig parts (`posePart`), every foe in the model viewer | Done |
| 6 | World generation and terrain queries (`world/`) | Done |
| 7 | The foe loop (`systems/foes.ts`) | Done |

## The check that matters

```bash
npm run arcade:fingerprint
```

Four baselines (about 15 seconds in all). All must stay the same after every step:

- **`hash c694ed0b`**: 24 seeded autopilot nights plus one cavern per class. Hashes every foe and penguin, the hero, the fire and the score on every tick. It also prints how many foes of each kind it saw and a count for each foe sound cue.
- **`pixels a97c64c7`**: 1,200 rendered frames of two seeded evenings (penguins, stalkers, a raid), hashing the framebuffer.
- **`world e92bcf03`**: the generated layout (trees, rocks, camps, bridges, roads, fences, decor, cave entrances, zone centres, the rim nomad) and a grid of terrain queries (`groundHeight`, `surfaceZ`, `zoneAt`, `isWater`, `isDirtPath`, `canWalkTo`) for five project sets, which gives 2, 3 and 4 bridges and five seeds.
- **`screens a0fb884f`**: every 2D painter call, the GPU draw records and the framebuffer across the title, map, sheet, cozy mode, knockdown, NPC visits, a cavern (with its map and the chest) and game over, for each class; plus Tideglass and Wayfinder.

If `hash` changes, a tick moved, a `rand()` draw moved, or a number changed. If `world` changes, generation drew from `rand()` in a different order or a placement rule changed. If `pixels` or `screens` changes, a draw moved, a draw call is in a different order, or a float is computed in a different order. Find which and put it back; don't update the baseline. A deliberate gameplay or look change belongs in its own PR, which then records new baselines here.

`rand()` is the seeded gameplay RNG; `soundRand()` is separate and doesn't affect play.

After each step, also run:

```bash
npm run type-check:all
```

```bash
npx vitest run shared/arcade
```

```bash
cd mobile && npx vitest run src/games
```

```bash
npm run arcade:bench -- little-fire --jit
```

The bench should stay around 1.3 ms draw average.

One commit per ported unit (one foe kind, one system, one pass), so a bad step is easy to find and revert. Never use `git stash` to compare with the old code: other sessions may have uncommitted work in the same checkout. Use `git worktree add --detach <dir> HEAD` and build the old side from it (`--alias:@cairn/shared=<dir>/shared`).

---

## Where things live now

**Foes.** One file per kind in `foes/`, registered in `foes/index.ts` (`FOES`). `FoeArchetype<B>` in `foes/types.ts` documents every hook; read its header first. Per-kind state is in the foe's `brain`. A new kind is a new file plus an entry in `FOES`; the model viewer picks it up.

**Sim.** `systems/ctx.ts` defines `SimCtx`; each system takes `Pick<SimCtx, ...>` so its dependencies are listed in one place. Systems: particles, woodland, clock, fire, wanderers, rim, cozy, soundscape, projectiles, penguins, foes, and `systems/cave.ts` (`CaveMode`). `systems/foes.ts` (`FoeSystem`) is the shared foe loop (spawning, the walk, wound-up strikes, taking blows) and builds the `FoeCtx` that foe hooks get. `tuning.ts` holds constants shared with the sim. The sim keeps thin delegates for its public surface. `RendererPort` in `sim.ts` is everything the renderer plugs into the sim.

**World.** `world/terrain.ts` (`Terrain`) is the surface's seeded shape and its queries. `world/generate.ts` (`generateWorld`) lays a world out from a seed and the projects, through one file per step: river, camps, roads, landmarks, scatter. The steps draw from `rand` in a fixed order and each reads only what earlier steps filled in, so don't reorder them. The sim keeps delegates, the cavern-aware `isWater`/`surfaceZ`, `resetRunState`, and what draws after the layout (cave mouths, rim nomad).

**Rendering.** `passes/index.ts` lists the 3D passes in draw order (`PASSES`), one per profiler phase. Each pass is a function taking its own `Pick<FrameCtx, ...>`; `passes/frame.ts` declares `FrameCtx` and the renderer fills it (`buildFrame`). HUD, overlays and panels are in `passes/hud/`, the cavern in `passes/cave/`, and constants used by several passes in `passes/shared.ts`. `render.ts` keeps setup (sky, camera, light rig, weather and wake stepping), the baked ground, post and the frame context.

Passes were moved verbatim, so some are long (`passes/terrain.ts`, `passes/cave/cave.ts`) and keep their renderer caches on `FrameCtx`.

---

## What's left

Nothing from the plan. `sim.ts` (2,365 lines, from 6,051) holds orchestration (`step`, `startGame`, `buildWorld`), hero/input (`setKey`, `down`, `up`, `performAction`, `stepHero`) and thin delegates; `render.ts` (1,087, from 4,688) holds camera, frame context and the draw loop.

`FoeCtx` stays its own interface rather than a `Pick<SimCtx, ...>`: it speaks the foe author's vocabulary (`particle`, `shake(amount)`, `dropWood`, `sighted`), and `FoeSystem` builds it from `SimCtx` in one place.
