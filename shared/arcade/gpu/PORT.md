# GPU port — state of play (handoff doc)

Phase 2 of `docs/plans/gpu-rendering.md`: run real little-fire frames through
the GPU and gate on pixel parity with the CPU path. **Status: parity achieved
and cleanup complete — night-8 frame matches CPU at 0.110 mean luma error
(p95 0.00, 0.47% >4 luma, 4,384 tris in 2 rig groups).**

## 1. Architecture

```
LittleFireRenderer.draw()  (unchanged game code)
  │  Framebuffer3D.record = []  →  record-AND-render (CPU image unaffected)
  ▼
PortTri[]  (world-space tris + lighting inputs, per kept tri)
  │  bakePortSoup()  →  per-rig groups (game toggles lights mid-frame)
  ▼
PortRenderer  (sky pass → per-group tri draws → grade LUT uniform arrays)
  │  readPixels
  ▼
diffCpuGpu() vs fb.buf32  (post forced to grade-only via arcadeFx)
```

Key design decisions (see plan doc for the why):

- **Recorder lives inside `Framebuffer3D`** (`shared/arcade/pixel/raster3d.ts`:
  `PortTri`, `record: PortTri[] | null`, `recordSky`, `capture()` + 6 hook
  sites covering `drawTri` fast/clip, `drawGridTri`, and `drawMesh` fast/clip).
  Keep-rules, sway, LOD, culling are exact by construction — only kept tris
  are logged, and rasterization is untouched (`record === null` is a single
  branch per tri; all rasterizer tests pass unchanged).
- **No game logic reimplemented.** Terrain (`drawTri` + `drawGridTri` with
  precomputed `pre` lighting), meshes (`drawMesh`, tint/emit/spec/shin/sunMul),
  boxes, shadows, rigs (`drawRig` → `drawTri`), stipple, mist (evaluated by
  the real `evalMist` at record time), near-plane clips (original tri
  recorded, GL clips it) — all flow through the hooks.
- **Grade LUT as uniform float arrays (`uGradeR/G/B`, 512 entries/channel):**
  avoids WebGL2 texture-unit/completeness pitfalls while keeping exact
  integer LUT indexing and `floor(l + (c - l) * sat)` saturation matching CPU
  `Framebuffer3D.grade()`.
- **Known deltas (documented, not bugs):** 2D-in-fb effects the recorder
  skips by design (weather streaks, fog wisps, footprints, fireflies if
  pixel-drawn — all direct `buf32` writes), glow-buffer bloom (post
  composite, disabled here), 2D canvas overlay/HUD (outside fb), sub-pixel
  raster edge tie-breaking (CPU scanline vs GL top-left rule), near-clip fog
  reference (CPU uses clipped avgZ, GPU original — epsilon).

## 2. Files

| File | Role |
|---|---|
| `shared/arcade/pixel/raster3d.ts` | `PortTri`/`PortSky`, `record`/`recordSky`, `capture()`, 6 hooks (`drawTri`, `drawGridTri`, `drawMesh`), `maxPointsTier()` |
| `shared/arcade/pixel/raster3d.test.ts` | Record-mode tests: bit-identical image, base colors + rig refs + `drawGridTri` world verts & `pre` logged |
| `shared/arcade/gpu/port.ts` | `PortGroup`, `bakePortSoup()` (rig grouping, normals, centroids), `portRig()` |
| `shared/arcade/gpu/port.test.ts` | Baker tests: rig grouping, tri accounting, flat attributes, `pre`/mist passthrough |
| `shared/arcade/gpu/shaders.ts` | `PORT_VS` (lit/pre/unlit/spec/mist/stipple/fog), `PORT_FS` (+grade LUT uniform arrays + CPU-matched stipple parity), sky programs, `PortRenderer` (static-resident + streaming sets, per-group uniforms) |
| `shared/arcade/gpu/gl-types.ts` | Structural WebGL2 types (`disableVertexAttribArray`, `uniform1fv`, `depthMask`) |
| `scripts/arcade-play/gpu-port.ts` | Harness page (`?g=gpu-port`): night-8 setup, record, draw, diff, heatmap |
| `scripts/arcade-play/games.ts` | `setupNight8()` shared by stress bench and port page |
| `scripts/arcade-play/play.ts` | `gpu-port` route |
| `scripts/arcade-play/shot.mjs` | Playwright SwiftShader capture script |

