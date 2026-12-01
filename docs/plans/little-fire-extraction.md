# A Little Fire: breaking up the monoliths

Status: phases 1–5 are done. Phase 6 (world generation) is next and is written up below for whoever ports it.

`sim.ts` was 6,051 lines in one class and `render.ts` 4,688, with each foe kind spread over about eight places. This plan split them along lines that already existed in the code, one behaviour-preserving step at a time. All paths below are under `shared/arcade/little-fire/`.

| Phase | What | State |
|---|---|---|
| 1 | One definition per foe kind (`foes/`) | Done |
| 2 | Sim systems with a shared context (`systems/`), the cave as its own mode | Ports done; the sim still holds more than orchestration and hero/input |
| 3 | Render passes (`passes/`) | Done |
| 4 | Host contract (`pixel/host-contract.ts`) | Done |
| 5 | Named rig parts (`posePart`), every foe in the model viewer | Done |
| 6 | World generation and terrain queries (`world/`) | Planned (see "Phase 6") |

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

**Sim.** `systems/ctx.ts` defines `SimCtx`; each system takes `Pick<SimCtx, ...>` so its dependencies are listed in one place. Systems: particles, woodland, clock, fire, wanderers, rim, cozy, soundscape, projectiles, penguins, and `systems/cave.ts` (`CaveMode`). `tuning.ts` holds constants shared with the sim. The sim keeps thin delegates for its public surface. `RendererPort` in `sim.ts` is everything the renderer plugs into the sim.

**World** (after phase 6). `world/terrain.ts` is the seeded terrain and its queries; `world/generate.ts` lays a world out from a seed and the projects. The sim keeps delegates and the cave-aware `isWater`/`surfaceZ`.

**Rendering.** `passes/index.ts` lists the 3D passes in draw order (`PASSES`), one per profiler phase. Each pass is a function taking its own `Pick<FrameCtx, ...>`; `passes/frame.ts` declares `FrameCtx` and the renderer fills it (`buildFrame`). HUD, overlays and panels are in `passes/hud/`, the cavern in `passes/cave/`, and constants used by several passes in `passes/shared.ts`. `render.ts` keeps setup (sky, camera, light rig, weather and wake stepping), the baked ground, post and the frame context.

Passes were moved verbatim, so some are long (`passes/terrain.ts`, `passes/cave/cave.ts`) and keep their renderer caches on `FrameCtx`.

---

## What's left

None of this blocks the split; take each as its own change.

- **The foe loop** (`stepEnemies`, `damageEnemy`, spawning, `strikeHero`/`strikeFire`) is still on `LittleFireSim`. After phase 6 it is the largest piece left that isn't orchestration or hero/input.
- `FoeCtx` could become a `Pick<SimCtx, ...>`.

---

## Phase 6: world generation

`buildWorld` is 515 lines in `sim.ts`, and the terrain queries it relies on (`groundHeight`, `zoneAt`, the river, the bridges) read about fifteen private fields that only generation writes. After this phase, the sim asks a `Terrain` for heights and calls one function to lay the world out.

### Target shape

```
world/
  terrain.ts    class Terrain: the seeded shape and its queries
  generate.ts   generateWorld(): the steps below, in order
  river.ts      placeRiver, placeBridges
  camps.ts      placeCamps (biome shuffle, zone centres, NPCs); the camp table as data
  roads.ts      placeRoads, placeFences
  landmarks.ts  placeLandmarks (cavern arch, crag ring, ruins, hollow ring)
  scatter.ts    scatterTrees, scatterRocks
```

**`Terrain`** holds what generation decides and the queries read: `terrainSalt`, `terrainOffX/Y`, `terrainRelief`, `campHills`, the river parameters (`riverSide`, `riverBaseY`, `riverSlope`, `riverPhase1/2`, `riverAmp1/2`), `zoneCenters`, `biomeQuadrants`, `bridges` and `roads`. Its methods move verbatim: `riverCenterY`, `riverHalfWidth`, `zoneAt`, `bridgeDeckAt`, `groundHeight`, `isDirtPath`, `crossesBridgeRail`, and a cave-free `waterAt` (the body of `isWater` after its cave check). The constructor takes the seed and fills the fields that come from seed bits (salt, offsets, relief, camp hills): these draw nothing from `rand()`. Generation steps fill the rest while they run.

