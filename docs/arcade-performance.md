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

## A Little Fire on Metal (Apple TV)

**Heat sets the budget.** Cool, an A19 Apple TV spends about 13 ms of GPU time on
a night frame. Once hot its clock falls below half and the same frame takes about
27 ms, and the script slows too. Only compare runs whose first second logs the
same `thermal` number. After an afternoon of benches 8 minutes' rest was not
enough. Close the game while it rests: it keeps running after `devicectl` stops
watching it. If a run starts warm, compare each pass with `taa`, whose work is
fixed.

**Reading the pass times.** When frames overlap, the first pass of a frame (`depth`)
also counts the wait for the frame before it. 10 ms there means the GPU is
late, not that depth is slow.

**Timing one part of a shader.** `gpucapture` saves a frame from a run started
with `MTL_CAPTURE_ENABLED=1`, and `gpudebug` replays it at a fixed clock
(`profile run --gpu-state high --exec serial`, then `/performance/encoders`,
which fills in a few seconds later). Capture the same frozen frame with a part
removed and compare the scene pass. Repeats agree within about 5%. Per-shader
costs came back empty on macOS 27.2.

Storm, night 8, M5 Pro, scene pass fragment time (0.74 ms):

| Part | Share |
|---|---|
| Point lights | 22%, growing with the number of lights |
| Puddles | 19%, nearly all of it the reflection ray |
| Bounced light lookup | 11% |
| Wet sheen, damp patches, drop rings | within the noise |

| Change | Result |
|---|---|
| Light grid (`nativeLightMask`): a pixel or ray skips lights that cannot reach it | scene −9%, bounced light −10%, same picture; about the same on the TV, measured against `taa` |
| Light loop with fewer square roots and powers | −1%, dropped |
| Shorter puddle rays, or none on faint puddles | no gain, dropped |
| One puddle ray per 2 × 2 pixels, shared | no gain, dropped: sharing costs what the rays save |

**Render sizes** (Apple TV with ray tracing, 1920 × 1080 out). `ResolutionLadder`
steps down when the median of 24 GPU frames misses the frame time, and tries one
step up after 20 s without (longer each time that fails). Low quality starts at 50%.
Everything traced or marched shrinks with the scene.

| Pass | 67% | 58% | 50% | 42% |
|---|---|---|---|---|
| Scene, depth, motion | 1280 × 720 | 1114 × 626 | 960 × 540 | 806 × 454 |
| Water and puddle reflections | 640 × 360 | 557 × 313 | 480 × 270 | 403 × 227 |
| Bounced light, traced shadows | 480 × 270 | 418 × 235 | 360 × 202 | 302 × 170 |
| Fog | 384 × 216 | 334 × 188 | 288 × 162 | 242 × 136 |
| Bloom (wide bloom is half this) | 640 × 360 | 557 × 313 | 480 × 270 | 403 × 227 |
| Depth of field (close-ups; off at low quality) | 960 × 540 | 960 × 540 | 960 × 540 | 960 × 540 |
| Upscaling, grade, HUD | 1920 × 1080 | 1920 × 1080 | 1920 × 1080 | 1920 × 1080 |
| GPU time at a fixed clock (M5 Pro, rainy siege) | 3.08 ms | 2.91 ms | 2.75 ms | 2.47 ms |

`--res-step N` holds a step and `--no-dynamic-res` turns the ladder off.

On a hot TV an earlier ladder (fog and light full size until the last step) cut
frames missed by the GPU from 136 to 18 over 48 s of the night, but the rate stayed
at 38 fps: the script, slowed to 17.6 ms by the same heat, missed them instead.

**Reflections in their own pass** (`nativeReflectFragment`). Water and puddles used
to trace their mirror rays in the scene shader. Drawing the land and water again
for the rays alone is cheaper even at full size, as the shader for every dry pixel
of ground no longer carries the ray tracing code. Scene plus reflections, M5 Pro:

| | Rainy siege | River by day |
|---|---|---|
| In the scene shader | 0.79–0.85 ms | 0.69 ms |
| Own pass, full size | 0.72 ms | 0.55 ms |
| Own pass, half a side (kept) | 0.63–0.66 ms | 0.52 ms |
| Own pass, a quarter a side | 0.61–0.64 ms | 0.48 ms |

The reflection pass itself is 0.19 ms at full size and 0.11 at half in the siege.
At half the picture matches; at a quarter shapes mirrored in the river turn to
blobs. Polished props still trace theirs in the scene. Fresh `gpudebug` sessions
agree within about 8%; profiling again in the same session returns the same numbers.

