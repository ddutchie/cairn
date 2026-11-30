/**
 * GPU port harness page (`?g=gpu-port`): a real little-fire night-8 frame
 * through the actual game renderer (record-and-render) vs the port shader
 * (recorded tris + sky pass + grade texture), with the diff readout.
 *
 * Known diff sources (documented, not bugs): 2D-in-fb effects the recorder
 * intentionally skips (weather streaks, fog wisps, footprints, fireflies if
 * pixel-drawn), glow-buffer bloom (post composite, off here), 2D canvas
 * overlay/HUD (outside fb). Set fx bloom/grain/vignette off so post is
 * grade-only; the GPU grades via texture.
 */

import { createCanvasBackend } from "@app/components/arcade/pixel/canvas-backend";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import { setArcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { bakePortSoup, portRig } from "@cairn/shared/arcade/gpu/port";
import { diffCpuGpu } from "@cairn/shared/arcade/gpu/compare";
import { makePortRenderer, readSoupPixels } from "@cairn/shared/arcade/gpu/shaders";
import { findGame, setupNight8 } from "./games";

const W = 233, H = 320;

document.title = "gpu-port";
const ms = document.getElementById("ms")!;
const home = document.getElementById("home") as HTMLAnchorElement;
home.hidden = false;

setArcadeFx({ bloom: false, grain: false, vignette: "off" });

const wrap = document.createElement("div");
wrap.style.cssText = "display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap";
const cpuCanvas = document.createElement("canvas");
for (const c of [cpuCanvas]) {
  c.width = W; c.height = H;
  c.style.width = W * 2 + "px"; c.style.height = H * 2 + "px";
  wrap.appendChild(c);
}
document.body.appendChild(wrap);
const stats = document.createElement("pre");
document.body.appendChild(stats);

const game = findGame("little-fire");
const sim = new game.Sim({ width: W, height: H, hud: NO_HUD, inputMode: "pointer", ...game.data() });
setupNight8(sim, W, H);
sim.weather = "clear";
sim.calm = true;
sim.t = Math.ceil(sim.t);

// The renderer draws into a hidden canvas; the visible CPU panel shows the
// raw framebuffer (the exact diff input) — never both on one canvas.
const hidden = document.createElement("canvas");
hidden.width = W; hidden.height = H;
const ren = new game.Ren(createCanvasBackend(hidden, { gpu3D: false }), sim);
// Warm up renderer caches, then record one frame.
ren.draw();
const fb = (ren as any).fb;
fb.record = [];
fb.recordSky = null;
ren.draw();
const records = fb.record as unknown[];
const sky = fb.recordSky as { topR: number; topG: number; topB: number; horR: number; horG: number; horB: number; horFrac: number } | null;
const cpu = new Uint32Array(fb.buf32);
const cam = (ren as any).lastCam;
cpuCanvas.width = fb.w; cpuCanvas.height = fb.h;
cpuCanvas.style.width = fb.w * 2 + "px"; cpuCanvas.style.height = fb.h * 2 + "px";
const ctx = cpuCanvas.getContext("2d")!;
ctx.putImageData(new ImageData(new Uint8ClampedArray(fb.rgba), fb.w, fb.h), 0, 0);

const soup = bakePortSoup(records as never);
const glCanvas = document.createElement("canvas");
glCanvas.width = fb.w; glCanvas.height = fb.h;
glCanvas.style.cssText = cpuCanvas.style.cssText;
wrap.appendChild(glCanvas);
const gl = glCanvas.getContext("webgl2", { antialias: false });
if (!gl || !sky) {
  stats.textContent = !gl ? "no webgl2 in this browser" : "no sky recorded";
} else {
  const ren2 = makePortRenderer(gl, [fb.fogR, fb.fogG, fb.fogB]);
  ren2.setSize(fb.w, fb.h);
  ren2.setCam({
    eye: [cam.ex, cam.ey, cam.ez],
    right: [cam.rx, cam.ry, cam.rz],
    up: [cam.ux, cam.uy, cam.uz],
    fwd: [cam.fx, cam.fy, cam.fz],
    focal: cam.focal, hw: cam.hw, hh: cam.hh, near: cam.near, far: cam.far,
  });
  ren2.setFog(fb.fogStart, fb.fogEnd, [fb.fogR, fb.fogG, fb.fogB]);
  ren2.setGrade(fb.gradeLUT, fb.gradeSat);
  const t0 = performance.now();
  soup.groups.forEach((g, i) => ren2.upload(`g${i}`, portRig(g.rig), g, false));
  ren2.clear();
  ren2.drawSky({
    top: [sky.topR, sky.topG, sky.topB],
    hor: [sky.horR, sky.horG, sky.horB],
    horFrac: sky.horFrac,
    dither: (sky as { dither?: number }).dither ?? 0,
  });
  ren2.drawStatic();
  const gpuMs = performance.now() - t0;
  const px = readSoupPixels(gl, fb.w, fb.h);
  const scratch = document.createElement("canvas");
  scratch.width = fb.w; scratch.height = fb.h;
  scratch.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(px), fb.w, fb.h), 0, 0);
  scratch.style.cssText = glCanvas.style.cssText;
  wrap.replaceChild(scratch, glCanvas);

  const heat = document.createElement("canvas");
  heat.width = fb.w; heat.height = fb.h;
  heat.style.cssText = scratch.style.cssText;
  const hctx = heat.getContext("2d")!;
  const himg = hctx.createImageData(fb.w, fb.h);
  for (let y = 0; y < fb.h; y++) {
    for (let x = 0; x < fb.w; x++) {
      const i = y * fb.w + x;
      const p = cpu[i];
      const o = i * 4;
      const err = (Math.abs((p & 255) - px[o]) + Math.abs(((p >> 8) & 255) - px[o + 1]) + Math.abs(((p >> 16) & 255) - px[o + 2])) / 3;
      const v = Math.min(255, Math.round(err * 12));
      himg.data[o] = v; himg.data[o + 1] = 0; himg.data[o + 2] = 0; himg.data[o + 3] = 255;
    }
  }
  hctx.putImageData(himg, 0, 0);
  const heatWrap = document.createElement("div");
  const heatLabel = document.createElement("div");
  heatLabel.textContent = "port diff ×12 red";
  heatWrap.append(heat, heatLabel);
  wrap.appendChild(heatWrap);

  const rigKinds = new Map<string, number>();
  for (const g of soup.groups) rigKinds.set(g.rig ? "lit" : "unlit", (rigKinds.get(g.rig ? "lit" : "unlit") ?? 0) + g.triCount);
  const d = diffCpuGpu(cpu, px, fb.w, fb.h);
  ms.textContent = `gpu-port night-8 ${fb.w}×${fb.h} ${soup.triCount} tris in ${soup.groups.length} rig groups`;
  stats.textContent =
    `cpu drawMesh+post(grade-only): see harness status line · gpu port: ${gpuMs.toFixed(1)} ms\n` +
    `groups: ${[...rigKinds.entries()].map(([k, v]) => `${k}:${v}`).join(" ")}\n` +
    `mean abs err: ${d.meanAbs.toFixed(3)} luma · p95: ${d.p95.toFixed(2)} · >4 luma: ${d.pctGt4.toFixed(2)}%\n` +
    `worst pixel: (${d.worst.x}, ${d.worst.y}) err ${d.worst.err.toFixed(1)}`;
  (window as any).port = { soup, diff: d, sky };
}
