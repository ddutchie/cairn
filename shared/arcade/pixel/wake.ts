/**
 * Shared disturbance wake field and interactive Z-buffered ground fog
 * (realism slice 36 + slice 37 vegetation wake input).
 *
 * Pure TypeScript, no DOM. Driven by world-space movers, attacks, projectiles
 * and warm fire domes; zero painter calls.
 */
import { clamp } from "./kinds";
import { worldToScreen, type Cam3D, type Framebuffer3D, type RigPointLight } from "./raster3d";
import { mulberry32 } from "./terrain";

export interface WakeClearing {
  x: number;
  y: number;
  r: number;
  strength: number;
  /** Optional world-space motion velocity for directional fog swirl. */
  vx?: number;
  vy?: number;
}

export interface WakeBend {
  bx: number;
  by: number;
  bz: number;
}

interface WakeStamp {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  strength: number;
  age: number;
  maxAge: number;
  spring: boolean;
  /** A trail mark left behind a mover: never follows it, never bends props. */
  trail?: boolean;
}

/** Fixed-cap ring buffer of world-space motion wakes and disturbance stamps. */
export class WakeField {
  private readonly stamps: WakeStamp[] = [];
  private readonly order: WakeStamp[] = [];
  /** The stamps that bend props (all but trails), rebuilt after the list changes. */
  private readonly benders: WakeStamp[] = [];
  private bendersStale = false;

  constructor(readonly cap = 20) {}

  get count(): number {
    return this.stamps.length;
  }

  clear(): void {
    this.stamps.length = 0;
    this.benders.length = 0;
  }

  /** Advance all active wakes and expire old ones. */
  step(dt = 1): void {
    if (dt <= 0) return;
    const s = this.stamps;
    for (let i = s.length - 1; i >= 0; i--) {
      s[i].age += dt;
      if (s[i].age >= s[i].maxAge) {
        s.splice(i, 1);
        this.bendersStale = true;
      }
    }
  }

  /** Stamp a moving entity, melee cleave, or projectile wake into the field. */
  stamp(x: number, y: number, vx: number, vy: number, r: number, strength: number, maxAge = 105, spring = true): void {
    const s = this.stamps;
    const coalesceR2 = r * r * 0.14;
    for (let i = s.length - 1; i >= 0; i--) {
      const st = s[i];
      if (st.trail || st.age > 6 || st.spring !== spring) continue;
      const dx = st.x - x, dy = st.y - y;
      if (dx * dx + dy * dy <= coalesceR2) {
        st.x = x;
        st.y = y;
        st.vx = vx;
        st.vy = vy;
        st.r = Math.max(st.r, r);
        st.strength = Math.max(st.strength, strength);
        st.age = 0;
        st.maxAge = maxAge;
        return;
      }
    }
    this.push({ x, y, vx, vy, r, strength, age: 0, maxAge, spring });
  }

  /**
   * Leave a still mark behind a mover: the mist stays parted there and slowly
   * fills back in over `maxAge` steps. Unlike `stamp`, it never coalesces, so
   * the moving stamp can't drag it along.
   */
  trail(x: number, y: number, r: number, strength: number, maxAge: number): void {
    this.push({ x, y, vx: 0, vy: 0, r, strength, age: 0, maxAge, spring: false, trail: true });
  }

  /** Append, evicting the stamp closest to expiry when full (never the live mover stamp). */
  private push(st: WakeStamp): void {
    const s = this.stamps;
    if (s.length >= this.cap) {
      let worst = 0, worstK = -1;
      for (let i = 0; i < s.length; i++) {
        const k = s[i].age / s[i].maxAge;
        if (k > worstK) {
          worstK = k;
          worst = i;
        }
      }
      s.splice(worst, 1);
    }
    s.push(st);
    this.bendersStale = true;
  }

  /**
   * Populate `out` with static clearings (fires/lamps) plus decaying active
   * wakes, freshest first: the GPU fog and grass read only the first 16, so a
   * long trail loses its oldest, faintest marks rather than the live ones.
   */
  toClearings(out: WakeClearing[], extra?: readonly WakeClearing[]): void {
    out.length = 0;
    if (extra) {
      for (let i = 0; i < extra.length; i++) out.push(extra[i]);
    }
    const s = this.order;
    s.length = 0;
    for (let i = 0; i < this.stamps.length; i++) s.push(this.stamps[i]);
    s.sort((a, b) => a.age / a.maxAge - b.age / b.maxAge);
    for (let i = 0; i < s.length; i++) {
      const st = s[i];
      const decay = 1 - st.age / st.maxAge;
      if (decay <= 0.02) continue;
      out.push({ x: st.x, y: st.y, r: st.r, strength: clamp(st.strength * decay, 0, 1), vx: st.vx, vy: st.vy });
    }
  }