## 3. Parity results (night-8, 187×257)

- **Recorded tris:** 4,384 in 2 rig groups (`lit:4088`, `unlit:296`).
- **Diff vs CPU `buf32` (grade-only post):**
  - `mean abs err`: **0.228 luma** (was 0.110 before flame emissive; the
    delta is the fire-core pixels, now intentionally HDR on both paths —
    CPU/GPU rounding through the grade differs slightly there)
  - `p95`: **0.00 luma**
  - `>4 luma`: **0.80%** (fire core + 1px silhouette/seam tie-breaking;
    sky is 0.00)
- **GPU port draw time (SwiftShader):** ~2.1 ms.
- **Root causes resolved:**
  1. Grade 2D texture sampling with the texture (re)bound in `applyGrade`
     on unit 4 at every tri/sky draw (units 0/1 are shadow maps, 0–2 are
     scene/bloom/depth in composite — the original texture attempt bound
     unit 0 at upload time and composite stole it, sampling zeros).
     (Uniform float arrays were tried instead but need 1536 fragment
     uniform vectors vs the 1024 real GPUs offer — they fail to link off
     SwiftShader. Texture LUT is the portable path.)
  2. Added missing `this.capture(...)` hook in `Framebuffer3D.drawGridTri`
     (with world `G_WX`/`G_WY` saved in `projectGrid3x3`), which had omitted
     the fine foreground terrain around the campfire (dropping error from
     17.21 → 0.135 luma).
  3. Matched CPU `clearSky` row/rounding (`floor(uH - gl_FragCoord.y)` and
     rounded gradient before Bayer dither) and `grade()` saturation truncation
     (`floor(...)` instead of `+ 0.5`).
  4. Fixed inverted stipple parity in `PORT_FS` (`!= 0` instead of `== 0`,
     dropping error from 0.135 → 0.110 luma and `>4 luma` from 0.57% → 0.47%).

## 4. How to run

```bash
npm run arcade:play -- 4191          # http://localhost:4191/?g=gpu-port
node scripts/arcade-play/shot.mjs 'http://localhost:4191/?g=gpu-port' /tmp/port.png 8000
```

## 5. Notes kept from review

- The port page records + draws once at load with `sim.t = Math.ceil(sim.t)` —
  fine for v1 parity gating.
- `drawBox` with `flat=false` bakes 0.84/0.72 shades into base colors; the
  shader lights them again — matches CPU (same double application), keep.

## 6. G-Buffer, screen-space lighting & profiler HUD (post-parity)

- **G-Buffer MRT (`sceneFbo`)**: 4 color attachments + 24-bit hardware depth:
  - `COLOR_ATTACHMENT0` (`sceneTex`, mipmapped RGBA16F or RGBA8): lit/graded scene RGB + coverage alpha. The float path preserves highlight headroom and rolls it off after fog and bloom.
  - `COLOR_ATTACHMENT1` (`glowTex`, RGBA16F or RGBA8): bright/emissive RGB plus billboard coverage in alpha for the reactive mask (`fb.glowPaint` forwarded to `emit` in `capture()` when `gpuOnly`, so magic bolts, ribbons, sparks, embers, torches, beacons and voxel bursts bloom and bounce light).
  - `COLOR_ATTACHMENT2` (`gNormalTex`, RGBA8): exact world-space normal (`N * 0.5 + 0.5`, including per-pixel water ripples) + material/reflectivity tag in A (`0` sky, `0.04` self-emissive, `0.12` matte, `0.12..0.77` glossy/wet `shin >= 11`, ice, gloss, crystal and the film of rain, `0.88` metal, `1.0` water).
  - `COLOR_ATTACHMENT3` (`motionTex`, RGBA16F or RGBA8): previous-frame UV offset, view-depth change, and validity.
  - `DEPTH_ATTACHMENT` (`sceneDepthTex`, `DEPTH_COMPONENT24`, `NEAREST`).
