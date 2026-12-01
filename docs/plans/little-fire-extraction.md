# A Little Fire: breaking up the monoliths

Status: the planned ports are done. One goal of phase 2 is still open (see "What's left"), so this file stays in `docs/plans/`.

`sim.ts` was 6,051 lines in one class and `render.ts` 4,688, with each foe kind spread over about eight places. This plan split them along lines that already existed in the code, one behaviour-preserving step at a time. All paths below are under `shared/arcade/little-fire/`.

| Phase | What | State |
|---|---|---|
| 1 | One definition per foe kind (`foes/`) | Done |
| 2 | Sim systems with a shared context (`systems/`), the cave as its own mode | Ports done; the sim still holds more than orchestration and hero/input |
| 3 | Render passes (`passes/`) | Done |
| 4 | Host contract (`pixel/host-contract.ts`) | Done |
| 5 | Named rig parts (`posePart`), every foe in the model viewer | Done |

## The check that matters

```bash
npm run arcade:fingerprint
```

Two baselines. Both must stay the same after every step:

- **`hash c694ed0b`**: 24 seeded autopilot nights plus one cavern per class. Hashes every foe and penguin, the hero, the fire and the score on every tick. It also prints how many foes of each kind it saw and a count for each foe sound cue.
- **`pixels a97c64c7`**: 1,200 rendered frames of two seeded evenings (penguins, stalkers, a raid), hashing the framebuffer.

If `hash` changes, a tick moved, a `rand()` draw moved, or a number changed. If `pixels` changes, a draw moved, a draw call is in a different order, or a float is computed in a different order. Find which and put it back; don't update the baseline. A deliberate gameplay or look change belongs in its own PR, which then records new baselines here.

`rand()` is the seeded gameplay RNG; `soundRand()` is separate and doesn't affect play.

`pixels` draws only the surface framebuffer. It never draws the cavern, the HUD, the map or the panels, so for a change there, hash the old and new frames yourself (including painter calls) from a worktree.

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

**Rendering.** `passes/index.ts` lists the 3D passes in draw order (`PASSES`), one per profiler phase. Each pass is a function taking its own `Pick<FrameCtx, ...>`; `passes/frame.ts` declares `FrameCtx` and the renderer fills it (`buildFrame`). HUD, overlays and panels are in `passes/hud/`, the cavern in `passes/cave/`, and constants used by several passes in `passes/shared.ts`. `render.ts` keeps setup (sky, camera, light rig, weather and wake stepping), the baked ground, post and the frame context.

Passes were moved verbatim, so some are long (`passes/terrain.ts`, `passes/cave/cave.ts`) and keep their renderer caches on `FrameCtx`.

---

## What's left

None of this blocks the split; take each as its own change.

- **The foe loop** (`stepEnemies`, `damageEnemy`, spawning, `strikeHero`/`strikeFire`), **world generation** (`buildWorld`) and **terrain queries** are still on `LittleFireSim`. They were not on the phase 2 port list, but its goal was a sim holding only orchestration and hero/input.
- `FoeCtx` could become a `Pick<SimCtx, ...>`.
- `weaponReflection` (now in `systems/soundscape.ts`) still reads `Date.now()`. It only affects audio, but breaks the "frames, not wall-clock" rule; stamp the sample with the sim tick instead. This changes behaviour.
- Extending `npm run arcade:fingerprint` to cover the cavern and the 2D painter calls would close the gap noted above. It records a new `pixels` baseline.
