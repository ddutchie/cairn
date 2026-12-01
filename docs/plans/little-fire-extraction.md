# A Little Fire: breaking up the monoliths

Status: in progress. Each phase has its template done and is ready for repeated porting. Move this file to `docs/archive/` when every phase is done.

`sim.ts` was 6,051 lines in one class and `render.ts` 4,688, with each foe kind spread over about eight places. This plan splits them along lines that already exist in the code, one behaviour-preserving step at a time. Every step is checked by `npm run arcade:fingerprint`.

| Phase | What | Template (done) | Left to port |
|---|---|---|---|
| 1 | One definition per foe kind (`foes/`) | `foes/stalker.ts` | imp, spitter, shaman, crawler, brute, bat, titan |
| 2 | Sim systems with a shared context (`systems/`) | `systems/penguins.ts` | clock/weather, fire & torches, trees & drops, NPCs & wisps, rim nomad & edge events, cozy mode, soundscape, projectiles, particles, then the cave as its own mode |
| 3 | Render passes (`passes/`) | `passes/penguins.ts` | camp, props, foes, hero, NPCs, projectiles, fx, overlays, HUD panels, cave |
| 4 | Host contract (`pixel/host-contract.ts`) | Done: hosts no longer test `instanceof LittleFireSim` | — |
| 5 | Named rig parts (`posePart`) | Foe wind-ups and titan slam poses | NPC idle, hero knockdown, other games |

## The check that matters

```bash
npm run arcade:fingerprint
```

Two baselines. Both must stay the same after every step:

- **`hash c694ed0b`**: 24 seeded autopilot nights plus one cavern per class. Hashes every foe and penguin, the hero, the fire and the score on every tick. It also prints how many foes of each kind it saw and a count for each foe sound cue.
- **`pixels a97c64c7`**: 1,200 rendered frames of two seeded evenings (penguins, stalkers, a raid), hashing the framebuffer.

If `hash` changes, a tick moved, a `rand()` draw moved, or a number changed. If `pixels` changes, a draw moved, a draw call is in a different order, or a float is computed in a different order. Find which and put it back; don't update the baseline. A deliberate gameplay or look change belongs in its own PR, which then records new baselines here.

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

## Phase 1: foes

Each kind has a file in `shared/arcade/little-fire/foes/`, registered in `foes/index.ts` (`FOES`). The interface is `FoeArchetype<B>` in `foes/types.ts`; read its header first. All eight kinds already have their **tuning and look** in their file. `STRIKE_WINDUP`, `STRIKE_REACH`, `FOE_MASS`, `FOE_RIG_SCALE`, `HIT_SQUASH` and `DEATH_STYLE` are now built from those files with `foeTable(...)`.

**`foes/stalker.ts` is the template.** It holds its rig split, a typed `StalkerBrain` (pounce, cooldown, crouch) and the hooks `tick`, `react`, `target`, `speedMult`, `telling`, `strideRate`, `pose` and `drawTell`. `sim.ts`, `render.ts` and `character-rigs.ts` call each hook where the stalker code used to be inline.

### Porting a kind

Order: **imp → spitter → shaman → crawler → brute → bat → titan**.

1. Find every site with `grep -n '"<kind>"' shared/arcade/little-fire/{sim,render,character-rigs,autopilot}.ts`, plus the `Enemy` fields it uses (table below).
2. Move its private state into a `<Kind>Brain` interface, created by `brain()`, and remove those fields from `Enemy`. If tests or `autopilot.ts` read them, read `e.brain as <Kind>Brain` instead, and export the brain type from `foes/index.ts`.
3. Move each inline branch into the matching hook, **called at the same point in the tick**. If no hook fits, add an optional one to `FoeArchetype`, document it in `types.ts`, and call it from exactly where the inline code was.
4. Move its rig `classify` from `character-rigs.ts` into `rig` (with `gait`), and its pose branch from `foePose` into `pose`.
5. Fingerprint, tests, commit.

| Kind | `Enemy` fields to move into its brain |
|---|---|
| imp | `flankSign` (the bat reads it too: give the bat its own copy) |
| bat | `flying`, `altitude`, `swoopPhase`, `swoopTimer` (keep `aim` on `Enemy`; the spitter shares it) |
| spitter | none of its own; its behaviour is the range-band block in `stepEnemies` |
| shaman | the cast timing (`warded` is set on *other* foes, so it stays on `Enemy`) |
| crawler | `climb` |
| titan | `slamEcho`, `slamCd`, `slamWindup`, `slamRecover`, `slamRadius`, `chargeTimer`, `chargeCd`, `kitedTicks`, `enraged` |
| (none) | `nest`, `dormant`, `parentId` are cavern encounter state, not a kind; they stay on `Enemy` |

