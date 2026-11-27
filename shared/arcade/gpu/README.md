# GPU spike (Phase 1, in progress)

Side-by-side look comparison for `docs/plans/gpu-rendering.md`: one static
little-fire camp (tent, lit fire pit, 3 trees, terrain patch) drawn by the
real CPU `drawMesh` path (left) and by raw WebGL2 from a baked triangle soup
(right), with a diff readout.

```bash
npm run arcade:play
# http://localhost:4179/?g=gpu-spike
```

## What the spike isolates

Colours are baked on the CPU with `Framebuffer3D.litAt` + the exact fog mix,
so the GPU side does **projection + fill + depth only**. Any diff is
projection math, edge rules, depth mapping or float precision — the risks
Phase 1 exists to quantify. Lighting-in-shader, grade LUT, mist, glow, sway
and backface-culling parity are explicitly out of the spike (see deltas).

## Files

| File | Role |
|---|---|
| `shared/arcade/gpu/scene.ts` | Static camp from real game meshes + night rig + fog |
| `shared/arcade/gpu/bake.ts` | Mesh → world-space soup with baked colours; CPU reference |
| `shared/arcade/gpu/shaders.ts` | Raw WebGL2 pinhole projection + 1/z depth, no three.js |
| `shared/arcade/gpu/compare.ts` | mean/p95/>4-luma diff, CPU buf32 vs GPU pixels |
| `scripts/arcade-play/gpu-spike.ts` | Harness page: two canvases + stats, `window.spike` |

## Deliberate deviations from the plan

- **Raw WebGL2, not three.js.** The look replication is custom shaders
  anyway; three.js buys a scene graph a static spike doesn't need. Same
  shaders run in the harness and (next) on the phone, which is what the
  kill criterion needs.
- **Phone via WebView, not expo-gl.** `react-native-webview` is already
  installed; it runs the same WebGL on the device GPU with zero native
  changes. expo-gl would need a native module + prebuild for a look check.
- **Lighting baked, not uniformed.** Per-tri N·L on the CPU is the heat, but
  transcribing `litAt` to GLSL is low-risk; projection/depth/edge parity is
  the unknown. Shader lighting is the first Phase 2 step if the spike passes.

## Known spike deltas (CPU ref and GPU both exclude these)

Grade LUT, height mist, glow buffer, wind sway, stipple, LOD, far/mid point-
light tiers (bake always evaluates all 8 — the spike camera keeps every tri
near). The reference and the soup agree on all of these by construction.

## Reading the result

- Mean < 0.5 luma, errors on triangle edges only → projection story holds;
  proceed to shader lighting + WebView-on-Duo.
- Blotches or a high worst-pixel off-edge → stop and debug before Phase 2.
- Kill criterion (plan): blind comparison Gerard can't call. The diff number
  informs it; his eyes decide it.

## Measured 2026-11-27 (SwiftShader WebGL2, static camp, 685 tris)

mean abs err **0.12 luma** · p95 0.33 · >4 luma **0.23%** of pixels ·
worst pixel a single 1px tent-door edge (119 luma, edge-rule class).
Heatmap is edge-only dots, no filled regions. Projection/depth story holds.

Update — in-shader `litAt` + fog (third harness panel: lighting evaluated
from tri centroids with a flat varying) measures mean **0.03 luma** · p95
0.00 · >4 luma 0.15%: closer than baked, because baked rounds twice (Uint8
tile, then framebuffer) while the shader rounds once. f32-vs-f64 is invisible
at 8-bit output. Worst pixel is the same tent-door edge. Projection, depth
*and* lighting stories hold; the remaining risk is the device GPU, not math.

Update 2026-11-28 — dynamic (mage orbiting the fire: pose swap + rigid
transform per tick, rebaked + re-uploaded every frame, static camp resident):
rolling diff mean **0.02 luma** in the harness. The streaming pattern —
persistent buffers, uniforms set once, per-frame upload + draw — matches at
the same epsilon as static geometry. (The spike re-uploads static each frame
too — honest worst-case; Phase 2 keeps static resident.)

On-device (Duo, Release, `expo run:ios`): **drawLitSoup 0.03–0.23 ms/frame**
for 685 static tris vs ~30 ms CPU interpreter frame on night 8 — three
orders of magnitude of headroom on raw raster cost. Look verdict: Gerard's
call (pending).

Two real bugs found and fixed on the way there (both would have hidden
behind a looser metric):

1. Clip-space `w`: `vec4(cx*z, cy*z, …)` put every NDC.x off-screen (mean
   err 34). Correct is `vec4(cx, cy, ndcZ*z, z)` — divide by w=z recovers
   the pinhole, and interpolation stays perspective-correct.
2. Degenerate slivers: the CPU fast path drops screen-space area > −0.25
   (comb-like sky gaps at grazing ground edges); the spike bake mirrors
   the rule, which took the mean from 0.53 → 0.12.
