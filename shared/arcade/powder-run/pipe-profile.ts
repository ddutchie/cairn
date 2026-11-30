import { clamp } from "../pixel/kinds";

export const PIPE_HALF_W = 86;

export const PIPE_WALL_H = 44;

/** U-shaped halfpipe cross-section height at lateral x (world Z). */
export function pipeWallZ(x: number): number {
  const u = clamp(Math.abs(x) / PIPE_HALF_W, 0, 1);
  return Math.pow(u, 2.3) * PIPE_WALL_H;
}

/** Halfpipe floor/wall Z at world (x, y) — gentle continuous downhill slope. */
export function pipeHeightAt(x: number, y: number): number {
  return Math.max(0, 380 - y * 0.11) + pipeWallZ(x);
}