Watch for:

- **`flying` is read outside the foe loop** (separation, spawning, the ambient call, the renderer's tell check). Replace it with a field on the archetype (`flies: true`), not a brain lookup.
- **The titan has two spawn paths.** `spawnBoss` builds its own `Enemy`; call `brain()` there too.
- **Cavern bosses** (`e.caveBoss`) run `stepCaveBoss` and fall through to the shared loop when it returns false. That branch is not a kind; leave it.
- **`autopilot.ts` reads titan slam state** to dodge. Keep it working; it drives the fingerprint.
- **Death effects** (the burst/scorch chain in `damageEnemy`, the flash and decal chains in render's death loop) are per kind too. Add `onDeath` (sim) and `deathFx` (render) hooks with the second kind that needs them, and move the stalker's then too. It uses the default scorch and the dark decal.
- **Inside `foePose`**, a kind's `pose` runs *before* the shared wind-up layer. If it assigns a value the wind-up then adds to, as the stalker's pounce pitch does, keep that order.
- **`FoeCtx` has no RNG on purpose.** If a kind's inline code drew from `this.rand()`, add `rand()` to `FoeCtx` and call it at the same point.

Done when `kind === "<foe kind>"` no longer appears in `sim.ts`, `render.ts` or `character-rigs.ts`, the fields in the table are gone from `Enemy`, and `foeRig` has no per-kind branches.

---

## Phase 2: sim systems

`systems/ctx.ts` defines `SimCtx`: live getters for the state systems read, plus bound services (`rand`, `soundRand`, `nextId`, `soundAt`, `burst`, `addScore`) and world queries. `LittleFireSim` builds one in its `ctx` field. Each system declares the slice it uses as `type XCtx = Pick<SimCtx, ...>`, so its dependencies are listed in one place and a test can pass a small fake.

**`systems/penguins.ts` is the template.** `PenguinSystem` owns `penguins` and its spawn cooldown, has `reset()` for a new run, and `step()` is called where `stepPenguins()` was. The sim keeps `spawnPenguin()` and a `penguins` getter and setter, so tests and the renderer work unchanged. The `Penguin` types moved with it and are re-exported from `sim.ts`.

### Porting a system

Order, roughly by how self-contained each is:

1. `stepParticles` + `spawnBurst` + particle cap → `systems/particles.ts`. `SimCtx.burst` then calls the system.
2. `stepTreesAndDrops` + `chopTree` + wood drops → `systems/woodland.ts`
3. `stepClock` (day/night phase, weather, snow, wave timing) → `systems/clock.ts`. It is big; split weather out if it helps.
4. Fire, torches, wards (`feedFire`, `placeTorch`, `castWard`, fire-damage helpers) → `systems/fire.ts`
5. `stepNpcsAndWisps`, trading (`tradeWithNpc`, `npcTradeOptions`…), babble/voices → `systems/wanderers.ts`. Rim nomad and edge events → `systems/rim.ts`.
6. Cozy mode (`enterCozyMode`, `exitCozyMode`, `stepCozyAmbient`) → `systems/cozy.ts`
7. `stepSoundscape`, `stepEnemyCall`, `stepWarnings`, ambience beds → `systems/soundscape.ts`
8. `stepProjectiles` + `stepFoeShots` → `systems/projectiles.ts`
9. `stepHero` and input (`down`/`move`/`up`/`setKey`, button rects) are the most entangled; do them last.
10. **The cave as a mode.** Every `cave*` method on the sim (`enterCave`, `leaveCave`, `startCaveEncounter`, `stepCaveBoss`, `stepCaveTraps`, `stepCaveDrips`, the cave nav and map helpers) → a `CaveMode` class in `systems/cave.ts` that owns `sim.cave`. The overworld calls stay on the sim until a matching `OverworldMode` is worth having.

For each:

- Move the methods and the state only they use into the system class. Rewrite `this.x` as `ctx.x` and add each new member to `SimCtx`: a getter for state, an arrow function for a service. Put the system's own state on the system.
- Keep the call in `step()` at the same position. Keep `reset()` work where the sim's run reset did it, in the same order.
- Keep the sim's public surface (methods and fields used by the renderer, tests, autopilot and hosts) as thin delegates or getters. Don't change callers in the same commit.
- If a system needs another system, give it the other one's narrow interface through `SimCtx` (e.g. `burst`), not the object itself.
- `FoeCtx` (phase 1) is a separate, smaller context. Once phase 2 is done, consider making it `Pick<SimCtx, ...>`.

Done when `LittleFireSim` holds only orchestration (constructor, `startGame`, `step` ordering, delegates) and the hero/input code, and the cave lives in its own mode.

---

## Phase 3: render passes

`passes/frame.ts` defines `FrameCtx`: the sim, `fb`, `cam`, the detail centre (`cx`, `cy`), `propR2`, the character rigs and `sunExposure`. `draw()` fills it once after its setup phase. A pass is a function `drawX(f: FrameCtx)` in its own file. It draws and never changes sim state.

**`passes/penguins.ts` is the template.**

### Porting a pass

`draw()` is already split into phases marked by `prof?.begin(...)`: setup, terrain, camp, props, actors, fx, post, blit. Port inside them:

1. **actors** first, one per kind of thing: foes (with `foePose`/`foeSquash` and the death shatter), the hero (with `updateRig` and the knockdown pose), NPCs and the rim nomad, projectiles, wisps.
2. **camp** (tent, banners, fire pit, torches) and **props** (trees, rocks, decor, drops).
3. **fx** (`drawVoxelFlames`, blob shadows, `drawSlamRings`, fog, weather).
4. 2D overlays and panels (`drawWorldOverlays`, `drawHud`, `drawMap`, `drawCharacterSheet`, title, game over) → `passes/hud/*`.
5. **The cave** (`drawCave` and its helpers) → `passes/cave/*`, mirroring phase 2's cave mode.

For each:

- Move the code verbatim, replacing `this.sim` with `f.sim`, and so on. Renderer state the pass needs (mesh caches, pools like `debris`, `flashes`, `decals`) goes onto `FrameCtx` as a readonly reference, not the renderer itself.
- Keep the draw order exactly. The framebuffer is order-sensitive: glow paint, lights on/off, stipple. `pixels` catches any change.
- When a phase is all passes, `draw()` becomes `for (const pass of PASSES) { prof?.begin(pass.name); pass.draw(f); prof?.end(pass.name); }`. Don't make that change until every pass in the phase is ported.

The renderer still writes into the sim in two places: `sim.raycast` (tap-to-walk picking) and `sim.acousticSample` (weapon reflections). Move both behind small interfaces the sim declares, in the step that ports their code (`pickWorld` with the hero/input work; `probeWeaponAcoustics` with fx).

---

## Phase 4: host contract (done)

`shared/arcade/pixel/host-contract.ts` holds the optional sim members hosts look for: `SpatialAudioSim` (`soundCues`, `weaponReflection`, `impactEcho`, `acousticDebug`) and `TouchSim` (`pressActionButton`, `multiTouch`). `RegistrySim` and desktop `PixelGame.sim` include them. `PixelScreen.tsx` and `gpu-arcade-standalone.ts` check for those members, not for `LittleFireSim`.

Still open, not urgent:

- `LittleFireSim.weaponReflection` reads `Date.now()` inside the sim. It only affects audio, but it breaks the "frames, not wall-clock" rule; stamp the sample with the sim tick instead.
- The mobile WebView bundle (`mobile/src/webview-assets/gpu-arcade-assets.ts`) is regenerated by `npm start`/`ios` in `mobile/`, or by `npm run gen:gpu-arcade`. Regenerate and commit it when this work lands, from a clean tree.

---

## Phase 5: named rig parts

`RigKit.slot` maps part names (from the `PartSpec`s) to indices, and `posePart(kit, pose, "armR")` returns that part's pose entry or `undefined` when the rig has no such part. Converted so far: the shared foe wind-up, the shaman cast and the titan slam/charge poses in `render.ts`.

Left to convert (each is a plain swap of `pose.parts[N]` for `posePart(kit, pose, name)`, checked with `pixels`):

- `render.ts`: NPC idle (two places, around the NPC and rim-nomad draws) and `knockdownPose`.
- `cave-boss-visual.ts` (10 uses), `model-viewer/little-fire-catalogue.ts` (1), and in other games `tideglass/render.ts` (10) and `wayfinder/island3d.ts` (4). These are outside Little Fire, so check them with each game's own tests, `npm run arcade:bench -- <game> --jit`, and a look in `npm run arcade:play`.
- The root part is index 0 by construction (`parent: -1`, listed first); `pose.parts[0]` for "the body" is fine to keep.

Then: the model viewer can list every foe from `FOES` with its idle, walk, wind-up and death poses automatically. That is a small feature once phase 1 is done.
