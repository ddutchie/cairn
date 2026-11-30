# Arcade Overhaul — Extraction, Gameplay, Worldgen & Workspace Realism

Comprehensive pass across all 11 shared Cairn Arcade games (`shared/arcade/`), desktop host (`src/components/arcade/`), mobile host (`mobile/src/components/`, `mobile/app/`), and the play/bench harness (`scripts/arcade-play/`).

One commit per phase. Keep `shared/arcade/` pure TypeScript (no Electron, Node, DOM, or React Native imports).

| Phase | Scope | Status |
|---|---|---|
| 1 | Shared pixel UI/sim/3D kits, sim input normalization, game registry & host consolidation, responsive menu | done |
| 2 | Critical gameplay bug & loop fixes across all 10 playable games + regression tests | done |
| 3 | World generation rework & Basecamp / A Little Fire differentiation | done |
| 4 | "The Workspace" sprite-stacked visual realism pass & sim polish | done |
| 5 | "The Workspace" living office — 2× voxel carry props, voxel cairn, & emergent events | done |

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

- [x] **Pivot Basecamp (`shared/arcade/basecamp/`)**
  - Removed hearth fuel bar, watchfire braziers, and Twilight wisp night-wave combat (now owned by *A Little Fire*).
  - Pivoted into a cozy **workspace settlement-builder & clockwork mystery**: 3-tier lodges (Tent → Workshop Lvl 2 → Archive Monument Lvl 3 with `SUNDIAL_MODEL`), active settler daily schedules, 5 interlocking secrets, and a **Sundial fast-forward** (`NEXT` / Sundial / `T`).
  - Replaced the static `420×420` map with a **seeded, viewport-adaptable procedural valley** (scaling 1–8 projects cleanly, centering maps smaller than viewport, clamping negative shake blits, adding solid obstacle collision).
- [x] **Rework A Little Fire (`shared/arcade/little-fire/`)**
  - Owns **3D campfire action-survival**: lit Day-1 start (`FIRE_START`), close-range tree chopping (ranged/magic projectiles hit enemies only), buffed Melee Warden (`120 HP`, 25% armor, `+4 HP` kill sustain), and **portable Camp Torches** (`2` wood, max `4`, lasts `2` nights).
  - Seeded river meanders and **project-driven biome camps & bridges** (`2–4` crossings) carrying workspace `noteTitle` lore plus roadside split-rail fences.
  - Fixed MAP button 8px Y-offset mismatch, required explicit title click on class/start, added obstacle-aware enemy steering around water and solid rocks.
- [x] **Inbox Zero Procedural Flows**: Replaced 5 hardcoded `FLOW_CELLS` polylines with `generateFlow(seed)` per project (orthogonal horizontal serpentine + vertical switchbacks).
- [x] **Powder Run & Angler Worldgen**:
  - Powder Run: seeded chute bends + biome width modulation and `>=3` runs even for 1-project workspaces.
  - Angler: multi-harmonic seeded pond shorelines, `CoverSpot` hotspots with a 40% bite speed bonus, `<` / `>` (`KeyP` / `KeyN`) spot navigation, and wild fish fallback when ponds empty.
- [x] **Tideglass Scaling Polish**: Fixed 4-vs-6 project slice mismatch (`STRETCHES`) and balanced 1-project task allocation across stretches without 6× rib duplication.

---

## Phase 4 — "The Workspace" Visual Realism Pass (Sprite-Stacked) + Sim Polish

- [x] **Sim Polish (`shared/arcade/workspace/`)**
  - Fix `CONTRACTOR` multi-desk Map collision (key `workers` by desk id / `${holder}#${deskIndex}`).
  - Add backlog/ambient staffing fallback so workspaces with open tasks/notes and 0 `doing` cards aren't ghost towns.
  - Adapt Week Wall on narrow screens (`< 280` px) to a readable 3-day / paged agenda layout and deduplicate this-week overdue cards.
  - Persist `cairn.best` alongside `decor`.
- [x] **Opt-in Material & AO Voxel Shading (`shared/arcade/pixel/models.ts`)**
  - Add optional `ModelStyle` to `makeModel`: warm top-left sunlight + cool shadow fill, per-voxel neighbor ambient occlusion (AO) at creases, subtle vertical height gradient, and soft tinted outlines (`outline: "soft"`) to replace harsh 2–3px `#0d1426` cartoon borders.
- [x] **2× Native Voxel Resolution Models (`shared/arcade/workspace/models.ts`)**
  - Author office models at `2×` voxel density rendered at `k=1` (normal) / `k=1.5` (zoomed) — same footprint, 4× detail, fewer slice draws:
  - Desks with wood-grain bevels, under-desk 3-drawer pedestals, thin-bezel monitors with code/UI lines, desk mats, articulated desk lamps, and seeded per-project clutter.
  - Ergonomic 5-star chairs, espresso station, translucent ribbed water cooler, detailed multi-tray printer, ceramic pots with multi-tone foliage, refined workers/cat/robot.
- [x] **Architectural Room, Baked Sand Garden & Lighting (`shared/arcade/workspace/render.ts`)**
  - Bake `drawSandGarden` into `floorMap` (cutting mobile painter calls from 310/frame toward ~130/frame).
  - Multi-tone oak planks with grain + staggered joints + baseboard AO + detailed woven rug + sunlit dust motes.
  - Baked architectural back wall with wainscoting, subtle corner shadows, and recessed windows with exterior skyline/trees + sky gradient.
  - Two-layer contact + directional sun shadows, and warm desk-lamp + cool screen-blue night pools in `nightMap`.

---

## Phase 5 — "The Workspace" Living Office (Voxel Carry Props, Voxel Cairn & Emergent Events)

- [x] **2× Voxel Carry Props & Raised Forearm Pose (`shared/arcade/workspace/models.ts`, `render.ts`)**
  - Added raised-forearm `carrying` pose in `buildPerson(look, sitting, carrying)`.
  - Added 2× `OFFICE_STYLE` carried models: `CARRY_MUG`, `CARRY_CAN`, `CARRY_PAPER`, `CARRY_STONE`, `CARRY_BROOM`.
  - Rendered carried props using facing-aware hand anchors `(dx, dy)`, stride bob, and front/back occlusion so walking away tucks items naturally behind the character.
- [x] **2× Voxel River-Stone Cairn (`shared/arcade/workspace/models.ts`, `sim.ts`, `render.ts`)**
  - Added `CAIRN_STONE_MODELS` (10 rounded mineral stones matching index dimensions & heights) rendered via `stack()`.
  - Added placement toss arcs from the worker's hands, sand dust puffs, dynamic leaning shadows, bouncing toppled `fallenStones` tidied by the robot/cleaner, and a one-per-wobble steady nudge (`PHEW!`) for non-max stacks.
- [x] **Emergent Living Office Events (`shared/arcade/workspace/sim.ts`, `render.ts`)**
  - Cat bats desk mugs onto the aisle (`"MEOW"` / `"HEY!"`) leaving spills; walking past overloaded stacks (`paper >= 7`) flutters sheets loose; coffee carries occasionally stumble (`"HOT!"`); floor messes (`Mess`) clean up via robot, janitor, or tap-to-tidy without affecting paper-toss stats.
  - Added printer jams with `"C'MON..."` side-bonk unjamming (`"FIXED!"`), 2-beat project check-in visits, seated chair spins & stretch breaks, rug tap calling the cat for a nap, idle robot curiosities (inspect cat, admire cairn, mist plant), and seeded rainy weather (`isRainyAt`) + passing cloud shadows.