**The sim** keeps `terrain: Terrain` (replaced on every build) and one-line delegates for the public surface, so the renderer, `SimCtx`, systems and passes don't change: `groundHeight`, `riverCenterY`, `riverHalfWidth`, `zoneAt`, `bridgeDeckAt`, `isDirtPath`, `riverSide`, `bridges`, `roads`. The cave-aware queries stay on the sim and call the terrain: `isWater` (false underground), `surfaceZ` and `caveBaseAt` (cavern floor when `caveRoom` is set).

**`generateWorld(terrain, projects, rand)`** returns a `WorldLayout` (`trees`, `rocks`, `npcs`, `torches`, `fences`, `decor`, `decorBlockers`). Each step is a plain function taking `(terrain, draft, rand)` plus what it needs (camps take the projects for note lore and accents). Steps run in exactly today's order: river, bridges, camps, roads, fences, landmarks, trees, rocks, then `placeDecor`. The draft is the `DecorSource` `placeDecor` already takes, so the sim no longer passes itself.

**What stays in `buildWorld`**, renamed to say what it does:
1. Reseed: `this.rand = mulberry32(this.seed)`, `worldVersion++`.
2. Reset per-run state (enemies, particles, pops, cozy, trade, edge event, nomad, boss flag). This isn't generation; most of it is repeated in `startGame`. Move it into one `resetRunState()` that both call, but only assignments that draw nothing and read nothing.
3. `this.terrain = new Terrain(this.seed)`, then `Object.assign` the layout from `generateWorld`.
4. `caveMode.placeCaveEntrances()` and `relocateRimNomad()`, which draw from `rand()` after the layout. Keep them last and in the sim.

### Traps

- **RNG order is the whole game.** `generateWorld` takes the sim's `rand` closure and must make every draw in today's order, including ones hidden in helpers. `j()` in the camp step draws inside `farSideY`/`nearSideY`, which run while the `quadSlots` array literal is built, so keep that literal's element order. The Fisher–Yates biome shuffle draws from the top index down. `tryPlaceTree` draws for kind only when `nearRiver` is true (`&&` short-circuits); keep the condition order. `world` catches any slip.
- **Steps query the terrain mid-build.** Camps read the river; roads and landmarks read `isWater` (needs bridges); trees and rocks read the zone centres, the river, `isDirtPath` (needs roads) and `groundHeight` (needs hills and the river). Each step only sees terrain filled by the steps before it, so the order above is also a dependency order. Don't reorder to tidy up.
- **`isWater` during generation.** `startGame` clears the cavern before it builds, and the constructor has none, so generation can call `terrain.waterAt` directly. Assert `!this.cave` at the top of `buildWorld` while porting, then remove the assert.
- **`groundHeight` is hot.** Foes, the hero, particles and the ground bake call it constantly. The delegate adds one property load; check `npm run arcade:bench -- little-fire --jit` after the first commit. If it moves, have the bake and the foe loop hold the terrain directly.
- **The sim's `campHills`/`zoneCenters` defaults** (the field initialisers before the first build) must become `Terrain`'s defaults, or a query made before `buildWorld` returns something different. The constructor calls `buildWorld` right away, so nothing should query earlier; `world` would show it if something did.

### Commits, in order

Run the fingerprint (all four lines), type-check and tests after each.

1. `world/terrain.ts`: the class, its fields and queries; the sim holds one and delegates. Generation still writes through `this.terrain.*`. Bench here.
2. `world/river.ts`: `placeRiver` and `placeBridges`.
3. `world/camps.ts`: the camp step and its table. This is the largest step; move the `campDefs` table as a const first, then the code.
4. `world/roads.ts`: roads and fences.
5. `world/landmarks.ts`.
6. `world/scatter.ts`: trees, then rocks (two commits if the diff is hard to read).
7. `world/generate.ts`: `generateWorld` and `WorldLayout`; `buildWorld` shrinks to the four parts above, and `resetRunState()` is shared with `startGame`.
8. Update "Where things live now" in this file and move phase 6 to Done.