  /** Whether anything within `r` of a point could be bent; false means `bendAt` answers zero there. */
  reaches(x: number, y: number, r: number): boolean {
    const s = this.bending();
    for (let i = 0; i < s.length; i++) {
      const st = s[i], far = r + st.r, dx = x - st.x;
      if (dx > far || dx < -far) continue;
      const dy = y - st.y;
      if (dy <= far && dy >= -far) return true;
    }
    return false;
  }

  private bending(): readonly WakeStamp[] {
    const s = this.benders;
    if (this.bendersStale) {
      this.bendersStale = false;
      s.length = 0;
      for (const st of this.stamps) if (!st.trail) s.push(st);
    }
    return s;
  }

  /** Evaluate bending at a point. Cloth can ignore the still footprints that hold grass apart. */
  bendAt(x: number, y: number, calm: boolean, out: WakeBend, movingOnly = false): void {
    out.bx = 0;
    out.by = 0;
    out.bz = 0;
    const s = this.bending(), n = s.length;
    for (let i = 0; i < n; i++) {
      const st = s[i], r = st.r, dx = x - st.x;
      if (dx > r || dx < -r) continue;
      const dy = y - st.y;
      if (dy > r || dy < -r || (movingOnly && st.vx === 0 && st.vy === 0)) continue;
      const d2 = dx * dx + dy * dy;
      if (d2 >= r * r) continue;
      const d = Math.sqrt(d2);
      const u = 1 - d / r;
      const decay = 1 - st.age / st.maxAge;
      let f = u * u * st.strength * decay;
      if (!calm && st.spring) {
        f *= 1 + 0.34 * Math.cos(st.age * 0.28) * Math.exp(-st.age * 0.045);
      }
      if (d > 1e-3) {
        const inv = 1 / d;
        out.bx += (dx * inv * 4.8 + st.vx * 0.85) * f;
        out.by += (dy * inv * 4.8 + st.vy * 0.85) * f;
      } else {
        out.bx += st.vx * 0.95 * f;
        out.by += st.vy * 0.95 * f;
      }
      if (d < 9) {
        out.bz -= (1 - d / 9) * 3.8 * decay * st.strength;
      }
    }
    out.bx = clamp(out.bx, -10, 10);
    out.by = clamp(out.by, -10, 10);
    if (out.bz < -5.5) out.bz = -5.5;
  }
}

interface FogWisp {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rad: number;
  zOff: number;
  alpha: number;
  life: number;
  maxLife: number;
}

const BAYER4_FOG = new Uint8Array([0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]);

/**
 * Pool of Z-buffered swirling world-space ground-fog wisps that part around
 * fires and mover wakes without using any Canvas/Skia painter calls.
 */
export class GroundFog {
  private readonly pool: FogWisp[] = [];
  private readonly rnd: () => number;

  constructor(readonly cap = 28, seed = 7) {
    this.rnd = mulberry32(seed);
  }

  get count(): number {
    return this.pool.length;
  }

  clear(): void {
    this.pool.length = 0;
  }

  private spawn(cx: number, cy: number, radius: number): FogWisp {
    const r = this.rnd;
    const a = r() * Math.PI * 2;
    const dist = Math.sqrt(r()) * radius;
    const maxLife = 160 + Math.floor(r() * 140);
    return {
      x: cx + Math.cos(a) * dist,
      y: cy + Math.sin(a) * dist,
      vx: 0,
      vy: 0,
      rad: 22 + r() * 18,
      zOff: 2.5 + r() * 4.5,
      alpha: 0.2 + r() * 0.14,
      life: Math.floor(r() * maxLife),
      maxLife,
    };
  }

