/**
 * GPU spike standalone (phone WebView bundle): the static camp plus a mage
 * circling the fire, lit in-shader, redrawn every animation frame with a
 * frame-time readout. No harness chrome, no CPU reference — the Duo screen
 * IS the blind test, and the ms number is the streaming-upload cost.
 *
 * The framebuffer aspect follows the viewport (fold/unfold widens the
 * frustum like the games; the world camera never moves), so unfolding
 * reframes instead of zooming. Rebuilds are debounced and cost milliseconds.
 */

import { bakeShaderSoup, bakeWalkerSoup } from "@cairn/shared/arcade/gpu/bake";
import { buildSpikeSceneWH } from "@cairn/shared/arcade/gpu/scene";
import { litRigFromScene, makeLitRenderer } from "@cairn/shared/arcade/gpu/shaders";

const BASE_W = 240;

document.title = "gpu-spike";
document.body.style.margin = "0";
document.body.style.background = "#10162c";
document.body.style.color = "#c7d0e6";
document.body.style.font = "12px ui-monospace, monospace";
document.body.style.minHeight = "100dvh";
document.body.style.display = "flex";
document.body.style.flexDirection = "column";
document.body.style.justifyContent = "center";

const canvas = document.createElement("canvas");
canvas.style.cssText = "width:100%;image-rendering:pixelated;display:block";
document.body.appendChild(canvas);
const stats = document.createElement("div");
stats.style.cssText = "position:fixed;top:8px;left:8px;max-width:92vw;background:rgba(6,10,24,0.55);padding:4px 8px;border-radius:6px;pointer-events:none;white-space:pre-wrap";
document.body.appendChild(stats);

const gl = canvas.getContext("webgl2", { antialias: false });
if (!gl) {
  stats.textContent = "no webgl2 on this device";
} else {
  // Aspect-matched framebuffer: H follows the viewport at fixed W.
  let W = BASE_W, H = 320;
  let scene = buildSpikeSceneWH(W, H);
  let staticSoup = bakeShaderSoup(scene);
  let rig = litRigFromScene(scene);
  const camU = () => {
    const cam = scene.cam;
    return {
      eye: [cam.ex, cam.ey, cam.ez] as [number, number, number],
      right: [cam.rx, cam.ry, cam.rz] as [number, number, number],
      up: [cam.ux, cam.uy, cam.uz] as [number, number, number],
      fwd: [cam.fx, cam.fy, cam.fz] as [number, number, number],
      focal: cam.focal, hw: cam.hw, hh: cam.hh, near: cam.near, far: cam.far,
    };
  };
  const bg = (): [number, number, number] => [scene.fogR, scene.fogG, scene.fogB];
  let ren = makeLitRenderer(gl, camU(), rig, bg());
  ren.setSize(W, H);
  ren.uploadStatic("spike-v1", staticSoup);
  const viewDims = (): { vw: number; vh: number } => {
    // Native-driven size wins (injected by the screen from the container's
    // onLayout, like the games); otherwise fall back to the viewport.
    const injected = (window as unknown as { __spikeViewport?: { w: number; h: number } }).__spikeViewport;
    return { vw: injected?.w ?? window.innerWidth, vh: injected?.h ?? window.innerHeight };
  };
  const fit = () => {
    const { vw, vh } = viewDims();
    const aspect = vw / Math.max(1, vh);
    const h = Math.min(400, Math.max(160, Math.round(BASE_W / aspect)));
    if (h === H) return;
    H = h;
    scene = buildSpikeSceneWH(W, H);
    staticSoup = bakeShaderSoup(scene);
    rig = litRigFromScene(scene);
    ren = makeLitRenderer(gl, camU(), rig, bg());
    ren.setSize(W, H);
    ren.uploadStatic("spike-v1", staticSoup);
    canvas.width = W; canvas.height = H;
    canvas.style.aspectRatio = `${W}/${H}`;
  };
  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(fit, 200);
  });
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(fit, 200);
    });
  }
  canvas.width = W; canvas.height = H;
  canvas.style.aspectRatio = `${W}/${H}`;
  fit();

  let ema = 0;
  let frames = 0;
  let t = 0;
  const frame = () => {
    const t0 = performance.now();
    const walk = bakeWalkerSoup(scene, t);
    ren.clear();
    ren.uploadStatic("spike-v1", staticSoup);
    ren.drawStatic();
    ren.upload(walk);
    ren.draw(walk.triCount);
    const dt = performance.now() - t0;
    ema = frames === 0 ? dt : ema * 0.95 + dt * 0.05;
    frames++;
    t++;
    // Belt and braces: re-check the fit periodically so a missed/late resize
    // event (fold mid-animation reporting stale sizes) still converges.
    if (frames % 30 === 1) fit();
    if (frames % 30 === 0) {
      const { vw, vh } = viewDims();
      stats.textContent =
        `gpu-spike ${W}×${H} · static ${staticSoup.triCount} + walker ${walk.triCount} tris · ` +
        `frame ${ema.toFixed(2)} ms (bake + upload + 2 draws, device GPU)\n` +
        `view ${Math.round(vw)}×${Math.round(vh)} · db ${gl.drawingBufferWidth}×${gl.drawingBufferHeight}`;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
