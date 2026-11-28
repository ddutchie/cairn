# GPU Visuals & A Little Fire Scale — Work Plan & Status

Follow-on to `docs/plans/gpu-rendering.md` now that all 5 3D arcade games run on the shared WebGL2 `PortRenderer` with a full 3-target G-Buffer MRT (`sceneTex`, `glowTex`, `gNormalTex` + `DEPTH_COMPONENT24`), running at **~1.1–2.0 ms GPU** on desktop & mobile WKWebView while preserving the `gpu-port` CPU parity oracle (`enhanced: false`, 0.228 mean luma error).

## Status Summary (2026-11-28)

Most of Workstreams A and B are **shipped** (exceeding the original plan with exact G-Buffer GTAO + SSGI, SSR, and 3D shadow-map volumetric fog):

| Item | Status | Notes |
|---|---|---|
| **A1. Half-Res GTAO + SSGI** | **Done** | Upgraded beyond depth-only SSAO: 3-target G-Buffer MRT (`gNormalTex` + `DEPTH_COMPONENT24`), half-res 4×4 Jimenez 2016 GTAO + horizon-visibility 1-bounce SSGI, separable 5-tap depth+normal bilateral blur, 3×3 bilateral upsample. |
| **A2. Crisp 2× toggle** | **Done** | `arcadeFx().crisp` renders WebGL2 FBOs at 2× with proportional `focal`/`hw`/`hh`. |
| **A3. Interactive 3D Volumetric Fog & Light Shafts** | **Done** | Upgraded beyond 2D bloom god-rays: half-res 12-step slab-intersected 3D raymarch (`VOL_FS` + `VOL_BLUR_FS`) sampling `uShadowMap` (dusk/moon/dawn shafts) & `uPtShadowMap` (campfire cones) with `WakeField` interactive parting and vortex swirl. |
| **A4. 3D Z-Buffered Billboards & Particles** | **Done** | `drawBillboards` (with `blendFuncSeparate`, 2-buffer MRT mask) + `fb.glowPaint` → `emit` forwarding for bolts, ribbons, sparks, embers, fireflies, and 3D leaves. |
| **A5. Water Reflections (SSR)** | **Done** | 20-step perspective-correct world-space SSR with 3-step binary refinement using ripple-perturbed G-Buffer normals; roughness-mip reflections on glossy/wet surfaces (`shin >= 11`). |
| **A6. 120 Hz ProMotion Pacing** | **Next** | Decouple fixed 60 Hz sim from render-time camera/rig interpolation (`alpha = acc / STEP_MS`) + `CADisableMinimumFrameDurationOnPhone`. |
| **B1. Wider Terrain & Landscape LOD** | **Done** | GPU-expanded terrain/fine-grid/water/decor radii in Little Fire, Tideglass, and Wayfinder; baked `grass` mask + taller wake-interactive meadow/riverbank grass; 1024×1024 ground-focused sun shadows + off-screen caster retention. |
| **B2. Distant Watchfires & Camp Beacons** | **Done** | 16-point-light rig + HDR emissive flames visible across the valley. |
| **B3. Higher-Detail Meshes (`LOD_PX`)** | **Done** | `LOD_PX * 0.5` on `gpuOnly`. |
| **B4. Static Terrain Chunk Residency** | **Next** | `PortRenderer` already supports `upload(..., stream = false)` + `drawStatic()`; wire little-fire/tideglass static terrain chunks to avoid re-recording ~6k static tris/frame on CPU. |
| **G-Buffer Visualization & Profiler HUD** | **Done** | 10 isolated pass views (`off`, `scene`, `depth`, `normal`, `ao`, `gi`, `ssr`, `bloom`, `rays`, `shadow`), dedicated phone layers toolbar menu, and `ProfilerHud` with real hardware `EXT_disjoint_timer_query_webgl2` (`GPU:X.XMS`) / honest `GL:X.XMS` fallback + exact GL draw call counter. |

