# Little Fire JS frame-build performance plan

Status: B1/B2 and village delivered. See the latest resident-path measurements and Metal fog results below.

## Why this helps Metal and WebGL alike

Both renderers execute the same shared frame assembly (`shared/arcade/`) on the
same JS engine family: NativeGame.js on the TV/phone (JavaScriptCore, **no JIT
on tvOS**) and the browser harness + WebGL path (JIT on desktop, interpreter-like
on low-end phones). The profiled spans (camp / props / actors / effects / blit)
are JS-build time, upstream of either GPU. Every allocation killed and every
megamorphic call removed in shared code pays off on all of them. The one
renderer-specific split: Metal's JS only composes instance matrices (no
per-tri work), while the software/WebGL rasterizer also transforms tris in JS —
so B2's pose-math savings help WebGL twice.

## Baseline (2026-12-12)

- Mac prototype, A19 path, night 8, quality high: **JS p95 ~10–11.7 ms, GPU p95 ~7 ms**, 60 fps holds.
- JS means: props 2.61 (rocks 1.63) · camp 2.51 · actors 1.98 (foes peak 2.36) · effects 1.06 · sim 0.26.
- GPU means (Mac): scene 1.91 · fog 1.07 · gi 0.79 · rt build 0.56 · rt top 0.41 · taa 0.41.
- Interpreter projection (tvOS has no JIT): JS ×2–3 → 20–30 ms before the GPU starts. History: jitless night-8 stress snapshot ~29.6 ms avg.

## Bottleneck inventory (all per-frame, all scale with entity/prop count)

| # | Site | Cost shape | Fix batch |
|---|---|---|---|
| 1 | `fadePose` clones every pose every frame (`pixel/pose-fade.ts:36`) | ~n+1 allocs / character | B1 |
| 2 | `humanoidPose`/`quadrupedPose`: `Array.from` closure + 10 literals + 10 `Object.assign` (`pixel/rig-animation.ts`) | ~20 allocs + 10 megamorphic calls / character | B2 |
| 3 | `drawRig` gpuOnly spreads (`pixel/rig.ts:386-390`) | ~4 allocs / part (~32 / foe) | B1 |
| 4 | `partTransforms` `tmp.slice()` (`pixel/rig.ts:309`) | 1 alloc / part | B1 |
| 5 | `Math.hypot` in `foeTint`, `walkWeight`, `zoneAt` (5× hypot) | ~7 sqrt / foe | B1 (trivial) |
| 6 | Rocks re-recorded every frame (`passes/props.ts:64+`) | 1.63 ms mean, static content | B3 |
| 7 | Camp cloth/torch per-frame rebuild (`passes/camp.ts`) | 2.51 ms mean | B3 (measure first) |
| 8 | Distant-entity full pose rate | scales with wave size | B4 (investigatory) |

Deliberately out of scope: sim tick (0.26 ms, never the problem), GPU passes
(ablation will rank; separate lever set: `--fog-full`, grids, shadow maps),
mesh batching / line batching (see `docs/arcade-performance.md` ledger).

## Batches (measured: record-mode night-8, `--jitless`, 240 frames → draw avg/p95)

Before (pre-B1 @3f4bd732): 11.38 / 13.08. After B1+B2: 11.14 / 12.03.
So ≈ −2% avg, −8% p95 — the p95 move is fewer allocation spikes, which is what judder is.

### B1 — allocation kills (done, committed)

- [x] `fadePose`: store `out` by reference when `fade.from == null`; clone only while blending.
- [x] `drawRig`: build the 12-float matrix directly, no per-row closures or spreads.
- [x] `partTransforms`: drop the redundant `tmp` array (one fresh array per part).
- [x] `foeTint`/`walkWeight`: manual `sqrt` instead of `Math.hypot`.

Verify: `arcade:stress` jitless before/after (interpreter-proportional), `arcade:bench-tv` re-run, `arcade:fingerprint` bit-identical.

### B2 — pose builders without `Object.assign` (done, committed)

- [x] `humanoidPose`, `quadrupedPose`: plain loop + direct field stores, identical values.
- [x] Re-run B1 verification + `little-fire-sheets` lineup diff (`SHEET_T=75` animated FOE contact sheet verified visually; all 4 fingerprints bit-identical).

### B3 — static contentCaching (village done; rocks done, Mac number pending display)

