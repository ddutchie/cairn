# Arcade Overhaul — Extraction, Gameplay, Worldgen & Workspace Realism

Comprehensive pass across all 11 shared Cairn Arcade games (`shared/arcade/`), desktop host (`src/components/arcade/`), mobile host (`mobile/src/components/`, `mobile/app/`), and the play/bench harness (`scripts/arcade-play/`).

One commit per phase. Keep `shared/arcade/` pure TypeScript (no Electron, Node, DOM, or React Native imports).

| Phase | Scope | Status |
|---|---|---|
| 1 | Shared pixel UI/sim/3D kits, sim input normalization, game registry & host consolidation, responsive menu | done |
| 2 | Critical gameplay bug & loop fixes across all 10 playable games + regression tests | done |
| 3 | World generation rework & Basecamp / A Little Fire differentiation | todo |
| 4 | "The Workspace" sprite-stacked visual realism pass & sim polish | todo |

---

## Phase 1 — Shared Foundation, Host Consolidation & Menu Upgrade

- [x] **Shared UI & Pixel Painter Kit (`shared/arcade/pixel/ui.ts`, `painter.ts`)**
  - `Rect`, `inRect(r, x, y, pad)`
  - `PixelPainter`: `withShake`, `blitFB`, `pill`, `actionPill`, `bar`, `bannerBar`, `speechBubble` (clamped), `drawCompass`
- [x] **Shared Sim & Bake Kits (`shared/arcade/pixel/sim-kit.ts`, `rgba-buf.ts`, `raster3d.ts`)**
  - `fnv1a`, `seedFromProjects`, `KeyAxes`, `DragStick`, `Juice`, `ParticlePool`, `PopPool`
  - `RgbaBuf`, `CachedImg`
  - `worldToScreen`, `raycastHeightfield`, `ensureFB`, `Framebuffer3D.drawGroundShadow`
  - Dedupe all 6 local `rgb()` copies to import from `pixel/terrain.ts`; adopt shared `fnv1a`, `inRect`, `worldToScreen`, `ensureFB`, `blitFB`, `drawCompass`, clamped `speechBubble`
- [x] **Normalize Sim Input & Lifecycle Contracts**
  - `TaskForceSim`, `StackerSim`, `BreakoutSim`: support standard `projects?` spec + `down/move/up/cancel/setKey` alongside legacy methods
  - `BasecampSim`, `WayfinderSim`, `PowderRunSim`: add `cancel()` and clean `resize()` pointer reset
- [x] **Centralized Haptics, Shared Registry & Host Consolidation**
  - `HAPTICS` map beside `SOUNDS` in `shared/arcade/pixel/sound.ts`
  - Shared `buildArcadeProjects` / normalization constants in `shared/arcade/pixel/arcade-data.ts`
  - `shared/arcade/registry.ts` (`GAME_REGISTRY`, `PlayableGameId`, `isPlayableGameId`)
  - Simplify `src/components/arcade/ArcadeView.tsx` and `scripts/arcade-play/games.ts` to derive from `GAME_REGISTRY`
  - Consolidate mobile `*Game.tsx` + `mobile/app/*.tsx` into `mobile/src/components/ArcadeGame.tsx` + `mobile/app/arcade/[game].tsx` (keeping `/office`), update `mobile/app/_layout.tsx` and `mobile/src/components/ArcadeMenu.tsx` (with `resize`!)
- [x] **Responsive Arcade Menu (`menu.ts`, `menu-render.ts`)**
  - Fix page-3 layout jump (compute layout height from `rowsPerPage`, not `slice.length`)
  - Responsive 2-column grid on wide screens (`>= 340` px) + dynamic `pageCount` on `resize`
  - Add `up()` and `setKey()` to `ArcadeMenu`; remove dead `terrainPump` hook; dedicated `little-fire` thumbnail
