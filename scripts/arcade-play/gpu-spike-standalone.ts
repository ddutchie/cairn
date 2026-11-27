/**
 * GPU spike standalone (phone WebView bundle): the static camp plus a mage
 * circling the fire, lit in-shader, redrawn every animation frame with a
 * frame-time readout. No harness chrome, no CPU reference — the Duo screen
 * IS the blind test, and the ms number is the streaming-upload cost.
 */

import { bakeShaderSoup, bakeWalkerSoup, drawCpuReference } from "@cairn/shared/arcade/gpu/bake";
import { buildSpikeScene } from "@cairn/shared/arcade/gpu/scene";
import { drawSoup, litRigFromScene, makeLitRenderer, spikeProgram } from "@cairn/shared/arcade/gpu/shaders";

void drawCpuReference;
void drawSoup;
void spikeProgram;

const scene = buildSpikeScene();
const { W, H } = scene;
const staticSoup = bakeShaderSoup(scene);
const rig = litRigFromScene(scene);
const cam = scene.cam;
const camU = {
  eye: [cam.ex, cam.ey, cam.ez] as [number, number, number],
  right: [cam.rx, cam.ry, cam.rz] as [number, number, number],
  up: [cam.ux, cam.uy, cam.uz] as [number, number, number],
  fwd: [cam.fx, cam.fy, cam.fz] as [number, number, number],
  focal: cam.focal, hw: cam.hw, hh: cam.hh, near: cam.near, far: cam.far,
};
const bg: [number, number, number] = [scene.fogR, scene.fogG, scene.fogB];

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
canvas.width = W; canvas.height = H;
canvas.style.cssText = `width:100%;image-rendering:pixelated;display:block;aspect-ratio:${W}/${H}`;
document.body.appendChild(canvas);
const stats = document.createElement("div");
stats.style.cssText = "padding:8px";
document.body.appendChild(stats);

const gl = canvas.getContext("webgl2", { antialias: false });
if (!gl) {
  stats.textContent = "no webgl2 on this device";
} else {
  const ren = makeLitRenderer(gl, camU, rig, bg);
  let ema = 0;
  let frames = 0;
  let t = 0;
  const frame = () => {
    const t0 = performance.now();
    const walk = bakeWalkerSoup(scene, t);
    ren.clear();
    ren.upload(staticSoup);
    ren.draw(staticSoup.triCount);
    ren.upload(walk);
    ren.draw(walk.triCount);
    const dt = performance.now() - t0;
    ema = frames === 0 ? dt : ema * 0.95 + dt * 0.05;
    frames++;
    t++;
    if (frames % 30 === 0) {
      stats.textContent =
        `gpu-spike ${W}×${H} · static ${staticSoup.triCount} + walker ${walk.triCount} tris · ` +
        `frame ${ema.toFixed(2)} ms (bake + upload + 2 draws, device GPU)`;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