- [x] Camp sub-spans + span table 27→32 (both layers) — found village = 2.8 of 3.6 ms camp.
- [x] Village bake (per world/stage/cutaway/noteRead spec cache, group culling, live beams) — fingerprint identical.
- [x] Village static mesh (flat lit=0, uploaded once, one instance/frame; glowing boxes replay; beams live) — Mac bench: village 2.8 → 0.8 ms; boxTris verified tri-for-tri vs drawBox; fingerprint identical.
- [x] Rocks: bake per 80u cell (static mesh per mesh/emit combo, live flowers/runestones/fountains/flames, corridor fallback, shadow pre-submit preserved). Fingerprint pixels identical (screens reordered by batching, as designed).
- [x] Rocks A/B on the Metal prototype (60s night8, baked ae9b9607 vs per-rock 60e91072): dense-phase rocks means **1.682 vs 1.676 ms — nil**. Diagnosis: (a) groups-per-cell ≈ rocks-per-cell (one (mesh,emit) combo each, so no fewer instance records), (b) the cell-level fade test (r≈65) over-triggers stipple vs per-rock precision, so dense views take the fallback anyway. B3d idea (open): 2 buckets/cell (plain + emissive — only crystal differs), tight per-bucket bounds for fade/cull, rock refs per bucket for fallback; keep the global afterlife-flames loop (it already covers baked crags — no visual bug there). Software path unaffected either way.
- [x] Cave enter/exit transition bench (verified via `arcade:transition:jitless` and targeted entry/exit profiler; see Cave entry follow-up below).

### B4 — distant-entity rate (tried, dropped — foes chase the hero)

Far (`>240u`), non-fighting foes reusing last tick's pose: micro A/B showed
nil gain (foes converge on the hero, so the skip rarely fires) and the
fingerprint scenes were pixel-identical either way. Reverted; code never
committed. Revive only if a wave-heavy profile shows far-foe pose time.

### Fences — unified on the decor model (done, visual fix, not a perf batch)

- Roadside `drawFences` built rails as 4 axis-aligned boxes per 22u run →
  dotted gaps on some headings. Now one yawed decor-model instance per run
  (`propMesh("fence")`, scale `runLen/17`, charred tint kept, afterlife
  flames/top posts unchanged). One drawMesh replaces ~20 boxes: cheaper too.
- Village ring/garden fences (standing stage, plus burning at 0.7 char)
  now bake the same model per run into the village static mesh — Metal stays
  at one instance; the software fallback draws one yawed mesh per run (~7k
  tris vs ~8.4k box tris before, roughly neutral). Remnants keep bare post
  boxes; runs never scale below 3/4 (short gate fragments overhang slightly
  instead of shrinking to toys). Burning verified headless (frames differ
  from standing as designed).
- Fingerprint gate for everything below: sim `hash b6eb3c32`, `world
  9bc32f0d` unchanged; new baselines `pixels 4f9b2582`, `screens ab9b7aff`
  (record counts per scene unchanged). Geometry changes are intentional
  here — perf batches must still move neither.
- Run lengths now match the model span (~17u: `FENCE_SPAN 8→17`, roadside
  extent 22→17), so roadside, village and biome fences all render at ~1.0
  scale. New baselines: `world 2dfbaf0d`, `pixels 331faf03`, `screens
  35bfc9d6` (`hash` still `b6eb3c32`).

## Measurement protocol (every batch)

