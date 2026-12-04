import { CAVE_TILE, caveCellKey } from "./cave";
import { CAVE_STEP } from "./cave-relief";

type Cell = { x: number; y: number; z: number };
type Floor = ReadonlyMap<number, Cell>;
/** Bridge decks spanning floor tiles, keyed like the floor: two walkable levels on one tile. */
export type Decks = ReadonlyMap<number, Cell>;

const NO_DECKS: Decks = new Map();
const ORIGIN: Cell = { x: 0, y: 0, z: 0 };
/** Route-field key offset for a deck node, clear of every floor key. */
export const DECK_NODE = 2 ** 31;

/**
 * The surface a walker at height `z` stands on at a tile: a deck when the
 * walker is up at deck height, otherwise the floor beneath it. Without a
 * height it is the floor.
 */
export function caveSurfaceAt<T extends Cell>(floor: ReadonlyMap<number, T>, decks: ReadonlyMap<number, T>, key: number,
  z?: number): T | undefined {
  const deck = decks.get(key);
  return deck && z !== undefined && z >= deck.z - CAVE_STEP ? deck : floor.get(key);
}

/** Half-width of the solid lip on each side of a cliff edge. Wider than any single move step. */
const RIM = 3;

/**
 * True when (x, y) sits on the lip of a cliff: within `RIM` of a tile edge
 * whose two sides differ by more than a tread. Both sides of the edge are
 * solid, so walkers neither climb a ledge nor step off one; ramps are the way
 * between levels. Sight lines ignore this (shots carry over a ledge). On a
 * bridge deck (`z` at deck height) the open sides are lips too, so the deck
 * has rails; under it, the deck is not there at all.
 */
export function onCliffLip(floor: Floor, x: number, y: number, decks: Decks = NO_DECKS, z?: number): boolean {
  const column = Math.floor(x / CAVE_TILE), row = Math.floor(y / CAVE_TILE);
  const cell = caveSurfaceAt(floor, decks, caveCellKey(column, row), z);
  if (!cell) return false;
  const lx = x - column * CAVE_TILE, ly = y - row * CAVE_TILE;
  const drop = (dc: number, dr: number) => {
    const other = caveSurfaceAt(floor, decks, caveCellKey(column + dc, row + dr), cell.z);
    return !!other && Math.abs(other.z - cell.z) > CAVE_STEP;
  };
  return (lx < RIM && drop(-1, 0)) || (lx > CAVE_TILE - RIM && drop(1, 0))
    || (ly < RIM && drop(0, -1)) || (ly > CAVE_TILE - RIM && drop(0, 1));
}

/** Whether a walker can cross directly between two neighbouring tiles. */
export function caveStepOk(floor: Floor, a: { z: number }, column: number, row: number, maxStep = CAVE_STEP,
  decks: Decks = NO_DECKS): boolean {
  const b = caveSurfaceAt(floor, decks, caveCellKey(column, row), a.z);
  return !!b && Math.abs(b.z - a.z) <= maxStep;
}

/**
 * Whether a diagonal step from (column, row) by (dc, dr) onto `to` is legal:
 * both tiles it squeezes between must be one tread from the start and from
 * the end, or the corner holds a cliff lip.
 */
function diagonalOk(floor: Floor, decks: Decks, here: Cell, to: Cell, column: number, row: number, dc: number, dr: number,
  maxStep: number): boolean {
  return caveStepOk(floor, here, column + dc, row, maxStep, decks) && caveStepOk(floor, here, column, row + dr, maxStep, decks)
    && caveStepOk(floor, to, column + dc, row, maxStep, decks) && caveStepOk(floor, to, column, row + dr, maxStep, decks);
}

const NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

/**
 * Breadth-first step distances (in tiles) from a goal over the tread graph,
 * out to `radius` tiles. `open(column, row)` vetoes tiles a walker can't use
 * (closed gates, the flooded crossing). Diagonals need both orthogonal tiles
 * open so paths never cut a cliff corner. A tile under a bridge is two nodes:
 * the floor, and the deck, which joins the graph only at its own height.
 */
export class CaveFlow {
  readonly dist = new Map<number, number>();
  goalKey = -1;

  /** Tallest step a walker of this field takes; `Infinity` for a climber that scales cliffs. */
  constructor(readonly maxStep = CAVE_STEP) {}

  // What `stepsTo` found: up to two nodes, the floor first, then the deck.
  private readonly stepKeys = [0, 0];
  private readonly stepCells: Cell[] = [ORIGIN, ORIGIN];

  /**
   * The floor or deck nodes at a tile a walker standing on `from` can step
   * onto, written to `stepKeys`/`stepCells`; returns how many. Filled in place
   * rather than yielded: `build` runs this for every neighbour of thousands of
   * tiles, and a generator allocated on each call.
   */
  private stepsTo(floor: Floor, decks: Decks, from: Cell, column: number, row: number): number {
    let n = 0;
    const key = caveCellKey(column, row);
    const ground = floor.get(key);
    if (ground && Math.abs(ground.z - from.z) <= this.maxStep) {
      this.stepKeys[n] = key;
      this.stepCells[n++] = ground;
    }
    // Decks are reached at tread height only, even by a climber: nothing scales up onto a bridge.
    const deck = decks.get(key);
    if (deck && Math.abs(deck.z - from.z) <= Math.min(this.maxStep, CAVE_STEP)) {
      this.stepKeys[n] = key + DECK_NODE;
      this.stepCells[n++] = deck;
    }
    return n;
  }

