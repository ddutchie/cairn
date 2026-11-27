/**
 * GPU spike baker: turns a `SpikeScene` into a triangle soup with CPU-baked
 * final colours, so the WebGL side does projection + fill + depth only.
 *
 * Baking reuses `Framebuffer3D.litAt` and the exact fog mix from
 * `rasterProjected`, minus grade/glow/mist (spike deltas, see README). The
 * reference image comes from the real `drawMesh` path, so any diff between
 * the two canvases is projection, edge-rule, depth or float precision —
 * the risks Phase 1 exists to quantify.
 */

import { Framebuffer3D, type LitRGB } from "../pixel/raster3d";
import type { SpikeScene } from "./scene";

export interface Soup {
  /** World-space positions, 3 verts per tri. */
  pos: Float32Array;
  /** Baked 0..255 RGB, 3 verts per tri (identical within a tri: flat). */
  col: Uint8Array;
  triCount: number;
  /** Tris the CPU fast path would also drop (screen-space slivers/backfaces). */
  droppedSlivers: number;
}

const SCRATCH: LitRGB = { lr: 1, lg: 1, lb: 1, sr: 0, sg: 0, sb: 0 };

const clamp255 = (v: number): number => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

/** Bake every placement to soup. Deterministic: same scene, same bytes. */
export function bakeScene(scene: SpikeScene): Soup {
  const fb = new Framebuffer3D(scene.W, scene.H);
  fb.setLights(scene.rig);
  fb.fogStart = scene.fogStart;
  fb.fogEnd = scene.fogEnd;
  fb.fogR = scene.fogR;
  fb.fogG = scene.fogG;
  fb.fogB = scene.fogB;

  let total = 0;
  for (const p of scene.placements) total += p.mesh.tris.length;
  const pos = new Float32Array(total * 9);
  const col = new Uint8Array(total * 9);
  let t = 0;
  let droppedSlivers = 0;

  // Screen-space keep rule mirrors Framebuffer3D.drawMesh's fast path
  // (area <= -0.25 survives; backfaces and degenerate slivers are dropped).
  // The spike camera keeps every tri clear of the near plane, so the
  // near-crossing fallback path never applies.
  const cam = scene.cam;
  const projArea = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
  ): number => {
    const dax = ax - cam.ex, day = ay - cam.ey, daz = az - cam.ez;
    const dbx = bx - cam.ex, dby = by - cam.ey, dbz = bz - cam.ez;
    const dcx = cx - cam.ex, dcy = cy - cam.ey, dcz = cz - cam.ez;
    const x0 = dax * cam.rx + day * cam.ry + daz * cam.rz;
    const y0 = dax * cam.ux + day * cam.uy + daz * cam.uz;
    const z0 = dax * cam.fx + day * cam.fy + daz * cam.fz;
    const x1 = dbx * cam.rx + dby * cam.ry + dbz * cam.rz;
    const y1 = dbx * cam.ux + dby * cam.uy + dbz * cam.uz;
    const z1 = dbx * cam.fx + dby * cam.fy + dbz * cam.fz;
    const x2 = dcx * cam.rx + dcy * cam.ry + dcz * cam.rz;
    const y2 = dcx * cam.ux + dcy * cam.uy + dcz * cam.uz;
    const z2 = dcx * cam.fx + dcy * cam.fy + dcz * cam.fz;
    const inv0 = cam.focal / z0, inv1 = cam.focal / z1, inv2 = cam.focal / z2;
    const sx0 = cam.hw + x0 * inv0, sy0 = cam.hh - y0 * inv0;
    const sx1 = cam.hw + x1 * inv1, sy1 = cam.hh - y1 * inv1;
    const sx2 = cam.hw + x2 * inv2, sy2 = cam.hh - y2 * inv2;
    return (sx1 - sx0) * (sy2 - sy0) - (sy1 - sy0) * (sx2 - sx0);
  };

  for (const p of scene.placements) {
    const yaw = p.yaw ?? 0, scale = p.scale ?? 1, tint = p.tint ?? 1;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    for (const tri of p.mesh.tris) {
      // World transform mirrors Framebuffer3D.drawMesh (no sway in the spike).
      const ax = (tri.ax * c - tri.ay * s) * scale + p.tx;
      const ay = (tri.ax * s + tri.ay * c) * scale + p.ty;
      const az = tri.az * scale + p.tz;
      const bx = (tri.bx * c - tri.by * s) * scale + p.tx;
      const by = (tri.bx * s + tri.by * c) * scale + p.ty;
      const bz = tri.bz * scale + p.tz;
      const cx = (tri.cx * c - tri.cy * s) * scale + p.tx;
      const cy = (tri.cx * s + tri.cy * c) * scale + p.ty;
      const cz = tri.cz * scale + p.tz;

      if (projArea(ax, ay, az, bx, by, bz, cx, cy, cz) > -0.25) {
        droppedSlivers++;
        continue;
      }

      // Face normal from world verts; litAt flips toward the camera itself.
      const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
      const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      const nl = Math.hypot(nx, ny, nz);
      if (nl > 1e-9) { nx /= nl; ny /= nl; nz /= nl; }

      const mx = (ax + bx + cx) / 3, my = (ay + by + cy) / 3, mz = (az + bz + cz) / 3;
      fb.litAt(scene.cam, nx, ny, nz, mx, my, mz, SCRATCH, 8);
      let r = (tint === 1 ? tri.r : Math.min(255, Math.round(tri.r * tint))) * SCRATCH.lr;
      let g = (tint === 1 ? tri.g : Math.min(255, Math.round(tri.g * tint))) * SCRATCH.lg;
      let b = (tint === 1 ? tri.b : Math.min(255, Math.round(tri.b * tint))) * SCRATCH.lb;

      // Fog mix mirrors rasterProjected (avg cam-z here; drawMesh uses the same).
      const dx = mx - scene.cam.ex, dy = my - scene.cam.ey, dz = mz - scene.cam.ez;
      const avgZ = dx * scene.cam.fx + dy * scene.cam.fy + dz * scene.cam.fz;
      const fog = Math.min(0.85, Math.max(0, (avgZ - scene.fogStart) / (scene.fogEnd - scene.fogStart)));
      r = Math.round(r + (scene.fogR - r) * fog);
      g = Math.round(g + (scene.fogG - g) * fog);
      b = Math.round(b + (scene.fogB - b) * fog);

      const vo = t * 9;
      pos[vo] = ax; pos[vo + 1] = ay; pos[vo + 2] = az;
      pos[vo + 3] = bx; pos[vo + 4] = by; pos[vo + 5] = bz;
      pos[vo + 6] = cx; pos[vo + 7] = cy; pos[vo + 8] = cz;
      const cr = clamp255(r), cg = clamp255(g), cb = clamp255(b);
      for (let k = 0; k < 3; k++) {
        col[vo + k * 3] = cr; col[vo + k * 3 + 1] = cg; col[vo + k * 3 + 2] = cb;
      }
      t++;
    }
  }
  return { pos: pos.slice(0, t * 9), col: col.slice(0, t * 9), triCount: t, droppedSlivers };
}

/** CPU reference: the real drawMesh path (no grade/glow/mist, same as bake). */
export function drawCpuReference(scene: SpikeScene): Framebuffer3D {
  const fb = new Framebuffer3D(scene.W, scene.H);
  fb.setLights(scene.rig);
  fb.fogStart = scene.fogStart;
  fb.fogEnd = scene.fogEnd;
  fb.fogR = scene.fogR;
  fb.fogG = scene.fogG;
  fb.fogB = scene.fogB;
  // Background = fog colour so empty pixels match the GPU clear colour.
  fb.buf32.fill((((255 << 24) | (scene.fogB << 16) | (scene.fogG << 8) | scene.fogR) >>> 0));
  fb.zbuf.fill(-Infinity);
  for (const p of scene.placements) {
    fb.drawMesh(scene.cam, p.mesh, p.tx, p.ty, p.tz, p.yaw ?? 0, p.scale ?? 1, p.tint ?? 1);
  }
  return fb;
}
