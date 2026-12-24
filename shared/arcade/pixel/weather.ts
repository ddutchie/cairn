/**
 * Screen-space weather for software-rasterized games (realism slices 15 & 32).
 *
 * A fixed pool of rain streaks, snow flakes, drifting ash, wind-blown dust, or
 * twinkling night fireflies, stepped per sim tick and drawn straight into a
 * `Framebuffer3D` (no painter calls). Ash embers and fireflies also write the
 * glow buffer, so the post stage blooms them. Optional `ambient` and
 * `lights` modulate drop colour near projected fires/lamps. Seeded, so a
 * fixed seed replays exactly. Calm / Reduce Motion: callers pass "none".
 *
 * Pure TypeScript, no DOM.
 */
import { worldToScreen, type Cam3D, type Framebuffer3D } from "./raster3d";
import { mulberry32 } from "./terrain";

export type WeatherType = "none" | "rain" | "snow" | "ash" | "dust" | "firefly";

export interface WeatherLight {
  x: number;
  y: number;
  rad: number;
  r: number;
  g: number;
  b: number;
  strength: number;
}

interface Drop {
  x: number; y: number;
  vx: number; vy: number;
  /** 0.4 (far) .. 1 (near): speed, length and opacity scale with it. */
  depth: number;
  life: number;
  /** Ash: hot glowing ember; firefly: unused. */
  hot: boolean;
  /** Twinkle phase seed. */
  phase: number;
  /** Which way a streak points: its velocity never changes, so this is worked out once. */
  ux?: number; uy?: number;
}

/**
 * The top of the band drops live in: `pan` wraps above it, and `step` drops what
 * climbs past it. One edge for both, or snow panned upward would be dropped
 * before it could wrap, and respawned at the top.
 */
const PAN_TOP = -20;
/**
 * Bottom padding for `pan`'s wrap band (`h + PAN_BOTTOM`), and `step`'s removal
 * bound (`h + STEP_BOTTOM`). Keeping `PAN_BOTTOM <= STEP_BOTTOM - 5` (below the
 * removal bound by more than rain's 4.2 px/tick fall) ensures an upward-wrapped
 * drop survives the next `step` instead of respawning at the top.
 */
const PAN_BOTTOM = 3;
const STEP_BOTTOM = 8;
/** Ash spawns below the viewport (`h + 4..h + 10`) and drifts upward, so it keeps a deeper bottom band. */
const ASH_BOTTOM = 12;

function aim(d: Drop): void {
  const sp = Math.hypot(d.vx, d.vy) || 1;
  d.ux = d.vx / sp;
  d.uy = d.vy / sp;
}

export class WeatherFx {
  private readonly pool: Drop[] = [];
  private readonly rnd: () => number;
  private type: WeatherType = "none";
  private w = 1;
  private h = 1;
  /** The screen's area in display pixels, which sets the pool (the framebuffer may be capped smaller). */
  private area = 1;
  private wind = 0;

  /**
   * `cap` is the pool at `refArea` screen pixels. With `refArea` > 0 the pool
   * grows with the screen (up to 3×), so a tall phone screen is as dense as
   * the reference one; 0 keeps a fixed pool.
   */
  constructor(readonly cap = 140, seed = 1, private readonly refArea = 0) {
    this.rnd = mulberry32(seed);
  }

  /** The pool size for the current screen. */
  private poolCap(): number {
    if (this.refArea <= 0) return this.cap;
    return Math.round(this.cap * Math.min(3, Math.max(1, this.area / this.refArea)));
  }

  get count(): number {
    return this.pool.length;
  }