---

## Remaining / Next Expansions

### 1. B4 — Static Terrain Chunk Residency (CPU Record-Time Win)
- **Why:** With expanded landscape LOD + interactive grass (~8k–11k tris), GPU time is ~1.1–2.0 ms while JS record + soup bake is ~2.0–2.5 ms. Uploading static terrain/biome chunks once per seed/chunk (`upload(key, rig, group, false)` + `drawStatic()`) cuts JS frame time roughly in half on mobile and unlocks even denser scenery.
- **Files:** `shared/arcade/little-fire/render.ts`, `shared/arcade/tideglass/render.ts`, `src/components/arcade/pixel/canvas-backend.ts`.

### 2. A6 — 120 Hz ProMotion Pacing & Render Interpolation
- **Why:** On iPhone Duo / ProMotion displays, decoupling fixed 60 Hz sim ticks from `requestAnimationFrame` with render-time interpolation (`alpha = acc / STEP_MS`) lets camera panning, grass sway, and fog swirl glide at 120 fps.
- **Files:** `scripts/arcade-play/gpu-arcade-standalone.ts`, `src/components/arcade/PixelScreen.tsx`, `mobile/app.json`.

### 3. Per-Pass Effect Toggles / Quality Tiers (`Low / Balanced / High`)
- **Why:** Now that GTAO, SSGI, SSR, and 3D Volumetric Fog are modular passes in `PortRenderer`, exposing a quality preset (or individual toggles) in Visual Effects lets users on older hardware or low battery dial back half-res volumetric/GI passes while keeping Pro/Duo at full visuals.
- **Files:** `shared/arcade/pixel/fx-settings.ts`, `shared/arcade/gpu/shaders.ts`, `src/components/arcade/ArcadeFxPopover.tsx`, `mobile/src/components/PixelGameRoute.tsx`.

### 4. GPU-Driven Instanced Grass & Foliage (Zero CPU Per-Tuft Loop)
- **Why:** The new interactive meadow grass in A Little Fire currently submits ~90–140 tufts/frame through CPU `drawMesh` + `wake.bendAt`. Moving meadow grass to a single instanced WebGL2 draw call (reading the same `uWakePos[12]` / `uWakeVel[12]` uniforms as `VOL_FS` in the vertex shader!) unlocks **1,500–3,000 dense waving grass blades** in 1 draw call at <0.15 ms!
- **Files:** `shared/arcade/gpu/shaders.ts`, `shared/arcade/gpu/gl-types.ts`, `shared/arcade/little-fire/render.ts`.

### 5. Volumetric Lighthouse Beam & Storm Lightning (Tideglass + Wayfinder)
- **Why:** `VOL_FS` already marches 3D world-space rays with `uShadowMap` and point lights. Adding a spotlight cone uniform (`uSpotPos`, `uSpotDir`, `uSpotCos`, `uSpotCol`) immediately gives Tideglass a sweeping 3D volumetric lighthouse beam slicing through coastal squall mist and Wayfinder lighthouse beacons visible from open sea.
- **Files:** `shared/arcade/gpu/shaders.ts`, `shared/arcade/tideglass/render.ts`.

### 6. Temporal Anti-Aliasing / Sub-Pixel Jitter for `crisp` Mode + Volumetric Reprojection
- **Why:** Reusing the previous frame's volumetric/AO/GI history via camera reprojection (`uPrevVP`) would let `VOL_FS` and `AOGI_FS` double effective sample count while smoothing moving-camera noise to zero.

### 7. Fix Riverbank Terrain Seam Cracks in A Little Fire
- **Why:** The depth buffer (`?debug3d=depth`) revealed small sky-colored cracks along Little Fire's river edges where flat water quads (`wz = -1.5`, `rd < hw`) meet higher sloping riverbank quads (`rd >= hw`) with no vertical skirt. Dropping a 1-quad shoreline skirt or clamping bank inner vertices to `<= wz` seals the mesh completely.
- **Files:** `shared/arcade/little-fire/render.ts`.