1. `npm run arcade:stress -- little-fire 233 339` (jitless default) — before/after, same machine, 3 runs.
2. `npm run arcade:bench-tv -- --tiers a19 --scenario night8` — Mac prototype p95 + GPU passes.
3. `npm run arcade:fingerprint` — bit-identical software frames (geometry changes forbidden; these batches shouldn't move pixels).
4. Spot: `?prof=1` harness overlay + `prof()` on a night-8 scene.
5. Ship check: 5-minute A19 device playthrough, night wave + camp + cave enter/exit.

## Order

B1 → measure → B2 → measure → ablation-informed B3 → measure → B4 spike (time-boxed, droppable). Stop when night-8 jitless is comfortably under frame budget with headroom for waves +25%.

## Resident path and flame investigation (2026-12-12)

Use `npm run arcade:stress -- little-fire 233 339 240 --resident` for shared
JS with no-op mesh and river consumers. It excludes native packing, leaves
blob shadows enabled and includes cold setup. Plain stress rasterizes in JS.
`--record` streams triangles like fingerprint (river alone ~4.6 ms).
None of these times is a device frame time. The land-material span measures
rebuilds, not steady material setup. It averaged 0.09 ms here and steady
Mac terrain was often 0.06 ms, so defer further material caching.

Three resident jitless runs before/after numeric prop variant slots, median
draw avg/p95 5.98/4.83 → 5.90/4.77 ms, decor 0.33 → 0.30 ms. Small local
saving only. Mac A19 night8 60s each, 20 steady reports per run, in order
(baseline, props, props + fog clearing mask), JS p95 6.72/7.29/7.51 ms,
GPU p95 6.28/6.38/6.29 ms, mean fog 1.10/1.10/1.03 ms. No demonstrated
whole-frame speedup. Both changes matched all four fence fingerprints.
These fingerprints do not render Metal shaders.

A temporary stress probe counted captureGpuTriangle callbacks around
drawVoxelFlames with resident callbacks and shadowActive=true. In 240
night8 frames, main flame pass / all dynamic triangles averaged 130/824
at 233×339 and 242/1270 at 640×360. This excludes other flame sites from
the numerator. NativeRayScene rebuilds the nonempty dynamic structure and
top level every traced frame regardless of flame motion. Static mesh and
terrain structures are cached. Removing flames would still leave dynamic
geometry and would affect GI rays aimed at emitters. Measure RT-only
ablation before changing representation. Physical A19 night/camp/cave
playthrough and Metal visual inspection remain open.

## Mac high-resolution follow-up (2026-12-12)

Ran `JSC_useJIT=false npm run arcade:bench-tv -- --tiers a19 --scenario night8`
with display awake, and also with `--extra="--crisp 3"` to force native 1920×1080
instead of 960×540 upscaled to 1080p. The environment variable requests
interpreter mode. The app does not report the effective JSC tier.
Numbers below use the log's full night phase, not the wrapper's median
of one-second p95 values. The Mac panel runs at 120 Hz. CPU and GPU
overlap, so use presentation gaps for the 60 fps target.

| A19 high / night | fps | CPU p95 ms | GPU p95 ms | scene mean ms |
|---|---:|---:|---:|---:|
| TAAU before | 105.8 | 9.04 | 6.39 | 1.85 |
| TAAU box rejection | 109.8 | 8.53 | 6.35 | 1.90 |
| TAAU box + light rejection | 112.0 | 8.21 | 6.31 | 1.84 |
| Native 1080p before | 84.9 | 9.30 | 7.70 | 3.37 |
| Native 1080p box + light rejection | 109.9 | 8.53 | 7.01 | 3.00 |

All five night phases reported p95 presentation gaps of 16.67 ms,
zero counted hitches, occasional longer intervals. Treat single runs as
directional, especially FPS. GPU time depends on clock speed and load.

Box back faces still cast. A 10,000-box randomized comparison matched the
old native triangles and caster positions exactly. The resident 640×360
stress probe with shadowActive and a counting captureGpuTriangle callback
(240 frames, three runs) moved median effects 0.68 → 0.58 ms, draw p95
4.84 → 4.72 ms. Flame and total dynamic counts stayed unchanged.
The light test skips the entire SIMD group only when every lane has zero
reach so checkerboard shadow shuffles stay intact. Both batches matched
the four fence fingerprints. The shader itself is outside that oracle.

### Cave entrance

At native 1080p the first cave frame took 138.88 ms in JS (121.77 sim).
Use packed neighbor keys for chamber interiors, shore, overpass BFS, growth
and clutter. Across 32 seeds (i × 12347, i = 1…32), Node --jitless buildCave
mean 60.79 → 39.56 ms. SHA-256 over the concatenated JSON (Map/Set expanded
in iteration order) matched before and after:
`9fab8e23a57f55307f48dca054540193a3079c69f21adc47f4f1e70108e40c76`.
Three runs each of resident cave stress at 233×339, 240 frames, median
draw avg/p95 1.72/4.28 → 1.70/4.34 ms. That loop starts after generation.

Repeat with `--scenario cave --extra="--crisp 3"` gave 91.94 ms JS
(75.44 sim) at entry, presentation gap 141.67 → 100.00 ms. The 45s repeat
covered the walk and early cave (27 cave reports, median 115.9 fps), not
the full route or exit. Cold start (~460 ms first JS call) and entry are
still synchronous. If transitions must also sustain 60 fps, investigate
preparing the deterministic layout off the render path. No device testing.
Final standard night rerun after cave changes: 110.1 fps, CPU p95 8.58,
GPU p95 6.39 ms, p95 presentation gap 16.67 ms, max 50 ms. All four
fingerprints matched again.

### Relief flood fill (8bad04cc)

The flat floor is already reachable by definition. Start the flood at the
non-flat tiles reachable from it, using the existing floor's numeric keys.
Keep the room's coordinate strings at the output boundary. On the same 32
seeds, mean jitless generation 40.67 → 36.59 ms and identical serialized hash.
All 37 cave tests passed. Resident cave draw avg/p95 1.84/4.44 → 1.83/4.80
ms (three-run medians). This measures play after generation, and showed no
steady-state win. A19 Mac night8 at standard resolution 109.5 fps, CPU/GPU
p95 8.62/6.28 ms. All four fingerprints unchanged.

A native 1080p cave run with zero samples was discarded. The 60s repeat
captured 27 cave reports, median 114 fps. Entry JS 91.94 → 84.42 ms,
simulation 75.44 → 69.07 ms, max entry gap 100 → 83.33 ms versus the
previous run. This is still a synchronous stall and the gap is quantized
to display refreshes. No change to the cold-start path.

Metal experiment discarded. Skipping zero-weight GI bounces and checking
flame proximity only for emissive hits moved native 1080p night GI from
0.83 to 0.81 ms, GPU p95 6.90 to 6.88 ms and fps 111.0 to 109.7.
Too small to distinguish from noise. Renderer restored.

### Preparing the cave on approach

The clock advances one batch per daytime simulation tick within 480 units
of the selected entrance. Walking past 640 releases it. The layout belongs
to one CaveMode, is keyed by seed and quadrant, and is consumed once.
Arriving early drains the same generator. Direct entry and saved games
without a matching job use the synchronous wrapper. No worker, serialization,
save change or parallel execution. This spreads work across the approach.
It does not remove it. A single frame can run more than one simulation tick.

Mac high, native 1080p, same cave route as above, JSC_useJIT=false requested.
These are the first cave report's slowest JS frame and largest presentation
gap, not measurements of the same pipeline stage.

| Change | JS ms | Sim ms | Max gap ms |
|---|---:|---:|---:|
| Before | 84.42 | 69.07 | 83.33 |
| Incremental layout | 31.63 | 14.20 | 58.33 |
| Direct single-bucket scenery iteration | 25.09 | 8.48 | 66.67 |
| Split graph retries and crypt work, simplify shaft ring checks | 27.46 | 8.86 | 50.00 |

The last change targets the walk. On 32 jitless seeds the slowest generator
step fell from 5.94 to 2.70 ms, p95 from 1.12 to 1.06 ms. 107–168 steps per
layout. The serialized layout digest still matched. Worst reported JS frame
on the walk after startup 20.28 → 15.92 ms, though one presentation gap was
33.33 ms. The first cold JS call still took ~458 ms. In 27 cave reports the
median FPS was 113.1. Early cavern only, no full clear or exit timing.

Three runs per side of resident jitless cave stress, 233×339 × 240 frames,
medians of draw avg/p95 in ms. This loop starts after entering.
- Preparation 1.70/4.26 → 1.73/4.33.
- Scenery 1.77/4.55 → 1.74/4.26.
- Batch sizing 1.73/4.29 → 1.74/4.52.
No consistent steady-state gain. Entry still exceeds 16.7 ms. Terrain
baking and actors were 6.42 and 5.10 ms of that frame respectively.

Final standard night8 phase 108.9 fps, CPU/GPU p95 8.63/6.45 ms and
presentation p95 16.67 ms. All four fingerprints matched after each batch.
Shared typecheck and 87 cave/progression tests passed. Mac only.

## Cave entrance mesh preparation (2026-12-12)

After layout generation finishes on approach, bake one entry chunk per
simulation tick, nearest first. The render cache reuses prepared meshes
for the same layout and terrain stamp. Quick entry still bakes missing
chunks on demand. The native 1080p cave A/B measured the following in
the first cave report.

| Run | Slowest JS (ms) | Terrain (ms) | Presentation gap p99 / max (ms) |
|---|---:|---:|---:|
| Baseline | 28.21 | 8.36 | 25.00 / 58.33 |
| Prepared meshes | 24.47 | 1.47 | 16.67 / 66.67 |

Preparation moved 6.89 ms of terrain work off the measured entry frame.
The maximum gap did not improve in this pair. Entry sim was still
10.63 ms and actors were 9.02 ms on the slow frame after the change.
The standard night8 check yielded 110.3 fps, CPU p95 / p99 8.47 / 9.70 ms,
GPU p95 6.37 ms, and a 16.67 ms p95 presentation gap. Typechecks,
72 cave and progression tests, and all four fingerprints passed.

## Rock cell candidate window (2026-12-12)

Reuse the coarse scenery window to keep the ordered rock-cell candidates
near the camera. Expand the query by the largest cell radius and keep the
existing per-cell cull and fade tests. Cells containing only live props
are handled by the existing live-prop loop.

Three jitless resident night8 stress runs per side at 233×339 had median
rock span 0.17 → 0.13 ms, mean draw 5.71 → 5.67 ms and draw p95
4.52 → 4.55 ms. Standard Mac A19 night8, full night phase:

| Run | FPS | CPU p95 / p99 (ms) | GPU p95 (ms) | Presentation gap p95 / max (ms) |
|---|---:|---:|---:|---:|
| Baseline | 110.3 | 8.47 / 9.70 | 6.37 | 16.67 / 41.67 |
| Rock window | 111.5 | 8.16 / 9.38 | 6.32 | 16.67 / 50.00 |

The local rock span improved. The whole-frame gain is directional and
the presentation tail still misses the 120 Hz budget.

## Cave entry, B3d rocks two-bucket batching, and steady-state hot paths (2026-12-12)

### Cave entry sim + actors (`cave-nav.ts`, `systems/cave.ts`, `character-rigs.ts`, `render.ts`)

- **Navigation & region floor prep**: Exported `prepareFlowGrid` and added `getRegionFloorBuckets` (preserving exact `floor` iteration order per region) so both pre-build as one bounded approach step during `prepareCave()` instead of on the first cave frame. Switched `heroReach` from string keys (`${key}:${cell.z}`) and per-step array allocations to numeric keys (`key` / `key + DECK_NODE`) with hoisted direction offsets, and switched `placeGearCache` / `caveSpawnPicker` to squared distances.
- **Cavern foe rig pre-warming**: Added `CharacterRigs.warmNextCaveFoeRig()`, called at most once per daytime surface frame while within 480u of a discovered cave entrance (`render.ts`). Eliminates the lazy first-frame cave rig build spike (`rigs.foeRig` 3.55 → 0.00 ms in Node `--jitless`).
- **Node `--jitless` cave entry frame (640×360 resident, after approach prep)**: total **15.33 → 9.02 ms (−41%)** — `enterCave` 4.83 → 3.44 ms (`placeGearCache` 0.41 → 0.07 ms, `caveSpawnPicker` 3.39 → 2.30 ms), `step` 3.76 → 2.53 ms (`foeFlow.build` 2.88 → 1.61 ms), `draw` 6.73 → 3.05 ms (`actors` 0.53 ms).

### B3d — Rocks two-bucket batching (`passes/props.ts`)

- Fixed the group-matching check in `getRockBake` (`h.mesh === sm.mesh` compared the baked mesh to the source mesh, so every rock had created its own group). Grouped by `(emit, spec, shin)` into at most 2 buckets per cell (plain + emissive crystal), with tight per-bucket `(cx, cy, cz, z1, r)` bounds and per-bucket rock fallback (`g.rocks`), keeping `cell.rocks` order intact on the software path.

### Steady-state night-8 hot paths (`pixel/rig.ts`, `world/terrain.ts`, `render.ts`, `character-rigs.ts`, `passes/fx.ts`)

- `pixel/rig.ts`: positional args in `drawMovingRig` (no `...args` spread), identity and pitch-only fast paths in `rot`, reused `LOCAL_ROT` + unrolled 3×3 multiply in `partTransforms`, reused `RIG_XF` `Float32Array(12)` for `drawResidentMesh`.
- `world/terrain.ts`: squared distances in `zoneAt` (eliminates 5× `Math.hypot` per query).
- `render.ts` & `character-rigs.ts`: cached `groundHeightFn` in `sunExposure` (eliminates per-call `.bind(this.sim)`), split `foeRig` caches by `(cave, giant)` (no per-foe template-string keys).
- `passes/fx.ts`: carried previous ring vertex in `drawGroundRing` (halving trig + `ringHeight` calls per ring).
- **Resident jitless night-8 stress (233×339, 240 frames, 3-run median)**: draw avg **5.68 → 5.47 ms (−3.7%)**, p50 **3.85 → 3.67 ms (−4.7%)**, p95 **4.50 → 4.37 ms (−2.9%)** (`actors` 1.70 → 1.64 ms, `fx` 1.17 → 1.10 ms, `props` 0.81 → 0.79 ms).

### Mac Metal verification & RT ablation (`JSC_useJIT=false`, awake display, 2026-12-12)

- **Standard Mac A19 `night8` (45s/run, 31 night reports / 20 steady warmup-filtered samples)**:
  - `a19/baseline`: **116.0 fps** (steady median; night phase avg 111.5 / med 114.7), **JS p95 6.68 ms** (night-phase med 7.03 ms vs 8.16 ms before), **GPU p95 6.33 ms**, **present gap p95 8.33 ms** (max 50.00 ms).
  - Span means (night phase): **rocks 0.46 ms** (down from 1.68 ms before B3d 2-bucket batching — **−73%**), **actors 1.41 ms** (down from 1.98 ms baseline), **effects 0.78 ms** (down from 1.06 ms baseline).
- **RT-only ablation (`night8`, 20 steady samples)**:
  - `a19/baseline`: GPU p95 **6.33 ms** (`scene 1.93 · fog 1.03 · gi 0.75 · rt build 0.58 · rt top 0.45 · rt extract 0.13`).
  - `a19/no-rt-gi`: GPU p95 **6.44 ms** (+0.11 ms; `gi 0.00` replaced by `ssgi 0.41`, `rt build 0.67 · rt top 0.49` still active for RT shadows).
  - `a19/no-rt-shadows`: GPU p95 **6.20 ms** (−0.13 ms; `scene 1.41 · fog 0.63`, `rt build 0.83 · rt top 0.61` still active for RT GI).
  - Conclusion: `rt build + rt top` (~1.03 ms combined across all dynamic geometry) stays active unless both RT GI and RT shadows are disabled, and flames are only ~16–19% of dynamic triangles — changing flame representation for RT build savings is low-leverage.
- **Native 1080p `cave` (`--extra="--crisp 3"`, 60s)**:
  - First cave report slowest JS frame: **24.47 → 13.26 ms (−46%, now under the 16.67 ms 60 fps budget)** — `sim` **10.63 → 7.26 ms**, `actors` **9.02 → 1.05 ms (−88%)**, `terrain` **1.60 ms**, presentation gap p95/p99/max **16.67 / 25.00 / 58.33 ms** (vs 16.67 / 66.67 ms max before). Steady cave median: **112.0 fps**, JS p95 **3.74 ms**, GPU p95 **6.29 ms**.
- **Remaining**: physical A19 device playthrough (night wave + camp + cave enter/exit) and Metal visual inspection.

### Physical Apple TV 4K (4th gen, `AppleTV18,1` / A19, jitless tvOS, 2026-12-12)

Deployed Release `ALittleFireTV.app` (`072c6c52`, 1080p TAAU `1.5× → 3×`, quality `high`, ray tracing on, 60 Hz panel, thermal state `0` throughout) and captured 60s `--perf-log --gpu-timers` runs via `devicectl`:

- **`night8` (104 night-phase reports)**:
  - **59.9 fps** median (min 57.9), **JS p95 9.34 ms** median (max 14.78 ms, slowest JS 19.94 ms), **GPU p95 15.18 ms** median (max 15.71 ms).
  - **10 missed refreshes total** across the entire night phase (max gap 33.36 ms = 1 dropped refresh).
  - Span means: **rocks 0.47 ms**, **actors 1.18 ms**, **effects 0.92 ms**.
- **`cave` (walk + 98 cave reports)**:
  - Steady cavern: **59.5 fps** median, **JS p95 9.39 ms** median (max 15.89 ms), **GPU p95 14.09 ms** median (max 16.24 ms), 46 missed refreshes total (max gap 50.05 ms).
  - First cave entry frame: **32.45 ms** JS (`sim 21.37 · terrain 2.32 · props 1.20 · actors 1.45 · unmeasured 5.17`), 5 refreshes missed (50.05 ms max gap). Approach prep kept `terrain` (2.32 ms) and `actors` (1.45 ms) tiny on real jitless hardware; `sim` (21.37 ms) is the main remaining entry spike.