**One scene shader build per surface** (`nativeKind`, `nativePlain`). Land, grass,
river, world triangles and meshes shared one shader, and each carried the code for
the rest, the debug views and screen-space reflections. Function constants now
tell the compiler which surface it is building for. Same picture. `full` and `cut`
builds, for the debug views, compile when a view first needs them.

| Fixed clock, M5 Pro | Shared shader | One per surface |
|---|---|---|
| Rainy siege, scene pass | 0.53–0.54 ms | 0.35–0.36 ms |
| River by day, scene pass | 0.48 ms | 0.33 ms |
| Svartalfheim, scene pass | 0.18 ms | 0.12 ms |
| Rainy siege at high quality, scene pass | 0.53 ms | 0.42 ms |
| River without ray tracing, whole frame | 1.21–1.28 ms | 1.02–1.09 ms |

A vertex shader value the compiler cannot see is constant (a finish of 0, a flag)
costs as much as one that varies: say it again in the fragment shader.

What else might leave the scene pass, as the most it could save (the effect removed,
with the trimmed shaders): river foam 25% by the river; thin contact shadows 8% in
the siege and 20% by the river. Polished props' reflections: nothing measurable.

On an A19 Apple TV, rainy siege (60 s): scene 5.16 ms before the reflection pass and
the trimmed shaders, 2.51 + 0.60 for reflections after, about 40% less against `taa`
too. It held 59.9 fps at high quality and thermal 0, but that run was also in open
air with no music playing, and the earlier one had stepped down to low quality.
Bounced light (2.82) and fog (2.96) now cost the most.

**Fog and bounced light trimmed the same way.** The fog blend carried a whole second
march for thin edges its half-size taps missed; it now takes the tap nearest in depth.
The march has a lean build (`nativePlainFog`: no lighthouse beam or extra light
shafts). Bounced light's rays that miss see a smooth sky with the sun's glow, not each
cloud. The picture matches, but rainy nights come out about 2% darker.

| Fixed clock, M5 Pro | Siege | River by day | Svartalfheim |
|---|---|---|---|
| Fog march | 0.26 → 0.25 ms | 0.09 → 0.08 ms | 0.17 → 0.15 ms |
| Fog blend | 0.25 → 0.04 ms | 0.14 → 0.04 ms | 0.10 → 0.04 ms |
| Bounced light trace | 0.43 → 0.35 ms | 0.31 → 0.29 ms | 0.23 → 0.22 ms |
| Whole frame | 2.90 → 2.61 ms | 2.35 → 2.12 ms | 1.84 → 1.83 ms |

Not yet timed on the Apple TV: the one run started at thermal 3, with AirPlay audio on.

Tried and dropped, no gain: updating half the probes a frame, fewer probe reads,
folding the light-aimed ray into the main ray loop.

**The Mac's on-screen GPU time is not the frame's cost.** It reads 11–13 ms in the
siege because the GPU sits in its lowest clock state (98% of a Metal System Trace)
while it still makes 60 fps. Compare builds with `gpudebug` instead.

**The Apple TV runs at 30 fps: steady, but still hot.** 80 s of rainy
night on an A19, each run starting at thermal 1 with AirPlay speakers on (one run each):

| | Heat | Frame rate |
|---|---|---|
| 60 fps | critical after about 56 s | 60, then 30 |
| 60 fps with under half the GPU work (no ray tracing, fog, AO or bloom; 720p) | critical after about 47 s | 60, then 30 |
| 30 fps | stayed at 1 | 30 |
| 30 fps for six minutes | critical after 77 s, and stayed there | 30 throughout, 2 refreshes missed |
| 30 fps with MetalFX frames between | stayed at 1 | uneven: 257 refreshes missed |

At 60 the app used one CPU core, about 77% of it on the script's thread: tvOS has no JIT, so the
script runs in JavaScriptCore's interpreter. Halving the GPU work alone did not delay the
heat, which points at the script, but 80 s is too short to settle it: compare over
several minutes. With the game closed and AirPlay on, the box already sits at thermal 1.
Milliseconds mislead here, because the chip slows its clock when it has time to spare: a frame's script
takes about 6 ms at 60 fps and 16 ms at 30.

At 30, a frame's GPU work takes one refresh or two, so each frame is given a time to
appear (`present(_:atTime:)`). That took uneven frames from one a second to 3 in 41 s.
`--fps 60` runs the old rate.

