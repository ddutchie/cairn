/**
 * Screen-space weather for software-rasterized games (realism slice 15).
 *
 * A fixed pool of rain streaks, snow flakes or drifting ash, stepped per sim
 * tick and drawn straight into a `Framebuffer3D` (no painter calls). Ash
 * embers also write the glow buffer, so the post stage blooms them. Seeded,
 * so a fixed seed replays exactly. Calm / Reduce Motion: callers pass "none".
 *
 * Pure TypeScript, no DOM.
 */
import type { Framebuffer3D } from "./raster3d";
import { mulberry32 } from "./terrain";

export type WeatherType = "none" | "rain" | "snow" | "ash";

interface Drop {
  x: number; y: number;
  vx: number; vy: number;
  /** 0.4 (far) .. 1 (near): speed, length and opacity scale with it. */
  depth: number;
  life: number;
  /** Ash: this one is a hot ember (orange, glows). */
  hot: boolean;
}

export class WeatherFx {
  private readonly pool: Drop[] = [];
  private readonly rnd: () => number;
  private type: WeatherType = "none";
  private w = 1;
  private h = 1;
  private wind = 0;

  constructor(readonly cap = 140, seed = 1) {
    this.rnd = mulberry32(seed);
  }

  get count(): number {
    return this.pool.length;
  }

  /**
   * One sim tick. `intensity` 0..1 sets the live share of the cap; `wind`
   * (−1..1, + blows right) slants rain and pushes snow and ash.
   */
  step(type: WeatherType, intensity: number, wind: number, w: number, h: number): void {
    this.w = w;
    this.h = h;
    this.wind = wind;
    if (type !== this.type) {
      this.type = type;
      this.pool.length = 0;
      // Prefill across the screen so weather arrives at once, not as a front.
      const n = type === "none" ? 0 : Math.round(this.cap * intensity);
      for (let i = 0; i < n; i++) this.pool.push(this.spawn(true));
    }
    if (type === "none") return;
    const target = Math.min(this.cap, Math.round(this.cap * Math.max(0, intensity)));
    const pool = this.pool;
    for (let i = pool.length - 1; i >= 0; i--) {
      const d = pool[i];
      d.x += d.vx;
      d.y += d.vy;
      d.life--;
      if (type === "snow") d.x += Math.sin((d.y + d.life) * 0.08) * 0.25 * d.depth;
      const out = d.life <= 0 || d.y > h + 8 || d.y < -10 || d.x < -12 || d.x > w + 12;
      if (out) {
        if (pool.length > target) pool.splice(i, 1);
        else pool[i] = this.spawn(false);
      }
    }
    while (pool.length < target) pool.push(this.spawn(false));
  }

  private spawn(anywhere: boolean): Drop {
    const r = this.rnd, w = this.w, h = this.h, wind = this.wind;
    const depth = 0.4 + r() * 0.6;
    const t = this.type;
    // Spawn upwind of the screen edge so slanted streaks cover the far side.
    const x = r() * (w + 24) - 12 - wind * 10;
    if (t === "rain") {
      return { x, y: anywhere ? r() * h : -8 - r() * 10, vx: wind * 1.6 * depth, vy: (3.2 + r()) * depth, depth, life: 200, hot: false };
    }
    if (t === "snow") {
      return { x, y: anywhere ? r() * h : -4 - r() * 6, vx: wind * 0.45 * depth, vy: (0.35 + r() * 0.25) * depth, depth, life: 900, hot: false };
    }
    // Ash: drifts up and across, a fraction are hot embers.
    return {
      x, y: anywhere ? r() * h : h + 4 + r() * 6,
      vx: (wind * 0.5 + (r() - 0.5) * 0.2) * depth, vy: -(0.15 + r() * 0.25) * depth,
      depth, life: 300 + Math.floor(r() * 500), hot: r() < 0.3,
    };
  }

  /** Draw into the framebuffer (call before post, after the 3D pass). */
  draw(fb: Framebuffer3D): void {
    const t = this.type;
    if (t === "none" || this.pool.length === 0) return;
    const buf32 = fb.buf32, w = fb.w, h = fb.h, glow = fb.glow;
    for (const d of this.pool) {
      if (t === "rain") {
        // Streak back along the velocity: near drops are longer and brighter.
        const len = 2 + d.depth * 4, a = 0.22 + d.depth * 0.3;
        const sp = Math.hypot(d.vx, d.vy) || 1;
        const ux = d.vx / sp, uy = d.vy / sp;
        for (let k = 0; k < len; k++) blend(buf32, w, h, d.x - ux * k, d.y - uy * k, 170, 200, 235, a * (1 - k / len));
      } else if (t === "snow") {
        const a = 0.45 + d.depth * 0.45;
        blend(buf32, w, h, d.x, d.y, 240, 244, 255, a);
        if (d.depth > 0.85) blend(buf32, w, h, d.x + 1, d.y, 240, 244, 255, a * 0.6);
      } else {
        const fade = Math.min(1, d.life / 60);
        if (d.hot) {
          blend(buf32, w, h, d.x, d.y, 255, 140, 50, 0.85 * fade);
          if (glow) {
            const xi = d.x | 0, yi = d.y | 0;
            if (xi >= 0 && yi >= 0 && xi < w && yi < h) {
              const gv = Math.round(170 * fade * d.depth);
              if (gv > glow[yi * w + xi]) glow[yi * w + xi] = gv;
              fb.glowDirty = true;
            }
          }
        } else {
          blend(buf32, w, h, d.x, d.y, 120, 112, 108, 0.5 * fade);
        }
      }
    }
  }
}

function blend(buf32: Uint32Array, w: number, h: number, x: number, y: number, r: number, g: number, b: number, a: number): void {
  const xi = x | 0, yi = y | 0;
  if (xi < 0 || yi < 0 || xi >= w || yi >= h || a <= 0) return;
  const idx = yi * w + xi, c = buf32[idx];
  const cr = c & 255, cg = (c >>> 8) & 255, cb = (c >>> 16) & 255;
  const nr = (cr + (r - cr) * a) | 0, ng = (cg + (g - cg) * a) | 0, nb = (cb + (b - cb) * a) | 0;
  buf32[idx] = ((255 << 24) | (nb << 16) | (ng << 8) | nr) >>> 0;
}
