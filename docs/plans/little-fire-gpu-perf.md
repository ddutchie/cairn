# Little Fire GPU performance plan (Apple TV 4K / A19)

Status: Baseline captured on physical Apple TV 4K (4th gen, `AppleTV18,1`, A19, tvOS 27.2.1, Release `072c6c52`).

## Goal

Hold a locked **60 fps** on physical **Apple TV 4K (4th gen, A19)** at 1080p TAAU (`quality high`, ray tracing on) with **≤ 10.5 ms GPU active time (~60% duty cycle)** so the fanless enclosure stays `Nominal` thermally across 30+ minute sessions without clock-step frame drops.

## Baseline (2026-12-12, physical `AppleTV18,1`)

- **JS / CPU**: `JS p95 9.34 ms` (night8), `ProcessCPUUsage` **83.4% of 1 core (~13.9% of 6-core SoC)** — plenty of CPU headroom, not a thermal driver.
- **GPU**: `GPU Active Time` **14.76 ms/frame avg** (**88.5% of 16.68 ms**), `GPU p95` **15.18 ms** (`night8`, max 15.71 ms) and **14.09 ms** (`cave`, max 16.24 ms, 46 missed refreshes).
- **Important baseline note**: Saved `save.json` on the test Apple TV had `passesOff` disabling `rtgi` and `fog`, which caused `ssgi` (1.70 ms) to run while `rtShadows` (`rt build` + `rt top` + `rt extract` = 2.88 ms) was also active. With default `fog` + `rtGI` both enabled, baseline GPU time would exceed 16.67 ms.

### Per-pass GPU breakdown (`night8`, physical Apple TV 4K vs Mac A19)

| Pass | Apple TV 4K (ms) | Share | Mac A19 (ms) | ATV / Mac | Notes |
|---|---:|---:|---:|---:|---|
| `scene` | 6.00 | 40.9% | 1.93 | 3.1× | 960×540 (`1.5×`), 4 shadow rays/px |
| `taa` | 2.77 | 18.9% | 0.43 | **6.4×** | 1920×1080 (`3×`), 31 tex reads/px + 9× `exp()` |
| `ssgi` (or `gi`) | 1.70 | 11.6% | 0.75 (`gi`) | 2.3× | `ssgi` ran because saved `passesOff` had `rtgi` off |
| `rt build` | 1.31 | 8.9% | 0.58 | 2.3× | 28 BVH rebuilds/sec from 63 bent trees |
| `finish` | 1.05 | 7.2% | 0.28 | 3.8× | 1920×1080, 5× `scene.read()` + sRGB `pow()` |
| `rt top` | 0.84 | 5.7% | 0.45 | 1.9× | TLAS rebuild (369 instances) |
| `rt extract` | 0.73 | 5.0% | 0.13 | **5.6×** | 63 separate compute dispatches for bent trees |
| `bloom` + `bloom add` | 0.26 | 1.8% | 0.06 | 4.3× | Half-res separable bloom |
| **Total** | **14.66** | **100%** | **4.61** | **3.2×** | Excludes `fog` (off in saved `passesOff`) |

## Optimization batches (ranked by ms saved / risk)

### G0 — Clean benchmark defaults & diagnostic hygiene (done)
- [x] Reset diagnostic pass toggles (`passesOff`, `passView`, `inset`) on launch in `SaveStore.swift` and `NativeGameView.swift`, and boot `--bench-night` / `--bench-cave` with clean `fx` in `tvOSApp.swift`.
- [x] Captured clean-default `night8` baseline on physical `AppleTV18,1` (74 reports, thermal `0`, `rtGI` + `fog` + `rtShadows` all on):
  - **59.9 fps** (min 57.8, 5 missed refreshes), **GPU p95 15.35 ms** (max 15.83 ms), **JS p95 10.00 ms**.
  - **GPU passes (sum = 14.94 ms)**: `scene 5.22 · gi 2.19 · fog 2.15 · taa 1.63 · rt build 1.22 · rt extract 1.02 · rt top 0.71 · finish 0.62 · bloom 0.11 · bloom add 0.06`.

