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
import type { SpikeScene, WalkerPose } from "./scene";
import { walkerPose } from "./scene";

export interface Soup {
  /** World-space positions, 3 verts per tri. */
  pos: Float32Array;
  /** Baked 0..255 RGB, 3 verts per tri (identical within a tri: flat). */
  col: Uint8Array;
  triCount: number;
  /** Tris the CPU fast path would also drop (screen-space slivers/backfaces). */
  droppedSlivers: number;
}

export interface ShaderSoup extends Soup {
  /** Tri centroid (world), same for all 3 verts: lighting anchor, like litAt. */
  ctr: Float32Array;
  /** Face normal (world), same for all 3 verts. */
  nrm: Float32Array;
  /** Tinted 0..255 base RGB (lighting now lives in the shader). */
  base: Float32Array;
}

interface KeptTri {
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  cx: number; cy: number; cz: number;
  mx: number; my: number; mz: number;
  nx: number; ny: number; nz: number;
  r: number; g: number; b: number;
}

/**
 * World-space tris surviving the CPU fast-path keep rule (screen-space area
 * <= −0.25; backfaces and degenerate slivers dropped). Mirrors
 * Framebuffer3D.drawMesh without sway; the spike camera keeps every tri
 * clear of the near plane, so the near-crossing fallback never applies.
 */
function eachKeptTri(scene: SpikeScene, cb: (t: KeptTri) => void): number {
  const cam = scene.cam;
  let dropped = 0;
  for (const p of scene.placements) {
    const yaw = p.yaw ?? 0, scale = p.scale ?? 1, tint = p.tint ?? 1;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    for (const tri of p.mesh.tris) {
      const ax = (tri.ax * c - tri.ay * s) * scale + p.tx;
      const ay = (tri.ax * s + tri.ay * c) * scale + p.ty;
      const az = tri.az * scale + p.tz;
      const bx = (tri.bx * c - tri.by * s) * scale + p.tx;
      const by = (tri.bx * s + tri.by * c) * scale + p.ty;
      const bz = tri.bz * scale + p.tz;
      const cx = (tri.cx * c - tri.cy * s) * scale + p.tx;
      const cy = (tri.cx * s + tri.cy * c) * scale + p.ty;
      const cz = tri.cz * scale + p.tz;

      const dax = ax - cam.ex, day = ay - cam.ey, daz = az - cam.ez;
      const x0 = dax * cam.rx + day * cam.ry + daz * cam.rz;
      const y0 = dax * cam.ux + day * cam.uy + daz * cam.uz;
      const z0 = dax * cam.fx + day * cam.fy + daz * cam.fz;
      const x1 = (bx - cam.ex) * cam.rx + (by - cam.ey) * cam.ry + (bz - cam.ez) * cam.rz;
      const y1 = (bx - cam.ex) * cam.ux + (by - cam.ey) * cam.uy + (bz - cam.ez) * cam.uz;
      const z1 = (bx - cam.ex) * cam.fx + (by - cam.ey) * cam.fy + (bz - cam.ez) * cam.fz;
      const x2 = (cx - cam.ex) * cam.rx + (cy - cam.ey) * cam.ry + (cz - cam.ez) * cam.rz;
      const y2 = (cx - cam.ex) * cam.ux + (cy - cam.ey) * cam.uy + (cz - cam.ez) * cam.uz;
      const z2 = (cx - cam.ex) * cam.fx + (cy - cam.ey) * cam.fy + (cz - cam.ez) * cam.fz;
      const inv0 = cam.focal / z0, inv1 = cam.focal / z1, inv2 = cam.focal / z2;
      const sx0 = cam.hw + x0 * inv0, sy0 = cam.hh - y0 * inv0;
      const sx1 = cam.hw + x1 * inv1, sy1 = cam.hh - y1 * inv1;
      const sx2 = cam.hw + x2 * inv2, sy2 = cam.hh - y2 * inv2;
      const area = (sx1 - sx0) * (sy2 - sy0) - (sy1 - sy0) * (sx2 - sx0);
      if (area > -0.25) {
        dropped++;
        continue;
      }

      const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
      const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      const nl = Math.hypot(nx, ny, nz);
      if (nl > 1e-9) { nx /= nl; ny /= nl; nz /= nl; }
      cb({
        ax, ay, az, bx, by, bz, cx, cy, cz,
        mx: (ax + bx + cx) / 3, my: (ay + by + cy) / 3, mz: (az + bz + cz) / 3,
        nx, ny, nz,
        r: tint === 1 ? tri.r : Math.min(255, Math.round(tri.r * tint)),
        g: tint === 1 ? tri.g : Math.min(255, Math.round(tri.g * tint)),
        b: tint === 1 ? tri.b : Math.min(255, Math.round(tri.b * tint)),
      });
    }
  }
  return dropped;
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

  const droppedSlivers = eachKeptTri(scene, (kt) => {
    fb.litAt(scene.cam, kt.nx, kt.ny, kt.nz, kt.mx, kt.my, kt.mz, SCRATCH, 8);
    let r = kt.r * SCRATCH.lr;
    let g = kt.g * SCRATCH.lg;
    let b = kt.b * SCRATCH.lb;

    // Fog mix mirrors rasterProjected (avg cam-z here; drawMesh uses the same).
    const dx = kt.mx - scene.cam.ex, dy = kt.my - scene.cam.ey, dz = kt.mz - scene.cam.ez;
    const avgZ = dx * scene.cam.fx + dy * scene.cam.fy + dz * scene.cam.fz;
    const fog = Math.min(0.85, Math.max(0, (avgZ - scene.fogStart) / (scene.fogEnd - scene.fogStart)));
    r = Math.round(r + (scene.fogR - r) * fog);
    g = Math.round(g + (scene.fogG - g) * fog);
    b = Math.round(b + (scene.fogB - b) * fog);

    const vo = t * 9;
    pos[vo] = kt.ax; pos[vo + 1] = kt.ay; pos[vo + 2] = kt.az;
    pos[vo + 3] = kt.bx; pos[vo + 4] = kt.by; pos[vo + 5] = kt.bz;
    pos[vo + 6] = kt.cx; pos[vo + 7] = kt.cy; pos[vo + 8] = kt.cz;
    const cr = clamp255(r), cg = clamp255(g), cb = clamp255(b);
    for (let k = 0; k < 3; k++) {
      col[vo + k * 3] = cr; col[vo + k * 3 + 1] = cg; col[vo + k * 3 + 2] = cb;
    }
    t++;
  });
  return { pos: pos.slice(0, t * 9), col: col.slice(0, t * 9), triCount: t, droppedSlivers };
}

