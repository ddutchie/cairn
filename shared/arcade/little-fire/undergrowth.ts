/**
 * Undergrowth and path-side fences: bushes, ferns, berry bushes and mossy
 * rocks filling the ground between the trees, and weathered fence runs along
 * the edges of the paths.
 *
 * Placed from position hashes on a jittered grid (like `decor.ts`), so it is
 * the same every time for a world and never draws on the world's random
 * numbers. It isn't part of the world layout either: the renderer builds it
 * when a world appears and nothing in the sim reads it, so runs and saves are
 * unchanged. None of it blocks movement.
 *
 * Pure TypeScript, no DOM.
 */
import type { PropKind } from "../pixel/props";
import { hash2 } from "../pixel/terrain";
import type { DecorProp, DecorSource } from "./decor";
import type { TerrainZone } from "./sim";

const UNDERGROWTH: Record<TerrainZone, { density: number; kinds: [PropKind, number][] }> = {
  clearing: { density: 0.2, kinds: [["bush", 3], ["berry", 1.5], ["mossrock", 1], ["fern", 0.6]] },
  woods: { density: 0.36, kinds: [["fern", 4], ["bush", 3], ["berry", 1.5], ["mossrock", 2]] },
  hollow: { density: 0.28, kinds: [["fern", 3], ["mossrock", 2], ["bush", 1]] },
  ruins: { density: 0.24, kinds: [["bush", 2], ["mossrock", 2], ["fern", 1], ["berry", 0.5]] },
  crags: { density: 0.1, kinds: [["mossrock", 1], ["bush", 0.5]] },
  cavern: { density: 0.14, kinds: [["fern", 1], ["mossrock", 1]] },
};

function pick(zone: TerrainZone, h1: number, h2: number): PropKind | null {
  const t = UNDERGROWTH[zone] ?? UNDERGROWTH.woods;
  if (h1 >= t.density) return null;
  let sum = 0;
  for (const [, w] of t.kinds) sum += w;
  let p = h2 * sum;
  for (const [k, w] of t.kinds) if ((p -= w) < 0) return k;
  return t.kinds[t.kinds.length - 1][0];
}

export interface UndergrowthSource extends DecorSource {
  decor: readonly { x: number; y: number }[];
  fences: readonly { ax: number; ay: number; bx: number; by: number }[];
  /** Road centre lines, [ax, ay, bx, by]. */
  roads: readonly (readonly [number, number, number, number])[];
  /** Round areas to leave bare (the village clearing). */
  keepOut?: readonly { x: number; y: number; r: number }[];
}

const CELL = 26;
/** Distance between fence runs along a road. */
const FENCE_STEP = 30;
/** A road's half-width (`Terrain.isDirtPath`), and how far past its edge a fence stands. */
const ROAD_HALF = 20;
const FENCE_OFF = 4;