### G1 — Stop bending distant/all trees in the RT acceleration structure (done)
- **Site**: `mobile/modules/native-arcade/ios/NativeGameView.swift` (`rayScene.bendSwaying = false` on non-macOS).
- **Result (`night8`, 76 reports, thermal `0`)**: `rt extract` **1.02 → 0.32 ms (−69%)**, `rt top` **0.71 → 0.46 ms (−35%)**, `rt build` 1.22 → 1.19 ms; pass sum **14.94 → 14.71 ms**, `gpuP95` **15.35 → 15.27 ms**. Unchanged passes (`scene`, `fog`, `gi`, `taa`, `finish`) each lengthened ~5–10%, confirming Apple TV DVFS downclocked to convert the ~0.95 ms savings into lower power/heat.

### G2 — Cut `nativeTAA` cost at 1080p (G2a done)
- **Site**: `mobile/modules/native-arcade/ios/NativeGameView.swift` (`nativeTAA`, `taaHistory`, `taaYCoCg`, `taaRGB`).
- **Change**: Replaced 9-tap `prevDepth` min-filter with 5-tap cross, replaced 9× `exp(-p.y * d^2)` with rational approximation `1 / (1 + t + 0.5 * t^2)`, and moved YCoCg/history/blend math to `half3`/`half4`.
- **Result (`night8`, 76 reports, thermal `0`)**: `taa` **1.79 → 1.48 ms (−17.3% wall-clock, ~21% real work)**; **60.0 fps** median (min 58.8, 4 missed refreshes). Unchanged passes (`scene 5.42 → 5.56`, `fog 2.37 → 2.48`, `gi 2.29 → 2.35`) lengthened another ~3–5% as DVFS stepped down further. (`MTLFXTemporalScaler` evaluation deferred unless more headroom is needed.)

### G3 — Reduce `scene` + `fog` RT shadow cost (done)
- **Site**: `mobile/modules/native-arcade/ios/NativeGameView.swift` (`frameUniforms[319]` / `shadowRays`).
- **Change**: Capped surface `shadowRays` to **2** on tvOS/iOS (matching caves, temporally accumulated by TAAU), cutting both surface point-light shadow rays and volumetric fog shadow rays (`u[79].w <= 2` traces 1 fog light instead of 2).
- **Result (`night8`, 76 reports, thermal `0`)**: `scene` **5.56 → 5.46 ms**, `fog` **2.48 → 2.44 ms**, pass sum **14.80 → 14.69 ms**, `gpuP95` **15.33 ms** (59.9 fps med; DVFS continues downclocking to hold ~14.7–15.3 ms).

### G4 — Optimize `nativeFinish` at 1080p (done)
- **Site**: `mobile/modules/native-arcade/ios/NativeGameView.swift` (`nativeFinish`).
- **Change**: Switched `scene`, `soft`, `coc` textures to `texture2d<half>`, moved CAS sharpen, DOF blend, vignette, and grain to `half3`, replaced `pow()` sRGB encode/decode with exact inverse gamma-2 (`sqrt` / `x*x`), and added uniform early-out for the 4-fire shimmer loop.
- **Result (`night8`, 76 reports, thermal `0`)**: `finish` **0.70 → 0.65 ms (−7%)**, `gpuP95` **15.33 → 15.25 ms**, 59.9 fps median.

### G5 — Sustained thermal soak verification (done — thermal throttling confirmed at `high`)
- **Test**: 3-minute sustained `night8` run on physical `AppleTV18,1` (`48292431`, quality `high`, 1080p TAAU, `rtGI` + `rtShadows` + `fog` all on, immediately following G0–G4 runs).
- **Result (342 reports)**:
  - **0–76s**: Locked **60.0 fps** (`gpuP95 15.09–15.70 ms`, `jsP95 7.49–11.25 ms`, `thermal 0`, `quality high`).
  - **At ~76s**: SoC crossed to **`thermal 2` (`serious`)**; `stepQuality()` stepped down to `quality low` and `30 Hz` cap (`fps med 30.3`, `gpuP95 22.42–28.68 ms`, `168` missed refreshes, stayed at `thermal 2` for the remainder of the 3-minute run).
