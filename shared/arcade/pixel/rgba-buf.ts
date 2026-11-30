/**
 * Reusable software RGBA pixel buffer and cached baked-image helper for
 * 2D arcade renderers (avoids per-frame native draw calls on mobile Skia).
 */

import { rgb } from "./terrain";

export function packRgba(r: number, g: number, b: number, a = 255): number {
  return (((a & 255) << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255)) >>> 0;
}

export class RgbaBuf {
  readonly rgba: Uint8Array;
  readonly u32: Uint32Array;

  constructor(readonly w: number, readonly h: number) {
    this.rgba = new Uint8Array(Math.max(1, w) * Math.max(1, h) * 4);
    this.u32 = new Uint32Array(this.rgba.buffer);
  }

  fill(hex: string, a = 255): void {
    const [r, g, b] = rgb(hex);
    this.u32.fill(packRgba(r, g, b, a));
  }

  put(x: number, y: number, hex: string, alpha = 1): void {
    x |= 0;
    y |= 0;
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const [r, g, b] = rgb(hex);
    const o = (y * this.w + x) * 4;
    if (alpha >= 1) {
      this.rgba[o] = r;
      this.rgba[o + 1] = g;
      this.rgba[o + 2] = b;
      this.rgba[o + 3] = 255;
      return;
    }
    const inv = 1 - alpha;
    this.rgba[o] = Math.round(r * alpha + this.rgba[o] * inv);
    this.rgba[o + 1] = Math.round(g * alpha + this.rgba[o + 1] * inv);
    this.rgba[o + 2] = Math.round(b * alpha + this.rgba[o + 2] * inv);
    this.rgba[o + 3] = 255;
  }

  rect(x: number, y: number, w: number, h: number, hex: string, alpha = 1): void {
    const [r, g, b] = rgb(hex);
    const x0 = Math.max(0, x | 0);
    const y0 = Math.max(0, y | 0);
    const x1 = Math.min(this.w, (x + w) | 0);
    const y1 = Math.min(this.h, (y + h) | 0);
    if (alpha >= 1) {
      const packed = packRgba(r, g, b, 255);
      for (let yy = y0; yy < y1; yy++) this.u32.fill(packed, yy * this.w + x0, yy * this.w + x1);
      return;
    }
    const inv = 1 - alpha;
    for (let yy = y0; yy < y1; yy++) {
      for (let xx = x0; xx < x1; xx++) {
        const o = (yy * this.w + xx) * 4;
        this.rgba[o] = Math.round(r * alpha + this.rgba[o] * inv);
        this.rgba[o + 1] = Math.round(g * alpha + this.rgba[o + 1] * inv);
        this.rgba[o + 2] = Math.round(b * alpha + this.rgba[o + 2] * inv);
        this.rgba[o + 3] = 255;
      }
    }
  }
}

/** Caches one baked image by string key and invalidates when dimensions or seed change. */
export class CachedImg<Img> {
  private key = "";
  private img: Img | null = null;

  get(key: string, build: () => Img): Img {
    if (this.img === null || this.key !== key) {
      this.key = key;
      this.img = build();
    }
    return this.img;
  }

  clear(): void {
    this.key = "";
    this.img = null;
  }
}