- [x] **Verification & Tests**
  - Tests for `sim-kit`, `ui`, `registry`, expanded `arcade.test.ts`, `touch-copy.test.ts` (including `little-fire`)
  - `vitest`, `npm run type-check:all`, `npm run compile`, `npm run arcade:bench`

---

## Phase 2 — Critical Gameplay Bug & Loop Fixes (All 10 Playable Games)

- [x] **Tideglass**: Add Rest/Pass-Time bench/control to skip to next beat, allow post-ebb shard recovery (or clean day-restart), fix `cycleTick % CYCLE_FRAMES` clock wrap at 12:00, show `GLASS X/4 -> GLIDE` HUD cue, remove `s.rand()` mutation from `render.ts`, fix narrow-screen `act`/`hop` button overlap.
- [x] **Powder Run**: Require wall/ramp launch (or distinct trick) for `chain` (kill flat ollie+grab `CHAIN X5` exploit), add launch-grace frames before arrows trigger air spins, fix `1080` spin counter bug, ensure overlap-free feature placement + reachable S-grade lines, remove `s.rand()` from `render.ts`, drop unused eager voxel models in `models.ts`.
- [x] **Angler**: Fix desktop Space-hold reeling rate (`rate ~0.75` instead of decaying to `0` in 10 frames), wire `TANK` button & `KeyT` during `"fight"`, seed ponds by `fnv1a(project.id)` instead of array index, trim top-end pike/koi stamina & speed up far-cast approach.
- [x] **Wayfinder**: Guard empty-workspace instant end, round-robin note selection across projects instead of linear `.slice(0, 36)`, add sea-clock tick cost on exploration + active timing/parry in expedition combat, bind `ArrowDown`/`KeyS` brake, offset card buttons with `slide` during walk-in, guard `camY` for tall viewports, populate `sim.cleared` with delivered tasks.
- [x] **Breakout**: Fix `crack()` post-flip teleport bug on 2-HP bricks, enforce `min |vx|` + ceiling anti-stall nudge, add `streak` score multiplier, real multi-ball on `+` capsule, fix `RunResults` popping on mid-run board clear, fix `PYRAMID` empty top row on 6-col screens, normalize brick column count across screen widths, use `mulberry32` instead of `Math.random`.
- [x] **Stacker**: Decouple slide speed from viewport width (scale with `baseW` / travel span, capped relative to `PERFECT`), update `baseW`/`speed` on `resize()`, fix starfield resize in `render.ts`, separate `score` vs `stones` on end screen.
- [x] **Inbox Zero**: Fit board dynamically above `shopY` so mobile safe areas never hide the bottom rows/deadline bar, add "START WAVE" / Ready phase after full-refund transitions, widen `#BATCH` splash & fix dead-target projectile impact, make `#BUG` prioritize unslowed cards & scale slow on upgrade, make `#FOCUS` target highest-HP card, sort projects by size *before* slicing to `MAX_WAVES`, pass run seed.
- [x] **Task Force**: Guard player ram damage behind `p.inv === 0`, make boss invulnerable during entrance + add boss body collision, clamp `medium` dive/homing inside screen bounds, spawn periodic non-note weapon/shield drops, pass dynamic run seed.
- [x] **Regression tests**: Add test cases for every fixed exploit/softlock/physics bug in `mobile/src/games/*`.

---

## Phase 3 — World Generation Rework & Basecamp / A Little Fire Differentiation

- [ ] **Pivot Basecamp (`shared/arcade/basecamp/`)**
  - Strip redundant hearth fuel bar, watchfire braziers, and Twilight wisp night-wave survival (owned by *A Little Fire*).
  - Pivot into a cozy **workspace settlement-builder & clockwork mystery**: upgrade all project lodges (with note-driven library/monument upgrades), manage settler daily schedules & interlocking secrets (sluice/pond causeway, dusk bell/radio, Fifth Cairn), add a **Sundial / Bench fast-forward** so players never wait idly for dusk/night.
  - Replace the hardcoded `420×420` `mulberry32(4179)` map with a **seeded, viewport-adaptable procedural valley** (scaling 1–8+ projects cleanly, centering maps smaller than viewport, fixing negative shake blit, adding solid obstacle collision).
