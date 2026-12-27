# GPU rendering plan

## Verdict up front

Yes, moving 3D to the GPU would fix the heat: it takes the night-8 frame from
~30ms of Hermes interpreter time to ~3ms of CPU (sim + pose + cull + uniforms)
plus GPU fill the A19 does in its sleep. Every CPU-side optimization so far is
±10%; this is the 10×. It is also weeks of work and costs us pixel determinism,
so the plan below is phased with a spike first and a kill criterion.

## Where the heat actually is

Night-8 little-fire, jitless (Hermes-like): ~30ms/frame.

| Stage | ms | Runs on | Moves to GPU? |
|---|---|---|---|
| Sim (AI, waves, particles) | 0.3 | CPU (must stay) | No |
| Pose + part transforms | 0.1 | CPU (must stay) | No |
| 3D setup: projection, per-tri N·L (8 lights), mist, grade | ~15 | CPU interpreter | **Yes — the prize** |
| Raster fill (48k px, overdraw, zbuf) | ~8.5 | CPU interpreter | **Yes — the prize** |
| Post (bloom blur, vignette, grain) | ~2.5 | CPU → Skia (in flight) | Yes, separate track |
| Blit + 232 2D overlay calls | ~1–2 (Skia) | Already GPU | Already there |

The CPU melts because the interpreter rasterizes. The GPU melts nothing because
a 48k-pixel forward scene is trivially small for it.

## Why forward, and why not deferred

Our engine is forward (per-tri N·L inline, no G-buffer) and that stays correct:
deferred shades per-pixel (48k × 8 lights = 384k evals) vs our per-tri
(~8k × 8 = 64k). Deferred wins with hundreds of lights; we have 8. The GPU
renderer is a forward renderer with the same 8-light rig, same LDR painter
look — new execution target, not a new lighting model.

## The hard parts (read before scoping)

1. **Look parity.** Grade curves, mist, Bayer dither, stipple, sway, glow —
   all reimplemented in shaders. Eyeball iteration on device, not unit tests.
2. **Determinism lost.** GPU float ≠ CPU float, different edge rules. The
   buf32-compare workflow dies; replaced by golden screenshots with tolerance
   (SSIM / small per-pixel epsilon) on the Duo.
3. **Harness parity.** The harness is Canvas2D. If the phone goes GPU and the
   harness stays CPU, the dev loop (verify look + numbers in harness) breaks
   for look. The harness needs a WebGL target rendering the same shaders.
4. **Two renderers to maintain** during migration (per-game opt-in, CPU stays
   default until a game passes parity).
5. **No depth in Skia canvas.** Batching CPU-built vertex buffers into
   `drawVertices` was considered and rejected: no z-buffer means a full
   painter's sort (~8k tris/frame in the interpreter ≈ 2–4ms) that eats the win.

## Phases

**Phase 0 — finish the in-flight work (now).** GPU post on mobile (Skia blur /
gradient / grain tile, CPU fallback), 30 fps stopgap toggle, mid-tier light
culling. Gets ~15% + a heat escape hatch with zero feel risk.

**Phase 1 — Spike (timebox: days, kill criterion below).** One static little-fire
camp scene (tent, fire, trees, terrain patch) in three.js on expo-gl (phone) +
three.js WebGL (harness/desktop), custom ShaderMaterials replicating the LDR
look (flat N·L, fog, grade, mist). No gameplay, no rigs, no post. Success =
side-by-side with the CPU frame and a blind comparison Gerard can't call.
Kill criterion: if the spike can't match the firelit look in the timebox, stop —
the look is the product.

**Status 2026-11-27:** scaffold live in `shared/arcade/gpu/` (scene/bake/
shaders/compare + README) with harness `?g=gpu-spike` (CPU reference vs
WebGL2 soup + diff heatmap). First measurement: mean abs err 0.12 luma, p95
0.33, >4 luma 0.23% — projection/depth story holds. Raw WebGL2 instead of
three.js, phone via WebView instead of expo-gl, lighting baked instead of
uniformed (see README for why). Next: Gerard's blind comparison, then shader
`litAt` + WebView-on-Duo. Update 2026-11-27: in-shader lighting measures mean
0.03 luma in the harness — the remaining risk is the device GPU, not the math.
Update 2026-11-28: dynamic spike (orbiting mage, streaming upload) holds 0.02
luma rolling in the harness; Duo page animates the same walker with a live
frame-ms readout.

**Phase 2 — Shared GPU scene library.** Chunked static geometry (one upload per
world version), dynamic rig path (CPU pose → small streaming vertex buffers;
no GPU skinning needed — pose math is 0.05ms), 8-light rig as uniforms, post
shader (grade + bloom + vignette + grain in one pass). Lives next to
`raster3d.ts`, same data in (Mesh3D, LightRig), new target out.

**Phase 3 — little-fire port.** Terrain chunks, forest, rigs, particles-as-points,
2D overlay composite (render 3D to texture → Skia/canvas draws it → 2D on top,
same order as today). Parity gate: golden screenshots within epsilon on Duo +
stress numbers showing CPU ≤5ms.

**Phase 4 — Rollout.** powder-run, tideglass, wayfinder (all raster3d users),
one per change. 2D games untouched (already GPU). CPU rasterizer stays as the
harness reference until every game passes, then retires to test-only.

**Phase 5 — Retire.** Remove the CPU 3D path from the apps (keep for bench
regressions if cheap). Revisit 120 Hz.

## Heat math (why this fixes it and nothing else does)

- Today: ~30ms interpreter/frame = ~1.8 cores' worth of sustained CPU → pegged,
  throttling, hot.
- After Phase 3: ~3ms CPU + ~1ms GPU/frame. The CPU sleeps 80% of the frame;
  the GPU does what mobile GPUs are 10–50× more efficient per pixel at.
- Everything in `docs/arcade-performance.md` combined is ±15%. This is the
  only entry that changes the order of magnitude.

## Recommendation

Do Phase 0 (in flight), then the Phase 1 spike before committing to anything.
Do not start Phase 2 on estimates — start it on a screenshot Gerard can't
distinguish from the CPU renderer.