  /**
   * One sim tick. `intensity` 0..1 sets the live share of the cap; `wind`
   * (−1..1, + blows right) slants rain and pushes snow, ash, and dust.
   * `area` is the screen in display pixels when `w`×`h` is a smaller framebuffer.
   */
  step(type: WeatherType, intensity: number, wind: number, w: number, h: number, area = w * h): void {
    this.w = w;
    this.h = h;
    this.area = area;
    this.wind = wind;
    if (type !== this.type) {
      this.type = type;
      this.pool.length = 0;
      // Prefill across the screen so weather arrives at once, not as a front.
      const n = type === "none" ? 0 : Math.round(this.poolCap() * intensity);
      for (let i = 0; i < n; i++) this.pool.push(this.spawn(true));
    }
    if (type === "none") return;
    const cap = this.poolCap();
    const target = Math.min(cap, Math.round(cap * Math.max(0, intensity)));
    const pool = this.pool, falls = type === "rain" || type === "snow";
    const bottom = h + (type === "ash" ? ASH_BOTTOM : STEP_BOTTOM);
    for (let i = pool.length - 1; i >= 0; i--) {
      const d = pool[i];
      d.x += d.vx;
      d.y += d.vy;
      // Rain and snow fall until they leave the screen, so slow far drops reach the bottom of a tall one.
      if (!falls) d.life--;
      if (type === "snow") d.x += Math.sin((d.y + d.life) * 0.08) * 0.25 * d.depth;
      else if (type === "firefly") {
        d.x += Math.sin(d.life * 0.05 + d.phase) * 0.14;
        d.y += Math.cos(d.life * 0.06 + d.phase * 1.3) * 0.1;
      }
      // Rain and snow blown out of one side come back in the other: killing them there would leave
      // a tall screen's lower part dry, as the wind carries them off before they fall that far.
      if (falls && d.x < -12) d.x += w + 24;
      else if (falls && d.x > w + 12) d.x -= w + 24;
      const out = d.life <= 0 || d.y > bottom || d.y < PAN_TOP || d.x < -12 || d.x > w + 12;
      if (out) {
        if (pool.length > target) pool.splice(i, 1);
        else pool[i] = this.spawn(false);
      }
    }
    // Drops added as the pool grows (more weather, a bigger screen) start anywhere, not as a front.
    while (pool.length < target) pool.push(this.spawn(true));
  }

  private spawn(anywhere: boolean): Drop {
    const r = this.rnd, w = this.w, h = this.h, wind = this.wind;
    const depth = 0.4 + r() * 0.6;
    const t = this.type;
    const phase = r() * Math.PI * 2;
    // Spawn upwind of the screen edge so slanted streaks cover the far side.
    const x = r() * (w + 24) - 12 - wind * 10;
    if (t === "rain") {
      return { x, y: anywhere ? r() * h : -8 - r() * 10, vx: wind * 1.2 * depth, vy: (2.3 + r() * 0.8) * depth, depth, life: 200, hot: false, phase };
    }
    if (t === "snow") {
      return { x, y: anywhere ? r() * h : -4 - r() * 6, vx: wind * 0.45 * depth, vy: (0.35 + r() * 0.25) * depth, depth, life: 900, hot: false, phase };
    }
    if (t === "dust") {
      const dir = wind === 0 ? -1 : wind > 0 ? 1 : -1;
      return {
        x: anywhere ? r() * w : dir > 0 ? -8 - r() * 10 : w + 8 + r() * 10,
        y: r() * h,
        vx: (wind * 2.2 + 0.6 * dir) * depth,
        vy: (0.1 + (r() - 0.5) * 0.25) * depth,
        depth,
        life: 140,
        hot: false,
        phase,
      };
    }
    if (t === "firefly") {
      return {
        x: r() * w,
        y: h * (0.28 + r() * 0.68),
        vx: (r() - 0.5) * 0.25,
        vy: (r() - 0.5) * 0.2,
        depth,
        life: 240 + Math.floor(r() * 360),
        hot: true,
        phase,
      };
    }
    // Ash: drifts up and across, a fraction are hot embers.
    return {
      x, y: anywhere ? r() * h : h + 4 + r() * 6,
      vx: (wind * 0.5 + (r() - 0.5) * 0.2) * depth, vy: -(0.15 + r() * 0.25) * depth,
      depth, life: 300 + Math.floor(r() * 500), hot: r() < 0.3, phase,
    };
  }