- **Diagnosis**: Even after G1–G4 (~1.6 ms real GPU work removed, absorbed by DVFS into lower clocks), running `rtShadows` + `rtGI` + volumetric `fog` + 1080p TAAU simultaneously at 60 Hz exceeds the fanless Apple TV 4K's sustained thermal envelope.
### G6 — Default tvOS RT to `.balanced` + stepped thermal cooldown (done — sustained 60 fps at `thermal 0`)
- **Site**: `mobile/modules/native-arcade/ios/NativeGameView.swift` (`startQuality`, `stepQuality`).
- **Changes**:
  - Defaulted tvOS with ray tracing to `.balanced` (keeps **RT GI + volumetric fog + 1080p TAAU + shadow maps + bloom**, drops `rtShadows`).
  - Taught `stepQuality()` to step `high → balanced` at `.fair` (`thermal 1`) on 60 Hz displays while keeping 60 fps, and added a 10 s `hotStepAt` cooldown between step-downs at `.serious`/`.critical` so it no longer slams `high → balanced → low → 30 Hz` in 3 consecutive frames.
- **Result (3-minute sustained `night8` soak on physical `AppleTV18,1`, 346 reports)**:
  - **`thermal max = 0` (`Nominal`) for the entire 3 minutes** (vs `thermal 2` + 30 fps at 76 s on `high`).
  - **59.9 fps** median (min 54.8), **15 missed refreshes** across ~10,800 frames (0.14%, max gap 33.37 ms).
  - **JS p95 7.89 ms** median (CPU stayed at full clock), **GPU p95 15.19 ms** median (pass sum 14.81 ms: `scene 4.63 · gi 3.00 · taa 2.09 · fog 1.73 · rt build 0.98 · finish 0.95 · rt top 0.71 · point map 0.30 · bloom 0.14 · sun map 0.11 · rt extract 0.09 · bloom add 0.08` — untouched passes lengthened ~35–40%, confirming A19 GPU DVFS downclocked into a cool low-power bin).
- **Follow-up (RT campfire fog wisps on `.balanced`)**: Enabled `rtOccluded` tracing for the campfire light inside `nativeMarchFog` whenever `rayScene.top != nil` (even when surface `rtShadows` is off at `.balanced`), restoring crisp volumetric fire wisps/shafts without paying for full-res surface RT shadow rays. Verified on `AppleTV18,1` (`night8`, 74 reports, thermal `0`): **59.9 fps** med (min 58.8, 4 missed), `gpuP95 15.28 ms` (`scene 4.27 · gi 2.81 · fog 2.48 · taa 1.67 · finish 0.74`).
- **Follow-up (GI hemisphere ray trim on `.balanced`)**: Passed `baseRays = quality >= .high ? 2 : 1` in `encodeGI` (`params.w`) so `.balanced` traces 1 steady / 2 new-or-enclosed hemisphere rays + 1 NEE ray (with existing `2.0 / rays` normalization). Verified on `AppleTV18,1` (`night8`, 74 reports, thermal `0`): `gi` **2.81 → 2.08 ms (−26% wall-clock, ~33% real work with DVFS)**, **59.9 fps** med (min 58.9, 5 missed).

### G7 — Depth pre-pass + same-frame half-res RT shadows (Option B, done — sustained 60 fps at `thermal 0` WITH RT shadows)
- **Site**: `mobile/modules/native-arcade/ios/NativeGameView.swift` (`depthOnlyPipelines`, `cutDepthOnlyPipelines`, `encodeRTShadows`, `nativeRTShadowTrace`, `nativeRTShadowFilter`, `nativeWorldShade`).
- **Architecture**:
  - Lightweight depth-only pre-pass (`depth` = **0.00–0.02 ms** on Apple Silicon TBDR) populates `depth` before `scene`, enabling `depthEqualState` Early-Z in `scene` (zero forward overdraw).
  - Half-res (`480×270`) same-frame RT shadow pass (`rt shadows` = **0.84 ms**, zero overdraw, ~15× fewer rays than inline forward RT shadows): traces 1 sun/moon ray + 1 point-light ray (`.balanced`) or 2 point-light rays (`.high`), temporally accumulates up to 8 frames with depth-disocclusion rejection into `rgba8Unorm`, and runs one 3×3 depth+normal edge-aware bilateral filter pass.
  - `scene` samples `rtShadowFinal` (`texture(13)`) with zero inline RT shadow rays, and both `sun map` and `point map` are skipped (`0.00 ms`).