- **GTAO + Horizon-Visibility SSGI (`AOGI_FS` → `aoGiFbo` at half-res, separable 5-tap depth+normal bilateral blur H+V `AOGI_BLUR_FS`, then joint bilateral 3×3 upsample in `COMP_FS`)**:
  - 3 blue-noise-jittered slices × 4 banded taps per side, snapped to exact full-res `NEAREST` depth texel centers so depth and reconstructed ray match identically.
  - Exact Jimenez 2016 cosine-weighted horizon-arc integral normalized per slice (`cos(n) + n·sin(n)`) with `V = normalize(uEye - P)` and exact G-Buffer normals — flat planes read `1.000` with zero silhouette halos.
  - Horizon-gated SSGI samples mipmapped `uScene` (LOD 0.75) + `uBloom` so campfires, magic bolts, lighthouse walls and foliage bounce soft indirect color without leaking through blockers. Four taps per side, one per distance band (`GI_BANDS`: 0.5–4, 4–14, 14–34, 34–72 world units, jittered within each; steps capped at 96 px), so the near two still feed GTAO (radius 16) and the far two carry a fire's light across a clearing. A second bounce comes from last frame's resolved GI (`uPrevGi`, the history buffer), tinted by the tapped surface's hue and scaled by `GI_BOUNCE` (0.6); it adds roughly 10% and stays stable. Measured at Little Fire's camp at night: GI reaches about 35% of the frame (was 19%) and the pass costs about 0.8 ms more on desktop.
  - **Prefiltered taps**: each GI tap reads the scene mip that matches its footprint (`log2(stepPx) - 1`, 0.75 to 5), so a small bright emitter such as a glowing pickup lights many taps a little instead of one tap fully. Measured beside a cave pickup: 14–33% less grain at the same brightness. The bloom it adds has no mips, so some grain stays round the brightest emitters.
  - **Temporal accumulation** (`AOGI_BLUR_FS`, V pass): history is clipped to the neighbourhood's mean ± 1.5σ of the light (weighted moments from the bilateral taps; AO keeps its min/max box), and blended by how far the pixel moved on screen: 0.94 when still (about 16 frames), 0.76 from 2 px of motion. With the prefiltered taps, grain beside a cave pickup is about half what it was; no ghosting seen while walking.
  - **Disocclusion**: the scene pass ping-pongs two depth textures (`sceneDepthTexs`, swapped in `clear()`), so the resolve reads last frame's depth at the reprojected spot. If it differs from this point's depth as last frame's camera saw it (by more than 3% + 1 unit, fading out by twice that), the history belonged to something that has since moved, such as the hero or a foe, and is dropped. No copy pass and no per-object motion vectors. Measured round the hero just after a walk: 45–68% less leftover error; still frames are unchanged.
