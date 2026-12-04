/**
 * The overlay map's fog of war: a coarse grid over the valley, revealed in a
 * circle around the hero as they walk, and kept in the save as a hex string.
 * The fire's clearing and the roads are known from the start. Pure.
 */
import { WORLD_R } from "./tuning";

/** One cell's side, in world units. */
export const FOG_CELL = 32;
/** How far the hero sees ground around them, in world units. */
export const FOG_SIGHT = 150;
/** How wide a band along the roads the map knows from the start, in world units. */
export const FOG_ROAD = 40;
const SIDE = Math.ceil((WORLD_R * 2) / FOG_CELL);

export class Fog {
  readonly side = SIDE;
  readonly bits = new Uint8Array(Math.ceil((SIDE * SIDE) / 8));
  /** The fire's clearing and the roads have been revealed (a new run's first step does it). */
  seeded = false;

  private cell(x: number, y: number): number {
    const cx = Math.floor((x + WORLD_R) / FOG_CELL), cy = Math.floor((y + WORLD_R) / FOG_CELL);
    if (cx < 0 || cy < 0 || cx >= SIDE || cy >= SIDE) return -1;
    return cy * SIDE + cx;
  }

  /** Whether cell (cx, cy) of the grid has been revealed. */
  knownCell(cx: number, cy: number): boolean {
    if (cx < 0 || cy < 0 || cx >= SIDE || cy >= SIDE) return false;
    const i = cy * SIDE + cx;
    return (this.bits[i >> 3] & (1 << (i & 7))) !== 0;
  }

  known(x: number, y: number): boolean {
    const i = this.cell(x, y);
    return i >= 0 && (this.bits[i >> 3] & (1 << (i & 7))) !== 0;
  }

  /** Reveals every cell whose centre lies within `r` of (x, y). */
  reveal(x: number, y: number, r: number): void {
    const c0 = Math.floor((x - r + WORLD_R) / FOG_CELL), c1 = Math.floor((x + r + WORLD_R) / FOG_CELL);
    const r0 = Math.floor((y - r + WORLD_R) / FOG_CELL), r1 = Math.floor((y + r + WORLD_R) / FOG_CELL);
    for (let cy = Math.max(0, r0); cy <= Math.min(SIDE - 1, r1); cy++) {
      for (let cx = Math.max(0, c0); cx <= Math.min(SIDE - 1, c1); cx++) {
        const mx = (cx + 0.5) * FOG_CELL - WORLD_R, my = (cy + 0.5) * FOG_CELL - WORLD_R;
        if ((mx - x) ** 2 + (my - y) ** 2 > r * r) continue;
        const i = cy * SIDE + cx;
        this.bits[i >> 3] |= 1 << (i & 7);
      }
    }
  }

  /** Reveals a band along a segment (a road). */
  revealLine(x0: number, y0: number, x1: number, y1: number, r: number): void {
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (FOG_CELL / 2)));
    for (let i = 0; i <= n; i++) this.reveal(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, r);
  }

  /** The share of the valley explored, 0 to 1. */
  explored(): number {
    let n = 0;
    for (let i = 0; i < SIDE * SIDE; i++) if (this.bits[i >> 3] & (1 << (i & 7))) n++;
    return n / (SIDE * SIDE);
  }

  encode(): string {
    let s = "";
    for (const b of this.bits) s += b.toString(16).padStart(2, "0");
    return s;
  }

  /** A fog from a save's string; a string of the wrong length (a changed grid) gives a fresh fog. */
  static decode(hex: string | undefined): Fog {
    const fog = new Fog();
    if (!hex || hex.length !== fog.bits.length * 2 || !/^[0-9a-f]*$/.test(hex)) return fog;
    for (let i = 0; i < fog.bits.length; i++) fog.bits[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    fog.seeded = true;
    return fog;
  }
}
