import { BAKE_CELL, BAKE_N, BAKE_R } from "../ground";

/** Sample the render lattice identically regardless of which cell requests a vertex first. */
export function createRenderHeightSampler(sample: (x: number, y: number) => number) {
  const span = BAKE_N + 1;
  const grid = new Float32Array(span * span).fill(NaN);
  const rim = new Map<number, number>();
  const vertex = (x: number, y: number): number => {
    const key = y * span + x;
    const cached = grid[key];
    if (!Number.isNaN(cached)) return cached;
    return grid[key] = Math.fround(sample(x * BAKE_CELL - BAKE_R, y * BAKE_CELL - BAKE_R));
  };
  return (x: number, y: number): number => {
    const gx = (x + BAKE_R) / BAKE_CELL, gy = (y + BAKE_R) / BAKE_CELL;
    if (gx < 0 || gy < 0 || gx >= BAKE_N || gy >= BAKE_N) {
      const margin = 100;
      if (!Number.isInteger(gx) || !Number.isInteger(gy) ||
          gx < -margin || gy < -margin || gx > BAKE_N + margin || gy > BAKE_N + margin) return sample(x, y);
      const key = (gx + margin) * (BAKE_N + 2 * margin + 1) + gy + margin;
      const cached = rim.get(key);
      if (cached !== undefined) return cached;
      const height = sample(x, y);
      rim.set(key, height);
      return height;
    }
    const i = gx | 0, j = gy | 0, u = gx - i, v = gy - j;
    const a = vertex(i, j);
    if (u === 0 && v === 0) return a;
    const b = vertex(i + 1, j), c = vertex(i, j + 1), d = vertex(i + 1, j + 1);
    return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
  };
}
