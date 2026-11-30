/**
 * Transient point-light flash pool for the software 3D rasterizer (realism slice 30),
 * after cinderwatch's `lightFlash` (`40-fx.js`): pops brief quadratic-decay flashes
 * on spells, kills, fire boosts, and gem pickups without evicting primary lights.
 *
 * Pure TypeScript, no DOM.
 */
import type { RigPointLight } from "./raster3d";

interface FlashSlot {
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
  intensity: number;
  range: number;
  age: number;
  duration: number;
}

export class LightFlashPool {
  private readonly slots: FlashSlot[];

  constructor(readonly cap = 4) {
    this.slots = Array.from({ length: Math.max(1, cap | 0) }, () => ({
      x: 0, y: 0, z: 0, r: 1, g: 1, b: 1, intensity: 0, range: 1, age: 1, duration: 1,
    }));
  }

  get activeCount(): number {
    let n = 0;
    for (const s of this.slots) if (s.age < s.duration && s.intensity > 0) n++;
    return n;
  }

  clear(): void {
    for (const s of this.slots) {
      s.age = 1;
      s.duration = 1;
      s.intensity = 0;
    }
  }

  add(x: number, y: number, z: number, r: number, g: number, b: number, intensity: number, durationTicks: number, range: number): void {
    if (intensity <= 0 || durationTicks <= 0 || range <= 0) return;
    let best = this.slots[0];
    let bestScore = Infinity;
    for (const s of this.slots) {
      if (s.age >= s.duration || s.intensity <= 0) {
        best = s;
        break;
      }
      const k = 1 - s.age / s.duration;
      const cur = s.intensity * k * k;
      if (cur < bestScore) {
        bestScore = cur;
        best = s;
      }
    }
    best.x = x;
    best.y = y;
    best.z = z;
    best.r = r;
    best.g = g;
    best.b = b;
    best.intensity = intensity;
    best.range = range;
    best.age = 0;
    best.duration = durationTicks;
  }

  step(ticks = 1): void {
    if (ticks <= 0) return;
    for (const s of this.slots) {
      if (s.age < s.duration) s.age += ticks;
    }
  }

  /**
   * Append live quadratic-decaying flashes to `pts` (bounded by `maxTotal`).
   * If `pts` is already near/at `maxTotal`, replaces trailing auxiliary slots
   * (preserving index 0 = primary fire/rider light).
   */
  appendTo(pts: RigPointLight[], maxTotal = 8): void {
    const active: RigPointLight[] = [];
    for (const s of this.slots) {
      if (s.age >= s.duration || s.intensity <= 0) continue;
      const u = 1 - s.age / s.duration;
      const intensity = s.intensity * u * u;
      if (intensity <= 0.01) continue;
      active.push({ x: s.x, y: s.y, z: s.z, r: s.r, g: s.g, b: s.b, intensity, range: s.range });
    }
    if (!active.length || maxTotal <= 0) return;
    active.sort((a, b) => b.intensity - a.intensity);
    const keep = Math.min(active.length, maxTotal);
    const reserve = Math.min(keep, 2, Math.max(0, maxTotal - 1));
    if (pts.length + keep > maxTotal) {
      const trimTo = Math.max(pts.length > 0 ? 1 : 0, maxTotal - reserve);
      if (pts.length > trimTo) pts.length = trimTo;
    }
    for (let i = 0; i < keep && pts.length < maxTotal; i++) {
      pts.push(active[i]);
    }
  }
}
