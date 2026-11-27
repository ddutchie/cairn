/**
 * Shared 3D terrain-conforming decals (scorch marks, impact splats) and
 * directional/point-lit grounding blob shadows for `Framebuffer3D`.
 *
 * Pure TypeScript, no DOM/Node APIs.
 */

import type { Cam3D, Framebuffer3D } from "./raster3d";
import type { RGB } from "./voxels";

export interface GroundDecal {
  x: number;
  y: number;
  r: number;
  ttl: number;
  maxTtl: number;
  col: RGB;
}

export interface FireShadowSource {
  x: number;
  y: number;
  r: number;
  on: boolean;
}

export interface CastShadowOpts {
  col?: RGB;
  stipple?: boolean;
  fires?: readonly FireShadowSource[];
  fireShadowK?: number;
  step?: number;
  manageRig?: boolean;
}

const DEFAULT_SHADOW_COL: RGB = [14, 18, 30];

/**
 * Capped pool of terrain-conforming ground decals (`drawGroundShadow` splats)
 * that age out cleanly over `ttl` ticks.
 */
export class GroundDecals {
  private readonly items: GroundDecal[] = [];

  constructor(public readonly cap = 12) {}

  get count(): number {
    return this.items.length;
  }

  clear(): void {
    this.items.length = 0;
  }

  add(x: number, y: number, r: number, ttl: number, col: RGB): void {
    if (this.items.length >= this.cap) this.items.shift();
    this.items.push({ x, y, r, ttl, maxTtl: ttl, col });
  }

  step(steps = 1): void {
    if (steps <= 0 || this.items.length === 0) return;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const d = this.items[i];
      d.ttl -= steps;
      if (d.ttl <= 0) this.items.splice(i, 1);
    }
  }

  draw(
    fb: Framebuffer3D,
    cam: Cam3D,
    heightFn: (x: number, y: number) => number,
    cx: number,
    cy: number,
    maxR: number,
  ): void {
    if (this.items.length === 0) return;
    const r2 = maxR * maxR;
    const prevStipple = fb.stipple;
    const prevLights = fb.lights;
    fb.setLights(null);
    fb.stipple = true;
    for (let i = 0; i < this.items.length; i++) {
      const d = this.items[i];
      const dx = d.x - cx, dy = d.y - cy;
      if (dx * dx + dy * dy > r2) continue;
      fb.drawGroundShadow(cam, d.x, d.y, heightFn, d.r * Math.min(1, d.ttl / 90 + 0.3), d.col[0], d.col[1], d.col[2], 20);
    }
    fb.stipple = prevStipple;
    fb.setLights(prevLights);
  }
}

/**
 * Draw a terrain-conforming grounding blob shadow under `(wx, wy)`, blending
 * from the directional sun shadow `(shX, shY)` toward nearby point fires by
 * `fireShadowK` (`0..1`). Set `manageRig = false` when batching many shadows
 * after calling `fb.setLights(null)` once around the batch.
 */
export function castGroundShadow(
  fb: Framebuffer3D,
  cam: Cam3D,
  wx: number,
  wy: number,
  rad: number,
  heightFn: (x: number, y: number) => number,
  shX: number,
  shY: number,
  opts: CastShadowOpts = {},
): void {
  let ox = shX, oy = shY;
  const fires = opts.fires;
  const k = opts.fireShadowK ?? 0;
  if (fires && k > 0) {
    let best = 0;
    for (let i = 0; i < fires.length; i++) {
      const f = fires[i];
      if (!f.on) continue;
      const d = Math.hypot(wx - f.x, wy - f.y);
      if (d < f.r && f.r - d > best) {
        best = f.r - d;
        const push = 2 + (6 * (f.r - d)) / f.r;
        const fx = ((wx - f.x) / (d || 1)) * push;
        const fy = ((wy - f.y) / (d || 1)) * push * 0.7 + 1;
        ox = shX + (fx - shX) * k;
        oy = shY + (fy - shY) * k;
      }
    }
  }
  const col = opts.col ?? DEFAULT_SHADOW_COL;
  const stipple = opts.stipple ?? true;
  const manageRig = opts.manageRig ?? false;
  const prevLights = manageRig ? fb.lights : null;
  const prevStipple = fb.stipple;
  if (manageRig) fb.setLights(null);
  fb.stipple = stipple;
  fb.drawGroundShadow(cam, wx + ox, wy + oy, heightFn, rad, col[0], col[1], col[2], opts.step ?? 20);
  fb.stipple = prevStipple;
  if (manageRig) fb.setLights(prevLights);
}
