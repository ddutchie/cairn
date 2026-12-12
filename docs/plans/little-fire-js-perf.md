# Little Fire JS frame-build performance plan

Status: investigation done 2026-12-12, ablation bench running. Next: implement B1, measure, then B2.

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
- [ ] Re-run B1 verification + `little-fire-sheets` lineup diff (before/after PNGs must match) + foes/model-viewer eyeball.

### B3 — static contentCaching (village done; rocks done, Mac number pending display)

- [x] Camp sub-spans + span table 27→32 (both layers) — found village = 2.8 of 3.6 ms camp.
- [x] Village bake (per world/stage/cutaway/noteRead spec cache, group culling, live beams) — fingerprint identical.
- [x] Village static mesh (flat lit=0, uploaded once, one instance/frame; glowing boxes replay; beams live) — Mac bench: village 2.8 → 0.8 ms; boxTris verified tri-for-tri vs drawBox; fingerprint identical.
- [x] Rocks: bake per 80u cell (static mesh per mesh/emit combo, live flowers/runestones/fountains/flames, corridor fallback, shadow pre-submit preserved). Fingerprint pixels identical (screens reordered by batching, as designed).
- [ ] Mac bench number for rocks + village mesh visual check (blocked: needs display awake — headless runs stall the display link).
- [ ] Cave enter/exit transition bench (static caches must invalidate on worldVersion — covered by key, verify once).

### B4 — distant-entity rate (tried, dropped — foes chase the hero)

Far (`>240u`), non-fighting foes reusing last tick's pose: micro A/B showed
nil gain (foes converge on the hero, so the skip rarely fires) and the
fingerprint scenes were pixel-identical either way. Reverted; code never
committed. Revive only if a wave-heavy profile shows far-foe pose time.

## Measurement protocol (every batch)

1. `npm run arcade:stress -- little-fire 233 339` (jitless default) — before/after, same machine, 3 runs.
2. `npm run arcade:bench-tv -- --tiers a19 --scenario night8` — Mac prototype p95 + GPU passes.
3. `npm run arcade:fingerprint` — bit-identical software frames (geometry changes forbidden; these batches shouldn't move pixels).
4. Spot: `?prof=1` harness overlay + `prof()` on a night-8 scene.
5. Ship check: 5-minute A19 device playthrough, night wave + camp + cave enter/exit.

## Order

B1 → measure → B2 → measure → ablation-informed B3 → measure → B4 spike (time-boxed, droppable). Stop when night-8 jitless is comfortably under frame budget with headroom for waves +25%.
