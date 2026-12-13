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

### G1 — Stop bending distant/all trees in the RT acceleration structure (~1.5–2.0 ms est.)
- **Site**: `mobile/modules/native-arcade/ios/NativeRayScene.swift` (`bentJobs`, `rt extract`, `rt build`).
- **Root cause**: 63 wind-swaying trees trigger 63 separate compute dispatches (`rt extract` = 0.73 ms) and 28 full BVH rebuilds/sec (`rt build` = 1.31 ms) whenever any tree enters/leaves the view.
- **Fix**: Instance trees in the RT TLAS using their static resident BLASes (no per-frame vertex bend in RT; keep Metal vertex sway in the raster `scene` pass). Tree canopy sway (< 1u) is invisible in soft RT shadows and diffuse GI bounces, and eliminates ~95% of `rt extract` + `rt build`.
- **Verify**: Visual check on Apple TV (tree shadows + GI), compare `rt extract` + `rt build` before/after.

### G2 — Cut `nativeTAA` cost at 1080p (~1.2–2.2 ms est.)
- **Site**: `mobile/modules/native-arcade/ios/NativeGameView.swift` (`nativeTAA`, lines 4637–4733).
- **Root cause**: Runs at full 1920×1080 with 31 texture reads/pixel (9× `cur`, 9× `depth`, 9× `prevDepth`, 2× `motion`, 4-tap `hist`) and 9× `exp()` per pixel in full `float`.
- **Fix (staged)**:
  - **G2a (shader optimization)**: Replace 9-tap `prevDepth` min-filter with 5-tap cross (or 1-tap when `speedPx < 0.5`), replace `exp(-p.y * d2)` with `1 / (1 + p.y * d2)` or pre-clamped quadratic falloff, and move color math (`m1, m2, acc, yc, lo, hi, h, col`) to `half3`/`half4`.
  - **G2b (evaluate `MTLFXTemporalScaler`)**: Benchmark Apple's hardware-accelerated `MTLFXTemporalScaler` (already linked) on `AppleTV18,1` vs optimized `nativeTAA` for both visual quality (pixel-art crispness / shimmer) and GPU time (~0.4–0.6 ms expected).

### G3 — Reduce `scene` RT shadow cost (~1.5–2.5 ms est.)
- **Site**: `mobile/modules/native-arcade/ios/NativeGameView.swift` (`shadowRays`, `nativeWorldFragment`).
- **Root cause**: `scene` is 6.00 ms (41% of GPU), tracing 4 shadow rays/pixel (`shadowRays = 4`) on the surface even though TAAU temporally accumulates shadows across frames (and cave already uses `shadowRays = 2`).
- **Fix**:
  - Default `shadowRays` to **2** on tvOS (or when TAAU is active), matching cave.
  - Cap RT-shadowed point lights to the nearest/strongest 2–3 fires; distant torches use analytic falloff without shadow rays.
  - Convert lighting accumulation & shading intermediates in `nativeWorldFragment` to `half3`/`half` to reduce register pressure and boost tile occupancy.

### G4 — Optimize or fuse `nativeFinish` (~0.4–0.7 ms est.)
- **Site**: `mobile/modules/native-arcade/ios/NativeGameView.swift` (`nativeFinish`, lines 4785–4847).
- **Root cause**: Full 1920×1080 pass doing 5× `scene.read()`, 4-iteration shimmer loop, and `pow(x, 1/2.4)` / `pow(x, 2.4)` per channel.
- **Fix**:
  - Uniform early-out for shimmer when no fire shimmer is active.
  - Replace `pow()` sRGB encode/decode with fast `half3` piecewise/sqrt approximation (visually identical at 8/10-bit output).
  - Run CAS + vignette + grain in `half3`; evaluate fusing `nativeFinish` into `nativeTAA` when DOF is off to save a full 1080p RGBA16F read+write (~32 MB/frame bandwidth).

### G5 — Sustained thermal soak verification
- Run a **5-minute sustained `night8` + `cave` soak** on physical `AppleTV18,1` and record:
  - `GPU Active Time` (target ≤ 10.5 ms / ~60% duty cycle)
  - `GPU p95` and total missed refreshes (target 0 missed in steady state)
  - `thermal` state throughout (target `0` / `Nominal` for full 5 minutes).

## Measurement protocol (every batch)

1. Build & install Release `ALittleFireTV.app` on physical `AppleTV18,1` (`00008150-001E79E1218A401C`).
2. Run 60s `--perf-log --gpu-timers --bench-night 8` and `--bench-cave`, logging per-pass `GPU passes (ms/frame)`, `GPU p95`, and `refreshes missed`.
3. Capture 25s `xctrace` `Game Performance Overview` after major batches to verify `GPU Active Time` duty cycle and `ProcessCPUUsage`.
4. Visual check on the TV (shadows, GI, TAAU sharpness, tree sway, fog) — no regressions.
