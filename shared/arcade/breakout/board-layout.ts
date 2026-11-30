import { type EntityKind, clamp } from "../pixel/kinds";

export const BW = 26;

export const BH = 10;

export const GAP_X = 28;

export const GAP_Y = 12;

export const ROWS = 7;

export const MIN_COLS = 6;

export const MAX_COLS = 10;

/** Board shapes, in the order a run meets them. */
export const BOARDS: { name: string; has: (r: number, c: number, cols: number) => boolean }[] = [
  { name: "WALL", has: () => true },
  { name: "PYRAMID", has: (r, c, cols) => Math.abs(c - (cols - 1) / 2) <= Math.max(0.5, ((r + 1) * cols) / (2 * ROWS)) },
  { name: "PILLARS", has: (r, c) => c % 3 !== 2 || r === 0 },
  { name: "DIAMOND", has: (r, c, cols) => Math.abs(c - (cols - 1) / 2) / (cols / 2) + Math.abs(r - 3) / 4 <= 1.05 },
  { name: "VAULT", has: (r, c, cols) => r === 0 || r === 4 || c === 0 || c === cols - 1 || (r === 2 && c % 2 === 1) },
];

export interface Brick {
  /** Hits left. */
  hp: number;
  overdue?: boolean;
  /** A high-priority task: two hits, worth one more. */
  high?: boolean;
  x: number;
  y: number;
  kind: EntityKind;
  label: string;
  ph: number;
}

/**
 * Shift surviving bricks by `dx` when the playfield width changes; if any
 * surviving brick falls outside `[left + BW / 2 + 2, left + span - BW / 2 - 2]`,
 * reflow the surviving bricks cleanly inside the playfield so every brick
 * remains visible and hittable.
 */
export function fitBricksToWidth(bricks: Brick[], dx: number, span: number, left = 0, by0 = 44, padY = 296, dy = 0): void {
  const minX = left + BW / 2 + 2;
  const maxX = left + span - BW / 2 - 2;
  // `dy` follows the ceiling when the HUD moves it, even when the columns still fit.
  for (const b of bricks) {
    b.x += dx;
    b.y += dy;
  }
  if (!bricks.length) return;
  const horizBad = bricks.some((b) => b.x < minX || b.x > maxX);
  // A taller HUD (or a shorter viewport) can push the last rows below the
  // paddle even when every column still fits, leaving bricks off-screen and
  // the board unwinnable. Reflow whenever either axis is out of bounds.
  const vertBad = bricks.some((b) => b.y < by0 || b.y > padY - BH);
  if (!horizBad && !vertBad) return;
  const cols = clamp(Math.floor((span - 8) / GAP_X), 1, MAX_COLS);
  const bx0 = left + (span - (cols - 1) * GAP_X) / 2;
  const rows = Math.ceil(bricks.length / cols);
  const maxSpanY = Math.max(BH, padY - 30 - by0);
  const gapY = (rows - 1) * GAP_Y > maxSpanY ? Math.max(BH, Math.floor(maxSpanY / Math.max(1, rows - 1))) : GAP_Y;
  for (let i = 0; i < bricks.length; i++) {
    bricks[i].x = bx0 + (i % cols) * GAP_X;
    bricks[i].y = by0 + Math.floor(i / cols) * gapY;
  }
}