  /**
   * `from` (a walker's position) ends the flood `slack` steps past the walker's tile: the field fills
   * outward from the goal, so nothing further on is ever read by `next` from there. A walker it never
   * reaches (another level) still gets the whole radius.
   */
  build(floor: Floor, goalX: number, goalY: number, radius: number, open: (column: number, row: number) => boolean,
    decks: Decks = NO_DECKS, goalZ?: number, from?: { x: number; y: number; slack: number }): void {
    const dist = this.dist;
    dist.clear();
    const gc = Math.floor(goalX / CAVE_TILE), gr = Math.floor(goalY / CAVE_TILE);
    const tileKey = caveCellKey(gc, gr);
    const goal = caveSurfaceAt(floor, decks, tileKey, goalZ);
    this.goalKey = goal && goal === decks.get(tileKey) ? tileKey + DECK_NODE : tileKey;
    if (!goal) return;
    const queueC = [gc], queueR = [gr], queueCell = [goal], queueKey = [this.goalKey];
    dist.set(this.goalKey, 0);
    const fromC = from ? Math.floor(from.x / CAVE_TILE) : NaN, fromR = from ? Math.floor(from.y / CAVE_TILE) : NaN;
    for (let i = 0; i < queueC.length; i++) {
      const c = queueC[i], r = queueR[i], cell = queueCell[i];
      const d = dist.get(queueKey[i])!;
      if (d >= radius) continue;
      for (let n = 0; n < NEIGHBOURS.length; n++) {
        const dc = NEIGHBOURS[n][0], dr = NEIGHBOURS[n][1];
        const nc = c + dc, nr = r + dr;
        if (!open(nc, nr)) continue;
        const found = this.stepsTo(floor, decks, cell, nc, nr);
        for (let k = 0; k < found; k++) {
          const key = this.stepKeys[k], next = this.stepCells[k];
          if (dist.has(key)) continue;
          if (dc && dr && (!diagonalOk(floor, decks, cell, next, c, r, dc, dr, this.maxStep) || !open(nc, r) || !open(c, nr))) continue;
          dist.set(key, d + 1);
          if (nc === fromC && nr === fromR) radius = Math.min(radius, d + 1 + from!.slack);
          queueC.push(nc);
          queueR.push(nr);
          queueCell.push(next);
          queueKey.push(key);
        }
      }
    }
  }

  /**
   * The next point to head for from (x, y) for a walker at height `z`: the
   * centre of the tile `lead` steps further downhill, or null when (x, y) is
   * off the field or already beside the goal.
   */
  next(floor: Floor, x: number, y: number, lead = 2, decks: Decks = NO_DECKS, z?: number): { x: number; y: number } | null {
    let c = Math.floor(x / CAVE_TILE), r = Math.floor(y / CAVE_TILE);
    const startKey = caveCellKey(c, r);
    const start = caveSurfaceAt(floor, decks, startKey, z);
    if (!start) return null;
    let here: Cell = start;
    let d = this.dist.get(start === decks.get(startKey) ? startKey + DECK_NODE : startKey);
    if (d === undefined || d <= 1) return null;
    // Look ahead only while the path keeps its heading: past a turn, the straight
    // line to a further tile cuts the corner, and beside a cliff that corner is a lip.
    const sc = c, sr = r;
    let firstC = c, firstR = r;
    let heading = -1;
    for (let step = 0; step < lead && d > 0; step++) {
      let best = -1, bc = c, br = r, bestDir = -1, bestCell = here;
      for (let n = 0; n < NEIGHBOURS.length; n++) {
        const [dc, dr] = NEIGHBOURS[n];
        // Only a legal tread: a lower-distance tile across a cliff is another level's route.
        const found = this.stepsTo(floor, decks, here, c + dc, r + dr);
        for (let k = 0; k < found; k++) {
          const key = this.stepKeys[k], next = this.stepCells[k];
          const nd = this.dist.get(key);
          if (nd === undefined || nd >= d) continue;
          if (dc && dr && !diagonalOk(floor, decks, here, next, c, r, dc, dr, this.maxStep)) continue;
          // Ties keep the current heading, so straight runs lead further.
          if (best < 0 || nd < best || (nd === best && n === heading)) {
            best = nd; bc = c + dc; br = r + dr; bestDir = n; bestCell = next;
          }
        }
      }
      if (best < 0 || (heading >= 0 && bestDir !== heading)) break;
      if (heading < 0) {
        firstC = bc; firstR = br;
      }
      heading = bestDir;
      c = bc; r = br; d = best; here = bestCell;
    }
    // A walker off its tile's centre can still graze a lip on the way: fall back
    // to the next tile's centre, then to its own tile's centre, which always
    // leads away from the edges.
    const centre = (column: number, row: number) => ({ x: (column + 0.5) * CAVE_TILE, y: (row + 0.5) * CAVE_TILE });
    // A climber has no lips to graze.
    if (this.maxStep === Infinity) return centre(c, r);
    for (const [column, row] of [[c, r], [firstC, firstR]]) {
      const point = centre(column, row);
      if (lineClear(floor, decks, x, y, point.x, point.y, z)) return point;
    }
    // Already on that centre: take the next step anyway and let the walker's slide handle it.
    const home = centre(sc, sr);
    return Math.hypot(home.x - x, home.y - y) > 1.5 ? home : centre(firstC, firstR);
  }
}

/** Whether a straight walk from (x0, y0) to (x1, y1) at height `z` stays off every cliff lip. */
function lineClear(floor: Floor, decks: Decks, x0: number, y0: number, x1: number, y1: number, z?: number): boolean {
  const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 2);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    if (onCliffLip(floor, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, decks, z)) return false;
  }
  return true;
}