**The Apple TV and EDR apps run the script in Hermes** (`mobile/modules/native-arcade/hermes`), from
bytecode; `--engine jsc` goes back to JavaScriptCore. The Cairn mobile app, the Mac and the web keep
their engines. The same frame of a rainy siege on the TV differs by 0.003 of 255 on average.

| Rainy night 8 | JavaScriptCore | Hermes |
|---|---|---|
| M5 Pro without JIT, a frame | 3.26–3.33 ms | 2.42 ms |
| M5 Pro with JIT, a frame | 0.42 ms | |
| Apple TV at 30 fps, a frame before it got hot (one run each) | 13.2 ms | 11.7 ms |
| Apple TV at 30 fps, time to critical (one run each) | 77 s | about 95 s |
| iPhone Duo at 60 fps, the app's CPU power (two runs each) | about 445 mW | about 130 mW |
| iPhone Duo at 60 fps, a frame | 6.4–6.6 ms | 8.4–8.5 ms |

So Hermes does not fix the TV's heat. On the Duo it saves power although its frames take longer, probably
because the system moves it to the efficiency cores. The power figures are the process's own counters
(`proc_pid_rusage`, `ri_energy_nj`) after the first 5 s; they leave out the GPU and were not taken on the TV.

**A Mac program needs `com.apple.security.cs.allow-jit` to get the JIT**, or JavaScriptCore interprets the
game: script p95 13–14 ms against 3–4. The packaged Cairn app and `scripts/run-little-fire-tv.js` have it. The
Electron in `node_modules` does not, so `npm run dev` runs the game slower than the shipped app.

**The world tree branch did not make a frame dearer.** `6d61a16a`, before it, against `b724cc12`, on an
M5 Pro (GPU at a fixed clock from one captured frame each; script in JavaScriptCore without JIT, 800–1000 frames):

| | GPU before | GPU after | Script before | Script after |
|---|---|---|---|---|
| Night 8, clear | 3.5 ms | 2.5 ms | 4.2 ms (default weather) | 3.3 ms (default weather) |
| Night 8, storm | 3.4 ms | 2.7 ms | | |
| Night 3 | | | 3.2 ms | 3.1 ms |
| Day | 2.6 ms | 2.2 ms | | |
| Cave | 1.8 ms | 1.6 ms | | |

The realms' script takes 0.5–1.0 ms. Render size, tier and sound load are the same. The heat runs above are
nonstop night 8 sieges, which an ordinary session is not, and the old build has not been run on the TV that way.

**The script stays on one thread.** Night 8 in Hermes on the Mac, held to 30 fps, by the core it was asked to
run on: 175 mW user-interactive, 184 mW user-initiated, 177 mW utility (which only managed about 25 fps), and
65 mW background at 17 fps, too slow to play. A slower core saves nothing at a held frame rate. Two runtimes
cannot share objects, so a second thread would also have to copy the game's state across every frame. Less work
is the saving; more threads is not. This is a Mac result, not a TV one.

What a last pass took out, night 8 rain, in millions of instructions a frame (50.3 before, 47.3 after, 6% less):
sun checks for a rig are kept per 4-unit spot, a log at rest keeps its height, the grade's curves are rebuilt only
when they would change by half a colour step, and hot calls no longer gather and spread argument lists or square
with `**`, both of which are slow built-ins in Hermes. The rest of the profile is flat: no function is over 5%.
Hermes's own sampling profiler (`enableSamplingProfiler`, needs `withEnableSampleProfiling`) finds these; the
JavaScriptCore profile does not show them.

**Plants are tested by the patch.** Decor, undergrowth and flowers sway, so they cannot be baked into the ground
as rocks are. `passes/plants.ts` keeps each one's placement and wind phase and asks view, camera fade and
footsteps of a 140-unit patch at a time: 47.3 to 45.1 million instructions a frame, 5% less, and drawing props
18% quicker. Over 180 frames the 58,599 meshes in view were the same as before; flowers just out of view no
longer cast a shadow into it. The first try used 60-unit patches and saved nothing, because they held fewer than two plants each. The
same treatment for trees saved 0.1 million, so it was left out.

**Before a bench on the TV**, check nothing else is using it: AirPlay music took
about 1.5 CPU cores and kept it warm. `xcrun xctrace record --template 'Activity
Monitor' --all-processes --time-limit 6s` lists each process and the thermal state.
