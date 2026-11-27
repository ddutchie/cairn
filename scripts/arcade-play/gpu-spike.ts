/**
 * GPU spike harness page (`?g=gpu-spike`): CPU reference (left) vs WebGL2
 * soup (right), same static camp scene, with the diff readout underneath.
 * Refresh after edits; poke via `window.spike`.
 */

import { bakeScene, drawCpuReference } from "@cairn/shared/arcade/gpu/bake";
import { buildSpikeScene } from "@cairn/shared/arcade/gpu/scene";
import { diffCpuGpu } from "@cairn/shared/arcade/gpu/compare";
import { drawSoup, readSoupPixels, spikeProgram } from "@cairn/shared/arcade/gpu/shaders";

const scene = buildSpikeScene();
const { W, H } = scene;

document.title = "gpu-spike";
const ms = document.getElementById("ms")!;
const home = document.getElementById("home") as HTMLAnchorElement;
home.hidden = false;

const wrap = document.createElement("div");
wrap.style.cssText = "display:flex;gap:8px;align-items:flex-start";
const cpuCanvas = document.createElement("canvas");
const gpuCanvas = document.createElement("canvas");
for (const c of [cpuCanvas, gpuCanvas]) {
  c.width = W; c.height = H;
  c.style.width = W * 2 + "px"; c.style.height = H * 2 + "px";
  wrap.appendChild(c);
}
document.body.appendChild(wrap);
const stats = document.createElement("pre");
document.body.appendChild(stats);

// CPU reference through the real drawMesh path.
const t0 = performance.now();
const fb = drawCpuReference(scene);
const cpuMs = performance.now() - t0;
const ctx = cpuCanvas.getContext("2d")!;
ctx.putImageData(new ImageData(new Uint8ClampedArray(fb.rgba), W, H), 0, 0);

// GPU soup through raw WebGL2.
const gl = gpuCanvas.getContext("webgl2", { antialias: false });
if (!gl) {
  stats.textContent = "no webgl2 in this browser";
} else {
  const soup = bakeScene(scene);
  const prog = spikeProgram(gl);
  const cam = scene.cam;
  const t1 = performance.now();
  drawSoup(gl, prog, {
    eye: [cam.ex, cam.ey, cam.ez],
    right: [cam.rx, cam.ry, cam.rz],
    up: [cam.ux, cam.uy, cam.uz],
    fwd: [cam.fx, cam.fy, cam.fz],
    focal: cam.focal, hw: cam.hw, hh: cam.hh, near: cam.near, far: cam.far,
  }, soup.pos, soup.col, [scene.fogR, scene.fogG, scene.fogB]);
  const gpuMs = performance.now() - t1;
  const px = readSoupPixels(gl, W, H);
  const gctx = gpuCanvas.getContext("2d");
  // Note: getContext("2d") on a webgl canvas returns null; blit via putImageData
  // on a scratch canvas instead.
  const scratch = document.createElement("canvas");
  scratch.width = W; scratch.height = H;
  scratch.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(px), W, H), 0, 0);
  void gctx;
  // Swap the WebGL canvas for the read-back image so both sides screenshot identically.
  scratch.style.cssText = gpuCanvas.style.cssText;
  wrap.replaceChild(scratch, gpuCanvas);

  // Error heatmap: black = match, red = off. Edge-only red is the expected
  // raster-rule epsilon; filled red regions are real projection/depth bugs.
  const heat = document.createElement("canvas");
  heat.width = W; heat.height = H;
  heat.style.cssText = scratch.style.cssText;
  const hctx = heat.getContext("2d")!;
  const himg = hctx.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const p = fb.buf32[i];
      const o = i * 4;
      const err = (Math.abs((p & 255) - px[o]) + Math.abs(((p >> 8) & 255) - px[o + 1]) + Math.abs(((p >> 16) & 255) - px[o + 2])) / 3;
      const v = Math.min(255, Math.round(err * 12));
      himg.data[o] = v; himg.data[o + 1] = 0; himg.data[o + 2] = 0; himg.data[o + 3] = 255;
    }
  }
  hctx.putImageData(himg, 0, 0);
  const heatLabel = document.createElement("div");
  heatLabel.textContent = "diff ×12 red";
  const heatWrap = document.createElement("div");
  heatWrap.append(heat, heatLabel);
  wrap.appendChild(heatWrap);

  const d = diffCpuGpu(fb.buf32, px, W, H);
  ms.textContent = `gpu-spike ${W}×${H} ${soup.triCount} tris (+${soup.droppedSlivers} slivers dropped)`;
  stats.textContent =
    `cpu drawMesh: ${cpuMs.toFixed(1)} ms (interpreter-predictive, Chrome JIT)\n` +
    `gpu drawSoup: ${gpuMs.toFixed(1)} ms (upload + 1 draw call)\n` +
    `mean abs err: ${d.meanAbs.toFixed(3)} luma · p95: ${d.p95.toFixed(2)} · >4 luma: ${d.pctGt4.toFixed(2)}%\n` +
    `worst pixel: (${d.worst.x}, ${d.worst.y}) err ${d.worst.err.toFixed(1)}`;
  (window as any).spike = { scene, soup, diff: d, cpuMs, gpuMs };
}