---

## Original Plan Reference (Archived Detail)

## Workstream A — Shared GPU Visuals (Item 1)

### A1. Half-Res Depth-Only SSAO
- **Why:** Contact darkening where trees meet dirt, boulders sit in snow, and tent walls meet the floor currently depends on hand-baked per-game AO. Depth-only SSAO adds automatic crease depth to every prop, character, and cliff across all 5 games.
- **How:**
  - Switch `sceneDepth` in `PortRenderer` from a `Renderbuffer` to a `DEPTH_COMPONENT16` texture (`sceneDepthTex`), or pack linear view-space depth into an attachment.
  - Add a half-res (`w/2 × h/2`) 8-tap rotated hemisphere kernel pass (`SSAO_FS`) + 2-tap bilateral blur, multiplied into `COMP_FS` before bloom (`sc.rgb *= mix(1.0, ao, 0.45)`).
- **Files:** `shared/arcade/gpu/shaders.ts`, `shared/arcade/gpu/gl-types.ts`.
- **Budget:** ~0.15 ms on Duo GPU.

### A2. Crisp vs. Retro Pixel Resolution Toggle (`crisp3d`)
- **Why:** All 5 games still size `Framebuffer3D` to the old 48k-pixel CPU budget (~187×257 on folded Duo) and upscale with `pixelated`. Players on Retina / unfolded Duo displays can now choose between chunky retro pixels (`1×`) and razor-sharp low-poly (`2×`, ~190k pixels).
- **How:**
  - Add `crisp: boolean` (default `false` to preserve the retro look out of the box) to `ArcadeFx` (`shared/arcade/pixel/fx-settings.ts`), `ArcadeFxPopover.tsx`, and `PixelGameRoute.tsx`.
  - In `CanvasPixelSurface.drawFB()`, when `arcadeFx().crisp` is true, size the offscreen WebGL2 canvas and FBOs to `fb.w * 2 × fb.h * 2` (or match the display canvas CSS pixel size up to 2× DPR) while keeping `cam.hw`/`cam.hh`/`focal` proportional — zero changes to game sim or `Framebuffer3D`!
- **Files:** `shared/arcade/pixel/fx-settings.ts`, `src/components/arcade/pixel/canvas-backend.ts`, `src/components/arcade/ArcadeFxPopover.tsx`, `mobile/src/components/PixelGameRoute.tsx`.
- **Budget:** ~0.15 ms on Duo GPU.

### A3. Screen-Space Volumetric God-Rays (Light Shafts)
- **Why:** Dawn/dusk sun rays through A Little Fire's forest, Tideglass's lighthouse beam through sea mist, and Astro Miner's warp star gain dramatic atmospheric depth.
- **How:**
  - Project `uSunDir` (or primary bright light) into screen UV (`uSunScreenUv`) when in front of the camera.
  - In `COMP_FS` (or a dedicated ¼-res radial blur pass sampling `glowTex`), march 8–12 decaying taps toward `uSunScreenUv` and add into the bloom buffer when `post.bloom > 0`.
- **Files:** `shared/arcade/gpu/shaders.ts`.
- **Budget:** ~0.10 ms on Duo GPU.

### A4. True 3D Z-Buffered Instanced Particles (Snow, Rain, Embers, Fireflies)
- **Why:** `weather.ts` and `wake.ts` currently draw post-3D Canvas2D overlays, so rain/snow/embers never pass *behind* trees, tents, or cliffs.
- **How:**
  - Add a lightweight `drawBillboards(buf, count)` pass to `PortRenderer` (instanced or expanded quads in world space, depth-tested against `sceneDepth` with `depthMask(false)` and alpha/additive blend, outputting to both `oCol` and `oGlow`).
  - Route `WorldFireflies`, `GroundFogField` wisps, and 3D snow/embers into `fb.gpuBillboards` when `fb.gpuOnly` is true so they occlude naturally behind trees and light up near campfires.
