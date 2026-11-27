/**
 * GPU spike harness page (`?g=gpu-spike`): CPU reference vs WebGL2 baked
 * soup vs WebGL2 shader-lit soup, same static camp scene, with diffs.
 * Refresh after edits; poke via `window.spike`.
 */

import { bakeScene, bakeShaderSoup, drawCpuReference } from "@cairn/shared/arcade/gpu/bake";
import { buildSpikeScene } from "@cairn/shared/arcade/gpu/scene";
import { diffCpuGpu } from "@cairn/shared/arcade/gpu/compare";
import {
  drawLitSoup,
  drawSoup,
  readSoupPixels,
  spikeProgram,
  type LitRig,
} from "@cairn/shared/arcade/gpu/shaders";

const scene = buildSpikeScene();
const { W, H } = scene;

document.title = "gpu-spike";
const ms = document.getElementById("ms")!;
const home = document.getElementById("home") as HTMLAnchorElement;
home.hidden = false;

const wrap = document.createElement("div");
wrap.style.cssText = "display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap";
const cpuCanvas = document.createElement("canvas");
const gpuCanvas = document.createElement("canvas");
const litCanvas = document.createElement("canvas");
for (const c of [cpuCanvas, gpuCanvas, litCanvas]) {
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

const cam = scene.cam;
const camU = {
  eye: [cam.ex, cam.ey, cam.ez] as [number, number, number],
  right: [cam.rx, cam.ry, cam.rz] as [number, number, number],
  up: [cam.ux, cam.uy, cam.uz] as [number, number, number],
  fwd: [cam.fx, cam.fy, cam.fz] as [number, number, number],
  focal: cam.focal, hw: cam.hw, hh: cam.hh, near: cam.near, far: cam.far,
};
const bg: [number, number, number] = [scene.fogR, scene.fogG, scene.fogB];

// Read-back helper: swap the WebGL canvas for a 2D image so all panels
// screenshot identically.
const blit = (gl: WebGL2RenderingContext, px: Uint8Array, live: HTMLCanvasElement): void => {
  const scratch = document.createElement("canvas");
  scratch.width = W; scratch.height = H;
  scratch.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(px), W, H), 0, 0);
  scratch.style.cssText = live.style.cssText;
  wrap.replaceChild(scratch, live);
};

const gl = gpuCanvas.getContext("webgl2", { antialias: false });
const gl2 = litCanvas.getContext("webgl2", { antialias: false });
if (!gl || !gl2) {
  stats.textContent = "no webgl2 in this browser";
} else {
  // Panel 2: baked colours (projection + depth story, proven).
  const soup = bakeScene(scene);
  const t1 = performance.now();
  drawSoup(gl, spikeProgram(gl, false), camU, soup.pos, soup.col, bg);
  const gpuMs = performance.now() - t1;
  const px = readSoupPixels(gl, W, H);
  blit(gl, px, gpuCanvas);
  const d = diffCpuGpu(fb.buf32, px, W, H);

  // Panel 3: shader lighting (the Phase 2 risk: litAt + fog in GLSL).
  const lit = bakeShaderSoup(scene);
  const rig: LitRig = {
    ambient: [scene.rig.ambientR, scene.rig.ambientG, scene.rig.ambientB],
    ground: [
      scene.rig.groundR ?? scene.rig.ambientR,
      scene.rig.groundG ?? scene.rig.ambientG,
      scene.rig.groundB ?? scene.rig.ambientB,
    ],
    sunDir: [scene.rig.sunDirX, scene.rig.sunDirY, scene.rig.sunDirZ],
    sunCol: [scene.rig.sunR, scene.rig.sunG, scene.rig.sunB],
    hasFill: scene.rig.fillDirX !== undefined && scene.rig.fillR !== undefined ? 1 : 0,
    fillDir: [scene.rig.fillDirX ?? 0, scene.rig.fillDirY ?? 0, scene.rig.fillDirZ ?? 0],
    fillCol: [scene.rig.fillR ?? 0, scene.rig.fillG ?? 0, scene.rig.fillB ?? 0],
    pts: scene.rig.points.slice(0, 8).map((p) => ({
      pos: [p.x, p.y, p.z] as [number, number, number],
      col: [p.r, p.g, p.b] as [number, number, number],
      prm: [p.intensity, 1 / p.range, p.range * p.range] as [number, number, number],
    })),
    fogStart: scene.fogStart, fogEnd: scene.fogEnd,
    fogCol: [scene.fogR, scene.fogG, scene.fogB],
  };
  const t2 = performance.now();
  drawLitSoup(gl2, spikeProgram(gl2, true), camU, lit, rig, bg);
  const litMs = performance.now() - t2;
  const pxLit = readSoupPixels(gl2, W, H);
  blit(gl2, pxLit, litCanvas);
  const dl = diffCpuGpu(fb.buf32, pxLit, W, H);

  // Error heatmap for the LIT path (the one under test now).
  const heat = document.createElement("canvas");
  heat.width = W; heat.height = H;
  heat.style.cssText = cpuCanvas.style.cssText;
  const hctx = heat.getContext("2d")!;
  const himg = hctx.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const p = fb.buf32[i];
      const o = i * 4;
      const err = (Math.abs((p & 255) - pxLit[o]) + Math.abs(((p >> 8) & 255) - pxLit[o + 1]) + Math.abs(((p >> 16) & 255) - pxLit[o + 2])) / 3;
      const v = Math.min(255, Math.round(err * 12));
      himg.data[o] = v; himg.data[o + 1] = 0; himg.data[o + 2] = 0; himg.data[o + 3] = 255;
    }
  }
  hctx.putImageData(himg, 0, 0);
  const heatWrap = document.createElement("div");
  const heatLabel = document.createElement("div");
  heatLabel.textContent = "lit diff ×12 red";
  heatWrap.append(heat, heatLabel);
  wrap.appendChild(heatWrap);

  ms.textContent = `gpu-spike ${W}×${H} ${soup.triCount} tris (+${soup.droppedSlivers} slivers dropped)`;
  stats.textContent =
    `cpu drawMesh: ${cpuMs.toFixed(1)} ms (interpreter-predictive, Chrome JIT)\n` +
    `gpu baked: ${gpuMs.toFixed(1)} ms · mean ${d.meanAbs.toFixed(3)} · p95 ${d.p95.toFixed(2)} · >4 ${d.pctGt4.toFixed(2)}%\n` +
    `gpu lit: ${litMs.toFixed(1)} ms · mean ${dl.meanAbs.toFixed(3)} · p95 ${dl.p95.toFixed(2)} · >4 ${dl.pctGt4.toFixed(2)}%\n` +
    `lit worst: (${dl.worst.x}, ${dl.worst.y}) err ${dl.worst.err.toFixed(1)}`;
  (window as any).spike = { scene, soup, lit, diff: d, litDiff: dl, cpuMs, gpuMs, litMs };
}
