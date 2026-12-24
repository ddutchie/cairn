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
    // Read the lattice here and only call out for a vertex not sampled yet (NaN, never equal to itself).
    const key = j * span + i;
    let a = grid[key];
    if (a !== a) a = vertex(i, j);
    if (u === 0 && v === 0) return a;
    let b = grid[key + 1], c = grid[key + span], d = grid[key + span + 1];
    if (b !== b) b = vertex(i + 1, j);
    if (c !== c) c = vertex(i, j + 1);
    if (d !== d) d = vertex(i + 1, j + 1);
    return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
  };
}

const CEIL_R = 1280, CEIL_CELL = 32, CEIL_STEP = 8, CEIL_N = CEIL_R * 2 / CEIL_CELL;
const CEIL_SIDE = CEIL_CELL / CEIL_STEP + 1, CEIL_SAMPLES = CEIL_SIDE * CEIL_SIDE;
/** Room for what lies between two samples. */
const CEIL_SLACK = 2;

/**
 * A height the ground near (x, y) stays under, for passing over the many spots that are nowhere near
 * high enough to matter. A cell takes one sample each time it is asked for and answers Infinity until
 * it has them all, so walking into new country costs no more on any one frame.
 */
export function createGroundCeiling(sample: (x: number, y: number) => number) {
  const tops = new Float32Array(CEIL_N * CEIL_N).fill(-Infinity), taken = new Uint8Array(CEIL_N * CEIL_N);
  return (x: number, y: number): number => {
    const i = Math.floor((x + CEIL_R) / CEIL_CELL), j = Math.floor((y + CEIL_R) / CEIL_CELL);
    if (i < 0 || j < 0 || i >= CEIL_N || j >= CEIL_N) return Infinity;
    const cell = j * CEIL_N + i, n = taken[cell];
    if (n === CEIL_SAMPLES) return tops[cell] + CEIL_SLACK;
    taken[cell] = n + 1;
    const height = sample(i * CEIL_CELL - CEIL_R + (n % CEIL_SIDE) * CEIL_STEP, j * CEIL_CELL - CEIL_R + Math.floor(n / CEIL_SIDE) * CEIL_STEP);
    if (height > tops[cell]) tops[cell] = height;
    return Infinity;
  };
}