- **Files:** `shared/arcade/gpu/shaders.ts`, `shared/arcade/pixel/raster3d.ts`, `shared/arcade/pixel/weather.ts`, `shared/arcade/pixel/wake.ts`, `src/components/arcade/pixel/canvas-backend.ts`.
- **Budget:** ~0.10 ms on Duo GPU.

### A5. Water Reflections & Shoreline Depth Tint
- **Why:** Phase 4 added animated wave normals and Fresnel sky reflection. Next: sample a vertical flip of `sceneTex` (screen-space planar approximation) or tint shallow vs. deep water near riverbanks/coasts so trees, bridges, and the lighthouse visibly shimmer in the water.
- **Files:** `shared/arcade/gpu/shaders.ts`.

### A6. 120 Hz ProMotion Pacing
- **Why:** On iPhone Pro / Duo, `WKWebView` `requestAnimationFrame` can run at 120 Hz (or 60 Hz depending on battery/info.plist `CADisableMinimumFrameDurationOnPhone`). Decoupling fixed 60 Hz sim steps with render-time interpolation (`alpha = acc / STEP_MS`) lets camera panning and carving glide at 120 fps.
- **Files:** `scripts/arcade-play/gpu-arcade-standalone.ts`, `mobile/app.json` (verify `CADisableMinimumFrameDurationOnPhone`).

---

## Workstream B — A Little Fire Immediate Scale Upgrade (from Item 2)

Now that `little-fire` renders 3,500 tris in **~1.0 ms**, we can lift the CPU-era visibility caps immediately so the valley feels vast and readable:

### B1. Wider Terrain Draw Distance & Valley Sightlines
- Increase `little-fire/render.ts` terrain draw radius (`maxR` / fine grid radius) by **~1.75×** when `fb.gpuOnly` is true, and push `fb.fogEnd` from `560 + day * 100` → `820 + day * 180` (with a smoother far-horizon fade).
- Raise prop/tree culling radius to match so distant oak/birch groves, crag pillars, and river bridges appear on the horizon instead of popping in abruptly.

### B2. Distant Watchfires & Wanderer Camp Beacons Visible Across the Valley
- Because `PortRenderer` now supports **16 point lights** with zero distance-tier drop-offs, include distant lit bridge watchfires and wanderer campfires in the active light rig + HDR emissive flames so you can spot glowing orange campfires through the dark woods from across the river and navigate by sight (not just the compass strip).

### B3. Higher-Detail Meshes at Mid-Range (`LOD_PX`)
- In `Framebuffer3D.drawMesh()`, when `this.gpuOnly` is true, lower the LOD switch threshold from `LOD_PX = 11` → `5` so trees, bridges, tents, and wanderers keep their full faceted silhouettes much further out.

### B4. Static Terrain Chunk Caching (Optional Perf Win)
- `little-fire` currently re-records ~2,500 static terrain tris every frame. With larger draw distance (~6–8k terrain tris), caching static terrain chunks in `PortRenderer.uploadStatic(chunkKey, ...)` keeps CPU record time under 0.5 ms even at 2× draw distance.

---

## Execution Order

1. **A2 (`crisp` resolution toggle) + B1–B3 (A Little Fire valley scale & distant fires)** — highest immediate visual payoff, smallest code footprint.
2. **A1 (half-res SSAO) + A3 (volumetric god-rays)** — upgrades all 5 games at once in `shaders.ts`.
3. **A4 (3D Z-buffered instanced weather/fireflies/fog) + A5 (water reflections)** — removes remaining 2D-in-`fb` depth mismatches.
4. **A6 (120 Hz ProMotion) + B4 (static terrain chunk residency)** — polish and headroom.