  /** Shift screen-space drops opposite to camera panning (with depth parallax) and wrap across viewport edges. */
  pan(dx: number, dy: number): void {
    const t = this.type;
    if (t === "none" || this.pool.length === 0 || (dx === 0 && dy === 0)) return;
    const w = this.w, h = this.h;
    // The same band drops live in (spawn starts them up to 18 px above the top, and up to 22 px
    // upwind of a side): narrower, and every new drop would wrap to the far edge at the first pan.
    const xMin = -24, xSpan = w + 48;
    const yBottom = t === "ash" ? ASH_BOTTOM : PAN_BOTTOM;
    const yMin = PAN_TOP, ySpan = h + yBottom - PAN_TOP;
    const pool = this.pool;
    for (let i = 0; i < pool.length; i++) {
      const d = pool[i];
      let nx = d.x + dx * d.depth;
      let ny = d.y + dy * d.depth;
      if (dx !== 0 && (nx < xMin || nx >= xMin + xSpan)) nx = xMin + ((((nx - xMin) % xSpan) + xSpan) % xSpan);
      if (dy !== 0 && (ny < yMin || ny >= yMin + ySpan)) {
        ny = yMin + ((((ny - yMin) % ySpan) + ySpan) % ySpan);
        // Re-spread horizontally on off-screen vertical wraps so zero-wind panning doesn't loop the same columns.
        nx = xMin + this.rnd() * xSpan;
      }
      d.x = nx;
      d.y = ny;
    }
  }