- **Motion vectors (`shaders/motion.ts`)**: the scene pass writes a 4th target (`motionTex`, `COLOR_ATTACHMENT3`): per pixel, the uv offset to where it was last frame (rg, ×4 + 0.5) and a mover's own motion along last frame's view axis (b, ÷32 + 0.5); a = 1 where written. The port, grass and sky shaders all write it (sky with a = 0). Vertices are projected now and, minus their motion, with last frame's camera (`uPrev*`, from `prevCamU`), so the static world gets the camera's motion and movers add their own. A mover's motion comes from the game: `Framebuffer3D.beginMotion(key, x, y, z)` / `endMotion()` around its draw (`drawMovingRig(key, …)` in `pixel/rig.ts` does both) tags every tri with how far that object moved since the frame before; it travels to the GPU as the `aVel` port attribute. A mover that skipped a frame, or jumped more than 24 units, gets none. It covers translation only: limb swing and turning still rely on the variance clip and the depth check. The GI resolve reads its history position from this target (and corrects the disocclusion depth by the mover's motion). Little Fire tags the hero, foes, NPCs, penguins and cave bosses. Measured with a foe walking past a still camera: 22% less leftover error than the depth check alone; what remains is lighting lag (the bounce round the foe catching up), not misplaced history. Debug view `14` (Motion) shows it.
- **Temporal AA (`shaders/taa.ts`, the "Temporal AA" setting, `PortPostUniforms.taa`)**: with it on (final view only), each frame's scene is shifted by a sub-pixel Halton (2,3) offset over 8 frames (`uTaaJitter`, NDC, in the port, grass and billboard vertex shaders; the motion vectors stay unjittered). The composite renders into `litFbo` without vignette and grain, and `TAA_FS` blends it into a half-float history (`taaHistFbo[2]`): history is fetched at the motion of the nearest surface in the 3×3 neighbourhood, read with a 5-tap Catmull-Rom, clipped toward the neighbourhood's YCoCg mean ± 1.25σ box, and this frame weighs 10% when still, up to 35% from 8 px of motion. `TAA_FINISH_FS` then adds vignette and grain, or with depth of field on, the dof passes start from the resolve instead of `litTex`. The jitter is set at the end of `present()` for the next frame's scene, and the history resets on resize or when TAA or the view changes. Measured at 233×320 (Duo folded, Crisp off): about 0.4–1 ms of GPU time, against about 5 ms more for Crisp 4×; the tent's edges come out close to Crisp 4×, slightly softer, and a walking hero leaves no visible ghost. On by default on phones (`DEFAULT_ARCADE_FX`); desktop keeps Crisp 4× and TAA off (`DESKTOP_ARCADE_FX`). The harness takes `&taa=1`.
  - **Bent normals**: each slice also integrates the unoccluded direction between its two horizons (Jimenez 2016, `bentAcc`), so the pass knows which way a pixel sees the sky as well as how much of it.