- [ ] **Rework A Little Fire (`shared/arcade/little-fire/`)**
  - Own **3D campfire action-survival**: remove Day-1 unlit-fire exploit (start fire lit or gate chopping/upgrades), prevent ranged projectiles from chopping trees & buff Melee Warden sustain/armor, replace vestigial bridge braziers with portable camp torches.
  - Seed procedural river meanders and generate **project-driven biome camps & bridges** (1 per active project up to 6, displaying `npc.noteTitle` lore/bonuses).
  - Fix MAP button 8px Y-offset mismatch, require explicit title click on class/start, add obstacle-aware enemy steering, populate or remove dead `fences`.
- [ ] **Inbox Zero Procedural Flows**: Replace 5 hardcoded `FLOW_CELLS` polylines with a seeded orthogonal path generator per project.
- [ ] **Powder Run & Angler Worldgen**:
  - Powder Run: subtle seeded chute bends / width modulation by biome, overlap-free obstacle generation, multi-run loop for 1-project workspaces.
  - Angler: varied seeded pond shorelines (coves, peninsulas, cover hotspots with bite bonus), `< SPOT >` navigation, wild fish fallback when ponds are empty.
- [ ] **Tideglass Scaling Polish**: Fix 4-vs-6 project slice mismatch and 1-project ×6 rib duplication in `terrain.ts`.

---

## Phase 4 — "The Workspace" Visual Realism Pass (Sprite-Stacked) + Sim Polish

- [ ] **Sim Polish (`shared/arcade/workspace/`)**
  - Fix `CONTRACTOR` multi-desk Map collision (key `workers` by desk id / `${holder}#${deskIndex}`).
  - Add backlog/ambient staffing fallback so workspaces with open tasks/notes and 0 `doing` cards aren't ghost towns.
  - Adapt Week Wall on narrow screens (`< 280` px) to a readable 3-day / paged agenda layout and deduplicate this-week overdue cards.
  - Persist `cairn.best` alongside `decor`.
- [ ] **Opt-in Material & AO Voxel Shading (`shared/arcade/pixel/models.ts`)**
  - Add optional `ModelStyle` to `makeModel`: warm top-left sunlight + cool shadow fill, per-voxel neighbor ambient occlusion (AO) at creases, subtle vertical height gradient, and soft tinted outlines (`outline: "soft"`) to replace harsh 2–3px `#0d1426` cartoon borders.
- [ ] **2× Native Voxel Resolution Models (`shared/arcade/workspace/models.ts`)**
  - Author office models at `2×` voxel density rendered at `k=1` (normal) / `k=1.5` (zoomed) — same footprint, 4× detail, fewer slice draws:
  - Desks with wood-grain bevels, under-desk 3-drawer pedestals, thin-bezel monitors with code/UI lines, desk mats, articulated desk lamps, and seeded per-project clutter.
  - Ergonomic 5-star chairs, espresso station, translucent ribbed water cooler, detailed multi-tray printer, ceramic pots with multi-tone foliage, refined workers/cat/robot.
- [ ] **Architectural Room, Baked Sand Garden & Lighting (`shared/arcade/workspace/render.ts`)**
  - Bake `drawSandGarden` into `floorMap` (cutting mobile painter calls from 310/frame toward ~130/frame).
  - Multi-tone oak planks with grain + staggered joints + baseboard AO + detailed woven rug + sunlit dust motes.
  - Baked architectural back wall with wainscoting, subtle corner shadows, and recessed windows with exterior skyline/trees + sky gradient.
  - Two-layer contact + directional sun shadows, and warm desk-lamp + cool screen-blue night pools in `nightMap`.
