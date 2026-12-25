/** What the valley's rocks block, for the hero and the foes. */
import type { RockProp } from "./sim";

const CELL = 64;
/** Foes look no further than this from a rock's middle, along either axis. */
export const ROCK_REACH = 32;

/** How far a rock blocks from its middle. Flowers block nothing. */
export function rockRadius(r: RockProp): number {
  switch (r.kind) {
    case "flower": return 0;
    case "cavern-arch": return 24 * r.scale;
    case "crag": return 14 * r.scale;
    case "ruin": return r.variant === 1 ? 13 : (r.variant === 4 ? 12 : 8.5) * r.scale;
    case "crystal": return 7.5 * r.scale;
    default: return 9.5 * r.scale;
  }
}

interface RockGrid { count: number; cells: Map<number, RockProp[]> }
const grids = new WeakMap<readonly RockProp[], RockGrid>();
const NONE: readonly RockProp[] = [];
const cellKey = (gx: number, gy: number) => (gx + 4096) * 8192 + gy + 4096;

/** The rocks that can block at (x, y), in list order. Rocks stand still, so the grid lasts until some are cleared away. */
export function rocksNear(rocks: readonly RockProp[], x: number, y: number): readonly RockProp[] {
  let grid = grids.get(rocks);
  if (grid?.count !== rocks.length) {
    grid = { count: rocks.length, cells: new Map() };
    grids.set(rocks, grid);
    for (const r of rocks) {
      if (r.kind === "flower") continue;
      const reach = Math.max(ROCK_REACH, rockRadius(r));
      const x1 = Math.floor((r.x + reach) / CELL), y1 = Math.floor((r.y + reach) / CELL);
      for (let gx = Math.floor((r.x - reach) / CELL); gx <= x1; gx++) {
        for (let gy = Math.floor((r.y - reach) / CELL); gy <= y1; gy++) {
          const key = cellKey(gx, gy), cell = grid.cells.get(key);
          if (cell) cell.push(r); else grid.cells.set(key, [r]);
        }
      }
    }
  }
  return grid.cells.get(cellKey(Math.floor(x / CELL), Math.floor(y / CELL))) ?? NONE;
}
