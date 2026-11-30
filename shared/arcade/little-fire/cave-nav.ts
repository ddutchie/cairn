import { CAVE_TILE, caveCellKey } from "./cave";
import { CAVE_STEP } from "./cave-relief";

type Floor = ReadonlyMap<number, { x: number; y: number; z: number }>;

/** Half-width of the solid lip on each side of a cliff edge. Wider than any single move step. */
const RIM = 3;

/**
 * True when (x, y) sits on the lip of a cliff: within `RIM` of a tile edge
 * whose two sides differ by more than a tread. Both sides of the edge are
 * solid, so walkers neither climb a ledge nor step off one; ramps are the way
 * between levels. Sight lines ignore this (shots carry over a ledge).
 */
export function onCliffLip(floor: Floor, x: number, y: number): boolean {
  const column = Math.floor(x / CAVE_TILE), row = Math.floor(y / CAVE_TILE);
  const cell = floor.get(caveCellKey(column, row));
  if (!cell) return false;
  const lx = x - column * CAVE_TILE, ly = y - row * CAVE_TILE;
  const drop = (dc: number, dr: number) => {
    const other = floor.get(caveCellKey(column + dc, row + dr));
    return !!other && Math.abs(other.z - cell.z) > CAVE_STEP;
  };
  return (lx < RIM && drop(-1, 0)) || (lx > CAVE_TILE - RIM && drop(1, 0))
    || (ly < RIM && drop(0, -1)) || (ly > CAVE_TILE - RIM && drop(0, 1));
}

/** Whether a walker can cross directly between two neighbouring tiles. */
export function caveStepOk(floor: Floor, a: { z: number }, column: number, row: number, maxStep = CAVE_STEP): boolean {
  const b = floor.get(caveCellKey(column, row));
  return !!b && Math.abs(b.z - a.z) <= maxStep;
}

/**
 * Whether a diagonal step from (column, row) by (dc, dr) is legal: both tiles
 * it squeezes between must be one tread from the start and from the end, or
 * the corner holds a cliff lip.
 */
function diagonalOk(floor: Floor, here: { z: number }, column: number, row: number, dc: number, dr: number, maxStep: number): boolean {
  const to = floor.get(caveCellKey(column + dc, row + dr));
  if (!to) return false;
  return caveStepOk(floor, here, column + dc, row, maxStep) && caveStepOk(floor, here, column, row + dr, maxStep)
    && caveStepOk(floor, to, column + dc, row, maxStep) && caveStepOk(floor, to, column, row + dr, maxStep);
}

const NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

/**
 * Breadth-first step distances (in tiles) from a goal over the tread graph,
 * out to `radius` tiles. `open(column, row)` vetoes tiles a walker can't use
 * (closed gates, the flooded crossing). Diagonals need both orthogonal tiles
 * open so paths never cut a cliff corner.
 */
export class CaveFlow {
  readonly dist = new Map<number, number>();
  goalKey = -1;

  /** Tallest step a walker of this field takes; `Infinity` for a climber that scales cliffs. */
  constructor(readonly maxStep = CAVE_STEP) {}

  build(floor: Floor, goalX: number, goalY: number, radius: number, open: (column: number, row: number) => boolean): void {
    const step = this.maxStep;
    const dist = this.dist;
    dist.clear();
    const gc = Math.floor(goalX / CAVE_TILE), gr = Math.floor(goalY / CAVE_TILE);
    this.goalKey = caveCellKey(gc, gr);
    if (!floor.has(this.goalKey)) return;
    const queueC = [gc], queueR = [gr];
    dist.set(this.goalKey, 0);
    for (let i = 0; i < queueC.length; i++) {
      const c = queueC[i], r = queueR[i];
      const cell = floor.get(caveCellKey(c, r))!;
      const d = dist.get(caveCellKey(c, r))!;
      if (d >= radius) continue;
      for (const [dc, dr] of NEIGHBOURS) {
        const nc = c + dc, nr = r + dr;
        const key = caveCellKey(nc, nr);
        if (dist.has(key) || !open(nc, nr) || !caveStepOk(floor, cell, nc, nr, step)) continue;
        if (dc && dr && (!diagonalOk(floor, cell, c, r, dc, dr, step) || !open(nc, r) || !open(c, nr))) continue;
        dist.set(key, d + 1);
        queueC.push(nc);
        queueR.push(nr);
      }
    }
  }

  /**
   * The next point to head for from (x, y): the centre of the tile `lead`
   * steps further downhill, or null when (x, y) is off the field or already
   * beside the goal.
   */
  next(floor: Floor, x: number, y: number, lead = 2): { x: number; y: number } | null {
    let c = Math.floor(x / CAVE_TILE), r = Math.floor(y / CAVE_TILE);
    let d = this.dist.get(caveCellKey(c, r));
    if (d === undefined || d <= 1) return null;
    // Look ahead only while the path keeps its heading: past a turn, the straight
    // line to a further tile cuts the corner, and beside a cliff that corner is a lip.
    const sc = c, sr = r;
    let firstC = c, firstR = r;
    let heading = -1;
    for (let step = 0; step < lead && d > 0; step++) {
      let best = -1, bc = c, br = r, bestDir = -1;
      const here = floor.get(caveCellKey(c, r));
      if (!here) break;
      for (let n = 0; n < NEIGHBOURS.length; n++) {
        const [dc, dr] = NEIGHBOURS[n];
        const nd = this.dist.get(caveCellKey(c + dc, r + dr));
        // Only a legal tread: a lower-distance tile across a cliff is another level's route.
        if (nd === undefined || nd >= d || !caveStepOk(floor, here, c + dc, r + dr, this.maxStep)) continue;
        if (dc && dr && !diagonalOk(floor, here, c, r, dc, dr, this.maxStep)) continue;
        // Ties keep the current heading, so straight runs lead further.
        if (best < 0 || nd < best || (nd === best && n === heading)) {
          best = nd; bc = c + dc; br = r + dr; bestDir = n;
        }
      }
      if (best < 0 || (heading >= 0 && bestDir !== heading)) break;
      if (heading < 0) {
        firstC = bc; firstR = br;
      }
      heading = bestDir;
      c = bc; r = br; d = best;
    }
    // A walker off its tile's centre can still graze a lip on the way: fall back
    // to the next tile's centre, then to its own tile's centre, which always
    // leads away from the edges.
    const centre = (column: number, row: number) => ({ x: (column + 0.5) * CAVE_TILE, y: (row + 0.5) * CAVE_TILE });
    // A climber has no lips to graze.
    if (this.maxStep === Infinity) return centre(c, r);
    for (const [column, row] of [[c, r], [firstC, firstR]]) {
      const point = centre(column, row);
      if (lineClear(floor, x, y, point.x, point.y)) return point;
    }
    // Already on that centre: take the next step anyway and let the walker's slide handle it.
    const home = centre(sc, sr);
    return Math.hypot(home.x - x, home.y - y) > 1.5 ? home : centre(firstC, firstR);
  }
}

/** Whether a straight walk from (x0, y0) to (x1, y1) stays off every cliff lip. */
function lineClear(floor: Floor, x0: number, y0: number, x1: number, y1: number): boolean {
  const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 2);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    if (onCliffLip(floor, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t)) return false;
  }
  return true;
}