export function placeUndergrowth(s: UndergrowthSource, worldR: number): DecorProp[] {
  const out: DecorProp[] = [];
  const lim = worldR - 18;
  const salt = ((s.seed ?? 0) >>> 0) % 9973;
  const blockers: [number, number, number][] = [
    ...s.trees.map((t) => [t.x, t.y, 9] as [number, number, number]),
    ...s.rocks.map((r) => [r.x, r.y, 11] as [number, number, number]),
    ...s.npcs.map((n) => [n.fireX, n.fireY, 30] as [number, number, number]),
    ...s.decor.map((d) => [d.x, d.y, 9] as [number, number, number]),
  ];
  // Bucket the blockers so each test looks at a few, not thousands.
  const B = 32, grid = new Map<number, [number, number, number][]>();
  const key = (gx: number, gy: number) => gx * 4096 + gy;
  for (const b of blockers) {
    const k = key(Math.floor(b[0] / B), Math.floor(b[1] / B));
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(b);
  }
  const blocked = (x: number, y: number, pad = 0) => {
    const gx = Math.floor(x / B), gy = Math.floor(y / B);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      for (const [bx, by, br] of grid.get(key(gx + i, gy + j)) ?? []) if ((x - bx) ** 2 + (y - by) ** 2 < (br + pad) ** 2) return true;
    }
    return false;
  };
  const nearCamp = (x: number, y: number) =>
    Math.hypot(x - s.fire.x, y - s.fire.y) < 42 || Math.hypot(x - s.tent.x, y - s.tent.y) < 26 ||
    (s.keepOut ?? []).some((k) => (x - k.x) ** 2 + (y - k.y) ** 2 < k.r * k.r);
  const nearPath = (x: number, y: number, d: number) =>
    s.isDirtPath(x, y) || s.isDirtPath(x + d, y) || s.isDirtPath(x - d, y) || s.isDirtPath(x, y + d) || s.isDirtPath(x, y - d);

  for (let gx = -lim; gx < lim; gx += CELL) {
    for (let gy = -lim; gy < lim; gy += CELL) {
      const i = Math.round(gx / CELL), j = Math.round(gy / CELL);
      const x = gx + hash2(i, j, 301 + salt) * CELL, y = gy + hash2(i, j, 302 + salt) * CELL;
      if (Math.abs(x) > lim || Math.abs(y) > lim) continue;
      const kind = pick(s.zoneAt(x, y), hash2(i, j, 303 + salt), hash2(i, j, 304 + salt));
      if (!kind || s.isWater(x, y) || nearCamp(x, y) || nearPath(x, y, 6) || blocked(x, y)) continue;
      // Ferns and bushes stay out of the shallows at the river's edge.
      if (s.isWater(x + 8, y) || s.isWater(x - 8, y) || s.isWater(x, y + 8) || s.isWater(x, y - 8)) continue;
      out.push({
        kind,
        v: Math.floor(hash2(i, j, 305 + salt) * 4),
        x, y, z: s.groundHeight(x, y),
        yaw: hash2(i, j, 306 + salt) * Math.PI * 2,
        s: (kind === "mossrock" ? 1 : 1.25) + hash2(i, j, 307 + salt) * 0.45,
      });
    }
  }

  // Fences: short weathered runs beside the roads, now on one side, now the
  // other, with gaps between.
  const fenceAt = s.fences.map((f) => [(f.ax + f.bx) / 2, (f.ay + f.by) / 2] as const);
  s.roads.forEach(([ax, ay, bx, by], ri) => {
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 30) return;
    const ux = (bx - ax) / len, uy = (by - ay) / len;
    const yaw = Math.atan2(uy, ux);
    for (let k = 0, d = 20; d < len - 20; k++, d += FENCE_STEP) {
      if (hash2(ri, k, 311 + salt) > 0.7) continue;
      const side = hash2(ri, k, 312 + salt) < 0.5 ? -1 : 1;
      const off = ROAD_HALF + FENCE_OFF + hash2(ri, k, 313 + salt) * 3;
      const x = ax + ux * d - uy * off * side, y = ay + uy * d + ux * off * side;
      const ex = ux * 10, ey = uy * 10;
      if (Math.abs(x) > lim || Math.abs(y) > lim || nearCamp(x, y)) continue;
      if (s.isDirtPath(x, y) || s.isDirtPath(x + ex, y + ey) || s.isDirtPath(x - ex, y - ey)) continue;
      if (s.isWater(x, y) || s.isWater(x + ex, y + ey) || s.isWater(x - ex, y - ey)) continue;
      if (blocked(x, y)) continue;
      if (fenceAt.some(([fx, fy]) => (fx - x) ** 2 + (fy - y) ** 2 < 40 * 40)) continue;
      const z = Math.min(s.groundHeight(x + ex, y + ey), s.groundHeight(x, y), s.groundHeight(x - ex, y - ey));
      out.push({ kind: "brokenfence", v: Math.floor(hash2(ri, k, 314 + salt) * 4), x, y, z, yaw: yaw + (hash2(ri, k, 315 + salt) - 0.5) * 0.2, s: 1 });
    }
  });
  return out;
}