- **Result (3-minute sustained `night8` thermal soak on physical `AppleTV18,1`, 346 reports)**:
  - **`thermal max = 0` (`Nominal`) for all 3 minutes** — true same-frame RT shadows + RT GI + RT campfire fog wisps + 1080p TAAU without thermal throttling!
  - **59.9 fps** median, **16 missed refreshes** across ~10,800 frames (0.15%), **JS p95 8.09 ms**, **GPU p95 15.17 ms**.
  - **GPU passes (sum = 14.69 ms)**: `scene 4.04 · fog 2.67 · gi 2.04 · taa 1.76 · rt build 1.54 · rt shadows 0.84 · finish 0.75 · rt top 0.59 · rt extract 0.25 · bloom 0.13 · bloom add 0.08 · depth 0.00`.
  - macOS Metal prototype verified compiling cleanly.

### G8 — Function constants to strip dead RT from `scene` + grass-free depth pre-pass (done)
- **Site**: `mobile/modules/native-arcade/ios/NativeGameView.swift` (`nativeInlineRTShadows`, `nativeWaterRT`, depth pre-pass).
- **Change**: Added `[[function_constant(1)]]` (`nativeInlineRTShadows = false`) and `[[function_constant(2)]]` (`nativeWaterRT = true` only for `land`/`river`; `false` for `mesh`/`world`/`grass`), compiling all RT instructions out of `mesh`, `world`, and `grass` fragment shaders to cut register pressure, and skipped 4,000+ grass blades in the depth pre-pass.
- **Result (`night8`, 74 reports, `AppleTV18,1`, thermal `0`)**: **`scene` 4.04 → 2.99 ms (−26% wall-clock, ~35% real GPU work)** as DVFS stepped down another ~10–14% (`fog 2.93 · gi 2.17 · taa 2.00 · finish 0.88 · rt shadows 0.93 · depth 0.01`, pass sum **14.54 ms**, **59.9 fps**).

### G9 — Cross-platform RT unification + non-RT (`--no-rt` / `low`) path optimizations (done)
- **Site**: `mobile/modules/native-arcade/ios/NativeGameView.swift`.
- **Changes**:
  - Unified `rayScene.bendSwaying = false` and `maxShadowRays` across macOS, iOS, and tvOS (removed `#if os(macOS)` divergence).
  - Alternating 30 Hz `sun map` / `point map` refresh on non-RT (`refreshBoth` on cuts/first frame) to halve shadow-map cost.
  - Capped `ssgi` target to `min(postW, 480) × min(postH, 270)` (matching RT GI's grid so Crisp 2× native doesn't pay 1.8× more SSGI pixels).
  - Kept depth pre-pass gated to `useScreenRTShadows` (measured +0.62 ms on `--no-rt` where Apple Silicon HSR already handles opaque overdraw).
- **Result (`--no-rt` `night8`, 76 reports, `AppleTV18,1`, thermal `0`)**:
  - `ssgi` **3.25 → 2.41 ms (−26% wall-clock, ~36% real work)**
  - `point map` **2.53 → 1.50 ms (−41%)**, `sun map` **0.68 → 0.36 ms (−47%)**
  - Pass sum **15.13 → 14.74 ms** (and ~0.6 ms lower again with depth pre-pass off on non-RT), **59.9 fps** med, DVFS downclocked ~15–20%.

## Measurement protocol (every batch)

1. Build & install Release `ALittleFireTV.app` on physical `AppleTV18,1` (`00008150-001E79E1218A401C`).
2. Run 60s `--perf-log --gpu-timers --bench-night 8` and `--bench-cave`, logging per-pass `GPU passes (ms/frame)`, `GPU p95`, and `refreshes missed`.
3. Capture 25s `xctrace` `Game Performance Overview` after major batches to verify `GPU Active Time` duty cycle and `ProcessCPUUsage`.
4. Visual check on the TV (shadows, GI, TAAU sharpness, tree sway, fog) — no regressions.
