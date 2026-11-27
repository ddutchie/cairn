# Arcade performance log

What has been tried against the little-fire night-8 worst case, with numbers,
so a future perf pass can retest instead of rediscovering. Method first, then
the ledger.

## Method (reproducible)

- **Stress:** `npm run arcade:stress -- little-fire 233 339 [frames]` (jitless ≈
  Hermes). Scenario: day 8, mid-wave, maxed upgrades, 4 torches, lit fire, hero
  fighting. Compares avg / p50 / p95 / max draw ms, sim ms, engine census
  (tri, lit, …), renderer spans, painter calls by op. Machine load swings
  single-run p50 by ±1ms — trust systematic span movement and repeats, not one
  run. The profiler itself costs ~1ms when attached; A/B with it on both sides.
- **Overlay:** harness toolbar Profiler checkbox (or `?g=<game>&prof=1`):
  tri/lit census + top spans in the status line, `window.prof()` for the sample.
- **Fidelity:** deterministic harness scenes — `startGame('magic')`, pin
  `s.t = 0; s.animT = 0`, exact step counts, `s.frozen = true`, screenshot
  day/dusk/night. Same build re-shot must be bit-identical (0 px) or the scene
  isn't deterministic — fix the setup, not the code. Different builds compare
  by pixel diff; full-frame views must match, worst-spot crops at 4× decide.
- **30 fps feel check:** harness `?fps=30` (sim stays 60 Hz, draw halves).

## Shipped

| Change | Effect (night-8, jitless) | Fidelity |
|---|---|---|
| Profiler + stress + overlay + `&fps=30` harness flag | dev tooling, ~1ms when attached | — |
| Mid-tier light culling (300u→4 pts, 420u→0) — `raster3d.ts` | −0.9ms avg, −0.7 p50 | 0.03–0.11% px, deep-fog shading only |
| Sub-pixel shadow skip (<3px fans) — `raster3d.ts` | ~0, principled | 0 by construction |
| Rig closure hoist, sun-gated spec | ~0, hygiene, bit-identical | 0 px all scenes |
| GPU post (Skia blur/vignette/grain) + CPU fallback | −2.5ms expected on device, unverified in harness | NEEDS DUO EYEBALL against CPU |
| 30 fps mode toggle (phone toolbar → Performance) | ~40% less CPU in heavy scenes | sim untouched; pacing unchanged |

## Rejected (measured, do not retry without new data)

- **drawBox per-face lighting** — 0ms. Backface cull already skips lighting for
  hidden faces; upfront face evals add work. Reverted.
- **Tree sway skip (upper bound: sway fully off)** — ~0ms. Dropped.
- **Fine patch 120→96** — −0.3ms but moved river foam pixels at the bridge.
  Geometry changes are off the table. Reverted.
- **Rig limb LOD** — −0.15ms with pop risk at the threshold. Actors are
  pose-math-bound anyway (see below), not tri-bound at this scale. Reverted.
- **Bloom grid 4→6** — unmeasurable under machine noise + softening risk.
  Reverted.
- **Spawn pacing (cap concurrent foes)** — would work (−2ms actors + p95) but
  makes the game too easy. Rejected by design, not by measurement.
- **Top-K light sampling** — modeled ≈ wash (weight pass costs what it saves
  at 8 lights; wins only with dozens). Not implemented.
- **Per-part rig lighting** — would flatten faceting (the art style). No.
- **Mesh batching / chunking** — ~0.2ms (per-mesh setup only; cost is
  per-tri/per-pixel). GPU-draw-call thinking doesn't apply to a CPU rasterizer.
- **Animation decimation (30 Hz poses offscreen)** — pose math measured
  **0.05ms/frame for 12 foes**. The expensive part (per-tri transform +
  lighting + fill) must run every frame while the camera tracks. Not viable.

## Open / future

- **Line batching for device.** 89 line + 88 rect + 42 glyph Skia calls/frame
  (particle tails, HP bars, glints). Bench shows ~0ms (noop backend); the win
  is all on-device Skia time. Needs a polyline/batch backend API + 3 platform
  impls. Medium project.
- **Tile-binned light lists.** ~0.3–0.5ms modeled, medium complexity. Only if
  scraping after everything else.
- **Alternating-frame far lighting.** ~0.3ms, temporal shimmer needs eyeball.
  Cheapest remaining lighting micro-opt.
- **Full GPU forward renderer** (static VBOs + N·L in shader): the 10× win,
  weeks of work, kills pixel-parity testing. Endgame only — revisit with a
  fifth 3D game or a 120 Hz target.
- **30 fps default?** Currently opt-in stopgap. If night-8 still drops frames
  with GPU post on, consider auto-engage (p95-triggered) — needs feel sign-off.

## Current worst-case snapshot (reference)

Night-8 stress, jitless: ~29.6ms avg / ~26.2 p50. Spans: actors ~10, terrain
~10, props ~4.4, post ~2.5 (CPU; GPU path expected ~0.1), fx ~1.6.
Engine: ~7.1k tris, ~5.1k mesh tris submitted, ~3.8k litAt, 930 grid tris.
Sim: 0.3ms (never the problem).
