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

## Batches

### B1 — allocation kills (no behavior change possible)

- [ ] `fadePose`: store `out` by reference when `fade.from == null`; clone only while blending. Poses are rebuilt fresh each frame, nothing mutates them post-call.
- [ ] `drawRig`: build the 12-float matrix directly, no `...spread`s.
- [ ] `partTransforms`: shared scratch for `rot` output (`tmp.slice()` → module `TMP9`; all 9 entries overwritten).
- [ ] `foeTint`/`walkWeight`: manual `sqrt` instead of `Math.hypot`.

Verify: `arcade:stress` jitless before/after (interpreter-proportional), `arcade:bench-tv` re-run, `arcade:fingerprint` bit-identical.

### B2 — pose builders without `Object.assign`

- [ ] `humanoidPose`, `quadrupedPose` (and check `boarderPose`): plain loop + direct field stores, identical values.
- [ ] Re-run B1 verification + `little-fire-sheets` lineup diff (before/after PNGs must match) + foes/model-viewer eyeball.

### B3 — static content caching (pending ablation numbers)

- [ ] Rocks: cache the recorded instance list, rebuild on world change only. Flowers/runestone keep the dynamic path.
- [ ] Camp: quantify tent cloth vs torches vs NPCs from ablation deltas first; cache what's static (torch/pit pieces already exist as `AsmPiece` — check reuse).
- [ ] Same verification as B1, plus cave-enter/exit transition bench (static caches must invalidate).

### B4 — distant-entity rate (investigatory, needs feel sign-off)

- [ ] Prototype: half-rate pose updates past a distance cut, TAA-friendly (no popping: blend, don't snap). The old ledger rejected 30 Hz poses for the *software* path (per-tri transform must run per frame); the gpuOnly path only needs matrices, so re-test on Metal.
- [ ] Gate: A/B eyeball on device + wave-fight feel. Drop if any shimmer.

## Measurement protocol (every batch)

1. `npm run arcade:stress -- little-fire 233 339` (jitless default) — before/after, same machine, 3 runs.
2. `npm run arcade:bench-tv -- --tiers a19 --scenario night8` — Mac prototype p95 + GPU passes.
3. `npm run arcade:fingerprint` — bit-identical software frames (geometry changes forbidden; these batches shouldn't move pixels).
4. Spot: `?prof=1` harness overlay + `prof()` on a night-8 scene.
5. Ship check: 5-minute A19 device playthrough, night wave + camp + cave enter/exit.

## Order

B1 → measure → B2 → measure → ablation-informed B3 → measure → B4 spike (time-boxed, droppable). Stop when night-8 jitless is comfortably under frame budget with headroom for waves +25%.