  /** Draw into the framebuffer (call before post, after the 3D pass). */
  draw(fb: Framebuffer3D, ambient = 1, lights?: readonly WeatherLight[]): void {
    const t = this.type;
    if (t === "none" || this.pool.length === 0) return;
    const buf32 = fb.buf32, w = fb.w, h = fb.h, glow = fb.glow;
    const lit = lights?.length ?? 0;
    for (const d of this.pool) {
      let lr = ambient, lg = ambient, lb = ambient;
      for (let i = 0; i < lit; i++) {
        const L = lights![i], rad = L.rad, dx = d.x - L.x;
        if (dx >= rad || dx <= -rad) continue;
        const dy = d.y - L.y, d2 = dx * dx + dy * dy;
        if (d2 >= rad * rad) continue;
        const u = 1 - Math.sqrt(d2) / rad;
        const k = u * u * L.strength;
        lr += L.r * k;
        lg += L.g * k;
        lb += L.b * k;
      }
      if (t === "rain") {
        // Streak back along the velocity: near drops are longer and brighter.
        const len = 2 + d.depth * 4, a = 0.22 + d.depth * 0.3;
        if (d.ux === undefined) aim(d);
        const ux = d.ux!, uy = d.uy!;
        const cr = Math.min(255, Math.round(170 * lr)), cg = Math.min(255, Math.round(200 * lg)), cb = Math.min(255, Math.round(235 * lb));
        if (fb.gpuOnly) {
          fb.gpuOverlays.push({ kind: "line", x0: d.x, y0: d.y, x1: d.x - ux * len, y1: d.y - uy * len, r: cr, g: cg, b: cb, a });
        } else {
          for (let k = 0; k < len; k++) blend(buf32, w, h, d.x - ux * k, d.y - uy * k, cr, cg, cb, a * (1 - k / len));
        }
      } else if (t === "snow") {
        const a = 0.45 + d.depth * 0.45;
        const cr = Math.min(255, Math.round(240 * lr)), cg = Math.min(255, Math.round(244 * lg)), cb = Math.min(255, Math.round(255 * lb));
        if (fb.gpuOnly) {
          fb.gpuOverlays.push({ kind: "dot", x: d.x, y: d.y, w: d.depth > 0.85 ? 2 : 1, r: cr, g: cg, b: cb, a });
        } else {
          blend(buf32, w, h, d.x, d.y, cr, cg, cb, a);
          if (d.depth > 0.85) blend(buf32, w, h, d.x + 1, d.y, cr, cg, cb, a * 0.6);
        }
      } else if (t === "dust") {
        const len = 2 + d.depth * 2, a = 0.2 + d.depth * 0.24;
        if (d.ux === undefined) aim(d);
        const ux = d.ux!, uy = d.uy!;
        const cr = Math.min(255, Math.round(224 * lr)), cg = Math.min(255, Math.round(192 * lg)), cb = Math.min(255, Math.round(146 * lb));
        if (fb.gpuOnly) {
          fb.gpuOverlays.push({ kind: "line", x0: d.x, y0: d.y, x1: d.x - ux * len, y1: d.y - uy * len, r: cr, g: cg, b: cb, a });
        } else {
          for (let k = 0; k < len; k++) blend(buf32, w, h, d.x - ux * k, d.y - uy * k, cr, cg, cb, a * (1 - k / len));
        }
      } else if (t === "firefly") {
        const s = Math.sin(d.life * 0.08 + d.phase);
        const tw = s > 0 ? s * s * s * s : 0;
        if (tw < 0.05) continue;
        const a = (0.3 + 0.65 * tw) * Math.min(1, d.life / 40);
        if (fb.gpuOnly) {
          fb.gpuOverlays.push({ kind: "dot", x: d.x, y: d.y, w: 1, r: 185, g: 255, b: 110, a });
          fb.gpuBlooms.push({ x: d.x, y: d.y, rad: 6, r: 185, g: 255, b: 110, v: 0.45 * tw * d.depth });
        } else {
          blend(buf32, w, h, d.x, d.y, 185, 255, 110, a);
          if (glow) {
            const xi = d.x | 0, yi = d.y | 0;
            if (xi >= 0 && yi >= 0 && xi < w && yi < h) {
              const gv = Math.round(190 * tw * d.depth);
              if (gv > glow[yi * w + xi]) glow[yi * w + xi] = gv;
              fb.glowDirty = true;
            }
          }
        }
      } else {
        const fade = Math.min(1, d.life / 60);
        if (d.hot) {
          if (fb.gpuOnly) {
            fb.gpuOverlays.push({ kind: "dot", x: d.x, y: d.y, w: 1, r: 255, g: 140, b: 50, a: 0.85 * fade });
            fb.gpuBlooms.push({ x: d.x, y: d.y, rad: 6, r: 255, g: 140, b: 50, v: 0.4 * fade * d.depth });
          } else {
            blend(buf32, w, h, d.x, d.y, 255, 140, 50, 0.85 * fade);
            if (glow) {
              const xi = d.x | 0, yi = d.y | 0;
              if (xi >= 0 && yi >= 0 && xi < w && yi < h) {
                const gv = Math.round(170 * fade * d.depth);
                if (gv > glow[yi * w + xi]) glow[yi * w + xi] = gv;
                fb.glowDirty = true;
              }
            }
          }
        } else {
          const cr = Math.min(255, Math.round(120 * lr)), cg = Math.min(255, Math.round(112 * lg)), cb = Math.min(255, Math.round(108 * lb));
          if (fb.gpuOnly) {
            fb.gpuOverlays.push({ kind: "dot", x: d.x, y: d.y, w: 1, r: cr, g: cg, b: cb, a: 0.5 * fade });
          } else {
            blend(buf32, w, h, d.x, d.y, cr, cg, cb, 0.5 * fade);
          }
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

interface WorldFirefly {
  x: number;
  y: number;
  zOff: number;
  vx: number;
  vy: number;
  phase: number;
  life: number;
  maxLife: number;
}

/**
 * World-space twinkling fireflies projected through the active 3D camera and
 * Z-tested against `fb.zbuf`, so moving the camera leaves fireflies anchored
 * in the world rather than glued to the lens. Pure TypeScript, 0 painter calls.
 */
export class WorldFireflies {
  private readonly pool: WorldFirefly[] = [];
  private readonly rnd: () => number;

  constructor(readonly cap = 28, seed = 19) {
    this.rnd = mulberry32(seed);
  }

  get count(): number {
    return this.pool.length;
  }

  clear(): void {
    this.pool.length = 0;
  }

  private spawn(cx: number, cy: number, radius: number): WorldFirefly {
    const r = this.rnd;
    const a = r() * Math.PI * 2;
    const dist = 20 + Math.sqrt(r()) * Math.max(8, radius - 20);
    const maxLife = 180 + Math.floor(r() * 240);
    return {
      x: cx + Math.cos(a) * dist,
      y: cy + Math.sin(a) * dist,
      zOff: 5 + r() * 14,
      vx: (r() - 0.5) * 0.22,
      vy: (r() - 0.5) * 0.22,
      phase: r() * Math.PI * 2,
      life: Math.floor(r() * maxLife),
      maxLife,
    };
  }

  step(active: boolean, cx: number, cy: number, radius: number, dt = 1): void {
    const pool = this.pool;
    if (!active) {
      for (let i = pool.length - 1; i >= 0; i--) {
        pool[i].life -= dt * 3;
        if (pool[i].life <= 0) pool.splice(i, 1);
      }
      return;
    }
    while (pool.length < this.cap) pool.push(this.spawn(cx, cy, radius));
    const maxR = radius * 1.25;
    const maxR2 = maxR * maxR;
    for (let i = 0; i < pool.length; i++) {
      const f = pool[i];
      f.life -= dt;
      f.x += (f.vx + Math.sin(f.life * 0.05 + f.phase) * 0.08) * dt;
      f.y += (f.vy + Math.cos(f.life * 0.06 + f.phase * 1.3) * 0.08) * dt;
      const dx = f.x - cx, dy = f.y - cy;
      if (f.life <= 0 || dx * dx + dy * dy > maxR2) {
        pool[i] = this.spawn(cx, cy, radius);
        pool[i].life = pool[i].maxLife;
      }
    }
  }

  draw(
    fb: Framebuffer3D,
    cam: Cam3D,
    heightAt: (x: number, y: number) => number,
    r = 185,
    g = 255,
    b = 110,
  ): void {
    if (this.pool.length === 0) return;
    const w = fb.w, h = fb.h, buf32 = fb.buf32, zbuf = fb.zbuf, glow = fb.glow;
    for (let i = 0; i < this.pool.length; i++) {
      const f = this.pool[i];
      const s = Math.sin(f.life * 0.08 + f.phase);
      const tw = s > 0 ? s * s * s * s : 0;
      if (tw < 0.05) continue;
      const wz = heightAt(f.x, f.y) + f.zOff + Math.sin(f.life * 0.07 + f.phase) * 1.2;
      const sp = worldToScreen(cam, f.x, f.y, wz, w, h, w, h);
      if (!sp) continue;
      const xi = sp.x | 0, yi = sp.y | 0;
      if (xi < 0 || yi < 0 || xi >= w || yi >= h) continue;
      const a = (0.3 + 0.65 * tw) * Math.min(1, f.life / 40);
      if (fb.gpuOnly) {
        fb.gpuBillboards.push({ x: f.x, y: f.y, z: wz, rx: 1.5, ry: 1.5, r, g, b, a, glow: 0.9 * tw });
        continue;
      }
      const idx = yi * w + xi;
      const occ = 1 / Math.max(1, sp.z - 2);
      if (zbuf[idx] > occ) continue;
      blend(buf32, w, h, xi, yi, r, g, b, a);
      if (glow) {
        const gv = Math.round(200 * tw);
        if (gv > glow[idx]) glow[idx] = gv;
        fb.glowDirty = true;
      }
    }
  }
}