- **GI-lit ambient (`GI_SCENE_GLSL`, `giAmbient`)**: on Balanced and High, whenever the AO/GI pass ran the frame before (`giLitReady`), the scene shaders (`enh-port`, `grass`) take their ambient from last frame's GI buffer (unit 9, reprojected with `prevCamU`) in place of the flat ground-to-sky rig. That buffer holds the sky light, the rig's ground-to-sky ambient seen along the bent normal, tinted by the sky dome in that direction and shadowed by GTAO visibility, plus the bounce. Lighting stays in the scene pass so the game's colour grade still applies; the composite then only darkens with a little AO. Because the scene the pass gathers from is itself GI-lit, light bounces frame to frame and the explicit second bounce is off. Off-screen pixels, water, emissive surfaces and Low quality keep the flat rig. 8-bit GI buffers store `sqrt(x/4)` (`GI_CODEC_GLSL`).
- **SSR (`COMP_FS`)**: traverses a perspective-correct reflected ray through a three-level min/max depth pyramid (2×, 4×, and 8× pixel tiles). The hierarchy skips tiles outside the ray’s depth range and descends to full-resolution depth near a possible hit. Hits use the ripple-perturbed G-Buffer normal and the scene color mip selected by surface gloss. The pass audit reports depth-pyramid time separately.
- **3D Volumetric Fog, Light Shafts & Lighthouse Beam (`VOL_FS` → `volFbo` + 9-tap separable depth-aware Gaussian blur `VOL_BLUR_FS`)**: 6 to 12 IGN-jittered slab-intersected 3D raymarch steps at half-res (`volSteps(mist.amount)`: 6 in thin daytime air, 12 in night or misty-day mist; the jitter and the temporal resolve hide the coarser march) with balanced dusk-to-dawn valley fog (driven by `fb.mist`), interactive wake parting and tangential vortex swirl (`uWakePos[16]` / `uWakeVel[16]`; each ray first keeps only the wakes its ground track passes within reach of, so the wake loop runs per pixel rather than per step, with the same result), shadow-map sampled 3D sun/moon shafts, point-light shadow-map campfire/torch cones, and optional volumetric spotlight cone (`uSpot*`, powering Tideglass's rotating summit lighthouse beam). Exposed in the `rays` debug pass.
- **GPU-Instanced Interactive Grass (`GRASS_VS` / `GRASS_FS`)**: single `drawArraysInstanced` call rendering ~1,500 crossed 4-blade tufts strictly on baked grass cells (`baked.grass > 0`), rebuilt only on cell boundary crossings and animated 100% on GPU by wind waves + `uWakePos[16]`/`uWakeVel[16]`. Instance kind (`aInstPrm.z`): 0 meadow, 1 riverbank reed, 2 tall grass. Little Fire places a tuft every 10 units, and tall-grass patches (4 tufts per cell, wider blades about 2.6× a meadow tuft, chest to head height on the hero) where a value noise (~55-unit features) passes 0.64 on meadow, away from the camp. Tall blades within `uFocus.z` of `uFocus.xy` (`fb.gpuGrassFocus`, the hero, 20 units) are pressed down to meadow height so the hero stays in view. Balanced draws the first half of the list, so the list is ordered tall grass and every other tuft first. Measured: 480 → 1,465 tufts cost about 0.02 ms of scene time on this Mac.
- **Temporal Reprojection & Perf Pass**: double-buffered history FBOs (`aoGiHistFbo[2]` at full resolution `size.w × size.h`, `volHistFbo[2]` at half resolution) with golden-ratio R1 frame jitter + world-space camera reprojection + neighborhood min/max clamping inside `AOGI_BLUR_FS`/`VOL_BLUR_FS` V passes (`AOGI_FS` runs 3×3 taps at full res, `VOL_FS` runs 6–12 steps at half res); static terrain VBO residency (`fb.gpuStatic` + `resetStatic()`) for Little Fire land & Tideglass mountain chunks; 120 Hz ProMotion sub-frame camera interpolation (`draw(alpha)`); cached WebGL2 uniform locations (`uCache`) + static uniform name tables; zero-alloc `PortTri`/`LitRGB` recording pool in `Framebuffer3D`; grade LUT upload dirty-check; skip `generateMipmap` on `Low` quality.
- **Water foam (`comp.ts`, `PortPostUniforms.foam`, `fb.waterFoam`)**: games opt in (Little Fire does; Tideglass doesn't). On water pixels (material 1.0) the composite takes 16 golden-angle taps reaching about 12 world units and finds the nearest non-water surface near the water's height (up to 12 units above): banks, rocks, posts, legs. A bank lip above the water hides the real waterline from the high camera, so the reach is measured as horizontal distance minus the lip's height. Foam fades with that distance, laps in moving bands and breaks up with drifting noise, plus sparse streaks on open water; its colour follows the lit water's brightness, so it stays grey at night. Little Fire leaves its old per-tile foam out on the GPU path. Pass-audit mute bit 64. About 0.06 ms at 932×1280 with the river on a fifth of the screen.
- **Little Fire shoreline (`passes/terrain.ts`, GPU static path)**: the ground is one continuous surface, riverbed included (it dips to about −7 mid-river), and the flat water plane reaches one cell under each bank. The depth test cuts the shoreline where the ground crosses water level, so it runs diagonally through the triangles instead of following whole cells, and there are no vertical earth skirts. The CPU path still classifies whole cells.
- **Quality tiers (`arcadeFx().quality`)**: `low` (direct + shadows + bloom), `balanced` (+ GTAO + SSR + half instanced grass), `high` (+ SSGI + 3D volumetric fog/beams + full instanced grass).
- **Shadow & buffer fixes**: 1024×1024 directional sun shadow map centered on the camera's ground look-at focus with `half = 320` (full-screen shadow coverage to the top horizon with texel-grid snapping); spherical inner exclusion (`r < 14`) in `PT_SHADOW_FS` removes campfire near-plane star artifacts; lit triangles the camera culls (facing away or off screen) go to `fb.casterPos` and are drawn into the shadow maps only; the point-light atlas (`shaders/pt-shadow.ts`) holds five 256×256 faces (four sides and down) for up to three lights, one/two/three by quality tier, chosen by the game with `RigPointLight.shadow` (default: the first light), and games share light slots through `pixel/light-budget.ts` so lights fade rather than pop; `DEPTH_COMPONENT24` shadow renderbuffers; `clearBufferfv` per MRT attachment; `blendFuncSeparate` + 2-attachment drawBuffers for billboards so fog wisps never erode `sceneTex.a` or overwrite `gNormalTex`; explicit texture-unit unbind after `present()`; 3D GPU sparks/fireflies/leaves and dense interactive meadow grass tufts (`wake.bendAt`) in little-fire.
- **Faint-light buffers and pass strengths**: the volumetric fog buffers and the GTAO/SSGI buffers are half-float (`RGBA16F`) where the device can render to them (probed once, `canHalfFloat`); else 8-bit, with the fog's scatter and the GI bounce stored ×4 (`uVolEnc`, `uGiEnc`; the composite divides it back out) so faint mist and bounce keep their gradations. Games tune the passes per frame: `fb.mist.volAmount` / `.volTop` (the volumetric layer's own amount and top, where it should differ from the per-surface mist; default the same), `fb.mist.haze` (daytime haze floor, default 0.2), `.density`, `.shafts` (sun/moon) and `.glow` (point lights), all default 1; `fb.giGain` (GI bounce, default 1) and `fb.bloomWide` (a quarter-res second blur of the bloom for a soft halo, default 0). Bloom is dimmed by the fog's transmittance so lights fade into mist. The fog march takes 6 to 12 steps (High only). Measured by the fog pass's own GPU timer at 880×640: about half its time on a clear day (0.53 → 0.25 ms) and on a misty one (0.74 → 0.36 ms, from the wake culling alone), with the same contribution to the frame.
- **Depth of field (close-ups only, `shaders/dof.ts`)**: a game sets `fb.focus = { dist, amount }` (view distance kept sharp, 0–1 strength) for a frame. The composite then writes the fully lit frame (AO, SSR, GI, fog, bloom) to `litTex` without vignette or grain; a half-res separable 9-tap Gaussian blurs it, each tap weighted by its own blur amount so only out-of-focus pixels gather from each other (no halo from the sharp subject); the final pass mixes sharp toward soft by depth (at most two thirds), shaped like tilt-shift (a band round the subject sharp, the near ground and the far world soft), lets a blurred object close to the camera spill over sharper pixels behind it (the final pass takes the strongest near blur among nearer neighbours on two rings), lifts the colour slightly, then adds the vignette and grain (`POST_FINISH_GLSL`, shared with the composite). Off (`amount` 0) the composite draws straight to the screen as before. Little Fire turns it on with the GEAR, trade and cozy-fire shots.
- **Sky and reflections**: the enhanced sky and the composite share `SKY_DOME_GLSL` (`sky.ts`): a top-to-horizon gradient by elevation, scattering added over the game's colours (a forward glow round the sun or moon that widens and warms as it nears the horizon, and a warm horizon band at dawn and dusk strongest toward the sun; cool and dimmer for the moon), night stars fixed to directions (they stay put as the camera turns and show in reflections), and fbm clouds on a deck above the world, lit warm from below at sunset, with cover from `PortSkyUniforms.clouds` (`fb.skyClouds`, 0 clear by default). A reflection ray that leaves the screen or fades at its edge blends to that sky in its direction, so water mirrors the sky and clouds from any camera; a frame without a sky pass keeps the old fade to nothing. A screen-space hit only counts where the surface is near the ray in world space (a ray climbing over the far bank passes behind it without touching it). Open water's Fresnel floor is 0.5 (wet ground keeps 0.28).
- **Blue-noise offsets (`shaders/noise.ts`)**: GTAO/SSGI (slice angle and step offset, one channel each), the fog march start and the SSR march start read a 64×64 two-channel blue-noise texture (`blue-noise.ts`, generated by `node scripts/gen-blue-noise.mjs`, void-and-cluster) bound on texture unit 7 for the whole frame, in place of interleaved gradient noise. The temporal passes add the golden-ratio frame offset (`fract(n + uJitter)`). Measured in the harness while the camera moves (paused frames were already clean): about 10% less grain in GI and fog, 3% in AO, none in SSR.
- **Pass audit (harness)**: `setAudit(on, mute)` cuts the frame's GPU timer into one query per pass (`passMs()` returns their averages; `gpuMs()` is then their sum), and `mute` bits switch a pass's contribution off (1 AO, 2 GI, 4 SSR, 8 bloom, 16 fog through the composite's `uMute`; 32 depth of field). Off, nothing changes. See the Pass audit card in `docs/arcade-play.md`.
- **G-Buffer & pass isolation (`uDebugView`)**: the index order is fixed (append only); menus show the views grouped through `DEBUG3D_GROUPS` (Output, Surfaces, Lighting, Effects, Overlays). `0` final · `1` lit scene · `2` linear depth · `3` world normals · `4` GTAO · `5` SSGI · `6` SSR · `7` blurred bloom · `8` god-rays · `9` shadow visibility · `11` wakes (the fog's wake parting painted on the ground: cyan where still marks such as fires and trail marks clear it, amber under moving wakes, white at their swirl rims) · `12` albedo (the tri shaders' raw base colour, unlit and ungraded) · `13` bent normals (the AO/GI pass writes its bent normal in place of light; the history resets on entering or leaving it, and the scene keeps the flat rig meanwhile) · `14` motion (grey where still, red/green by screen offset, blue for a mover's motion along the view). The tri shaders only see `9` and `12`; every other view reaches them as `0`. `10` is never sent: the acoustics view shows the lit scene. Little Fire moves the hero and foes by position (`vx`/`vy` stay 0), so its renderer derives their wake velocity from the distance moved since the last wake step, and drops still trail marks behind them (`WakeField.trail`: the hero every 18 units, foes every 22, lighter and shorter); clearings go to the shaders freshest first, 16 at most. Caverns step the same wakes (without the camp fires' static clearings or footprints) and pass them to the cave haze; the wakes restart on the way in or out, since the two use different coordinates.
- Driven by `PortPostUniforms.debug` ← `arcadeFx().debug3d`
  (`shared/arcade/pixel/fx-settings.ts`, `DEBUG3D_VIEWS`).
- Surfaces: desktop Visual effects popover + the performance panel's pass row,
  phone dedicated **G-Buffer & render passes** toolbar menu (`ICON_LAYERS`, separate from Visual effects),
  harness `?debug3d=<view>` URL param + Pass dropdown in the toolbar FX row.
- Performance overlay: a tab on the left edge shows the frame rate and slides
  out a panel. `src/components/arcade/perf-overlay.ts` is the one DOM
  implementation (`PixelScreen`, `run-game.ts`, `gpu-arcade-standalone`);
  `shared/arcade/pixel/profiler-hud.ts` measures and draws. FPS and the strip
  are the time between presented frames, `DRAW` is CPU render time. GPU-rendered 3D frames
  add GL draw calls (`PortRenderer.drawCalls()`), verts, hardware GPU time
  (`EXT_disjoint_timer_query_webgl2`, or `GL:X.XMS` submit+blit where timer
  queries are absent) and the render-pass row; census via `gpuRenderStats()`.
  Enabled by `arcadeFx().perfOverlay`; `perfOpen` remembers the panel. Harness:
  `?hud=1` + Perf checkbox.