/**
 * Same tri selection as bakeScene, but colours stay unbaked: the shader
 * evaluates litAt + fog per tri from centroid/normal/base. triCount and
 * droppedSlivers always equal bakeScene's for the same scene.
 */
export function bakeShaderSoup(scene: SpikeScene): ShaderSoup {
  const baked = bakeScene(scene);
  const n = baked.triCount;
  const ctr = new Float32Array(n * 9);
  const nrm = new Float32Array(n * 9);
  const base = new Float32Array(n * 9);
  let t = 0;
  const dropped = eachKeptTri(scene, (kt) => {
    const vo = t * 9;
    for (let k = 0; k < 3; k++) {
      ctr[vo + k * 3] = kt.mx; ctr[vo + k * 3 + 1] = kt.my; ctr[vo + k * 3 + 2] = kt.mz;
      nrm[vo + k * 3] = kt.nx; nrm[vo + k * 3 + 1] = kt.ny; nrm[vo + k * 3 + 2] = kt.nz;
      base[vo + k * 3] = kt.r; base[vo + k * 3 + 1] = kt.g; base[vo + k * 3 + 2] = kt.b;
    }
    t++;
  });
  if (t !== n || dropped !== baked.droppedSlivers) throw new Error("spike bake divergence");
  return { ...baked, ctr, nrm, base };
}

/** CPU reference: the real drawMesh path (no grade/glow/mist, same as bake). */
export function drawCpuReference(scene: SpikeScene, t?: number): Framebuffer3D {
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
  if (t !== undefined) {
    const w = walkerPose(t);
    fb.drawMesh(scene.cam, w.mesh, w.tx, w.ty, w.tz, w.yaw, 1, 1);
  }
  return fb;
}

/** Walker-only soup for tick t (streaming path: rebaked + re-uploaded per frame). */
export function bakeWalkerSoup(scene: SpikeScene, t: number): ShaderSoup {
  const w: WalkerPose = walkerPose(t);
  const pseudo: SpikeScene = {
    ...scene,
    placements: [{ mesh: w.mesh, tx: w.tx, ty: w.ty, tz: w.tz, yaw: w.yaw }],
  };
  let total = 0;
  for (const p of pseudo.placements) total += p.mesh.tris.length;
  const pos = new Float32Array(total * 9);
  const ctr = new Float32Array(total * 9);
  const nrm = new Float32Array(total * 9);
  const base = new Float32Array(total * 9);
  let n = 0;
  const dropped = eachKeptTri(pseudo, (kt) => {
    const vo = n * 9;
    pos[vo] = kt.ax; pos[vo + 1] = kt.ay; pos[vo + 2] = kt.az;
    pos[vo + 3] = kt.bx; pos[vo + 4] = kt.by; pos[vo + 5] = kt.bz;
    pos[vo + 6] = kt.cx; pos[vo + 7] = kt.cy; pos[vo + 8] = kt.cz;
    for (let k = 0; k < 3; k++) {
      ctr[vo + k * 3] = kt.mx; ctr[vo + k * 3 + 1] = kt.my; ctr[vo + k * 3 + 2] = kt.mz;
      nrm[vo + k * 3] = kt.nx; nrm[vo + k * 3 + 1] = kt.ny; nrm[vo + k * 3 + 2] = kt.nz;
      base[vo + k * 3] = kt.r; base[vo + k * 3 + 1] = kt.g; base[vo + k * 3 + 2] = kt.b;
    }
    n++;
  });
  return {
    pos: pos.slice(0, n * 9), col: new Uint8Array(0),
    triCount: n, droppedSlivers: dropped, ctr: ctr.slice(0, n * 9),
    nrm: nrm.slice(0, n * 9), base: base.slice(0, n * 9),
  };
}