  step(
    cx: number,
    cy: number,
    radius: number,
    windX: number,
    windY: number,
    clearings: readonly WakeClearing[],
    calm: boolean,
    dt = 1,
  ): void {
    while (this.pool.length < this.cap) this.pool.push(this.spawn(cx, cy, radius));
    const maxR = radius * 1.18;
    const maxR2 = maxR * maxR;
    const driftX = calm ? 0 : windX;
    const driftY = calm ? 0 : windY;
    for (let i = 0; i < this.pool.length; i++) {
      const w = this.pool[i];
      w.life -= dt;
      const cdx = w.x - cx, cdy = w.y - cy;
      if (w.life <= 0 || cdx * cdx + cdy * cdy > maxR2) {
        this.pool[i] = this.spawn(cx, cy, radius);
        this.pool[i].life = this.pool[i].maxLife;
        continue;
      }
      w.vx = w.vx * 0.88 + driftX * 0.12;
      w.vy = w.vy * 0.88 + driftY * 0.12;
      for (let j = 0; j < clearings.length; j++) {
        const c = clearings[j];
        const pushR = c.r * 1.15, dx = w.x - c.x;
        if (dx > pushR || dx < -pushR) continue;
        const dy = w.y - c.y;
        if (dy > pushR || dy < -pushR) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 >= pushR * pushR || d2 < 1e-4) continue;
        const d = Math.sqrt(d2);
        const f = ((1 - d / pushR) * c.strength * (calm ? 0.25 : 0.65)) / d;
        // Outward displacement + subtle tangential curl.
        w.vx += (dx - dy * 0.35) * f;
        w.vy += (dy + dx * 0.35) * f;
      }
      w.vx = clamp(w.vx, -1.6, 1.6);
      w.vy = clamp(w.vy, -1.6, 1.6);
      w.x += w.vx * dt;
      w.y += w.vy * dt;
    }
  }

  /** Blend wisps directly into `fb.buf32` using `fb.zbuf` for occlusion. */
  draw(
    fb: Framebuffer3D,
    cam: Cam3D,
    heightAt: (x: number, y: number) => number,
    baseR: number,
    baseG: number,
    baseB: number,
    density: number,
    lights?: readonly RigPointLight[],
  ): void {
    if (density <= 0.01 || this.pool.length === 0) return;
    const w = fb.w, h = fb.h, buf32 = fb.buf32, zbuf = fb.zbuf;
    const farLim = cam.far * 0.86;
    const nLights = lights ? Math.min(4, lights.length) : 0;

    for (let i = 0; i < this.pool.length; i++) {
      const wp = this.pool[i];
      const gz = heightAt(wp.x, wp.y);
      const wz = gz + wp.zOff;
      const sp = worldToScreen(cam, wp.x, wp.y, wz, w, h, w, h);
      if (!sp || sp.z > farLim) continue;

      const lifeFrac = wp.life / wp.maxLife;
      const lifeEnv = lifeFrac < 0.2 ? lifeFrac / 0.2 : lifeFrac > 0.8 ? (1 - lifeFrac) / 0.2 : 1;
      const strength = wp.alpha * density * lifeEnv;
      if (strength <= 0.015) continue;

      const rx = clamp(wp.rad * sp.scale, 3, 18);
      const ry = Math.max(2, rx * 0.52);
      const x0 = Math.max(0, Math.floor(sp.x - rx)), x1 = Math.min(w - 1, Math.ceil(sp.x + rx));
      const y0 = Math.max(0, Math.floor(sp.y - ry)), y1 = Math.min(h - 1, Math.ceil(sp.y + ry));
      if (x0 > x1 || y0 > y1) continue;

      let fr = baseR, fg = baseG, fbCol = baseB;
      if (nLights > 0) {
        let lr = 0, lg = 0, lb = 0;
        for (let k = 0; k < nLights; k++) {
          const L = lights![k];
          const dx = wp.x - L.x, dy = wp.y - L.y;
          const d2 = dx * dx + dy * dy;
          if (d2 >= L.range * L.range) continue;
          const u = 1 - Math.sqrt(d2) / L.range;
          const s = u * u * L.intensity * 110;
          lr += L.r * s; lg += L.g * s; lb += L.b * s;
        }
        fr = Math.min(255, fr + lr);
        fg = Math.min(255, fg + lg);
        fbCol = Math.min(255, fbCol + lb);
      }

      if (fb.gpuOnly) {
        fb.gpuBillboards.push({
          x: wp.x, y: wp.y, z: wz,
          rx: wp.rad, ry: wp.rad * 0.52,
          r: fr | 0, g: fg | 0, b: fbCol | 0,
          a: clamp(strength * 0.42, 0, 0.30),
          glow: 0,
        });
        continue;
      }
      const irx2 = 1 / (rx * rx), iry2 = 1 / (ry * ry);
      const occ = 1 / Math.max(1, sp.z - 4);
      const scx = sp.x, scy = sp.y;
      for (let py = y0; py <= y1; py++) {
        const dy = py + 0.5 - scy;
        const dyTerm = dy * dy * iry2;
        if (dyTerm >= 1) continue;
        const row = py * w;
        const bo = (py & 3) << 2;
        for (let px = x0; px <= x1; px++) {
          const idx = row + px;
          if (zbuf[idx] > occ) continue;
          const dx = px + 0.5 - scx;
          const d2 = dx * dx * irx2 + dyTerm;
          if (d2 >= 1) continue;
          const fall = 1 - d2;
          const a = strength * fall * fall;
          // Ordered threshold jitter keeps soft edges band-free without costly per-pixel float blending overhead.
          if (a * 16 < BAYER4_FOG[bo | (px & 3)] * 0.25) continue;
          const k = clamp(a * 1.15, 0, 0.42);
          const c = buf32[idx];
          const cr = c & 255, cg = (c >>> 8) & 255, cb = (c >>> 16) & 255;
          const nr = (cr + (fr - cr) * k) | 0;
          const ng = (cg + (fg - cg) * k) | 0;
          const nb = (cb + (fbCol - cb) * k) | 0;
          buf32[idx] = ((255 << 24) | (nb << 16) | (ng << 8) | nr) >>> 0;
        }
      }
    }
  }
}
