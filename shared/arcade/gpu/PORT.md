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
  - `mean abs err`: **0.110 luma**
  - `p95`: **0.00 luma**
  - `>4 luma`: **0.47%** (1px silhouette/seam tie-breaking only; sky is 0.00)
- **GPU port draw time (SwiftShader):** ~2.1 ms.
- **Root causes resolved:**
  1. Replaced grade 2D texture sampling with `uGradeR/G/B[512]` uniform arrays.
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
