import { CAVE_TILE, KEY_BIAS, KEY_SPAN, caveCellKey } from "./cave";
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

/** The route-field node a walker at height `z` stands on at (x, y). */
export function caveNodeAt(floor: Floor, decks: Decks, x: number, y: number, z?: number): number {
  const key = caveCellKey(Math.floor(x / CAVE_TILE), Math.floor(y / CAVE_TILE));
  const deck = decks.get(key);
  return deck && caveSurfaceAt(floor, decks, key, z) === deck ? key + DECK_NODE : key;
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
  // Never allow stepping directly off a bridge deck, cliff edge, or stair side (> 2 treads / 6 units).
  if (z !== undefined && Math.abs(cell.z - z) > CAVE_STEP * 2) return true;
  const lx = x - column * CAVE_TILE, ly = y - row * CAVE_TILE;
  const drop = (dc: number, dr: number) => {
    const other = caveSurfaceAt(floor, decks, caveCellKey(column + dc, row + dr), cell.z);
    return !!other && Math.abs(other.z - cell.z) > CAVE_STEP;
  };
  return (lx < RIM && drop(-1, 0)) || (lx > CAVE_TILE - RIM && drop(1, 0))
    || (ly < RIM && drop(0, -1)) || (ly > CAVE_TILE - RIM && drop(0, 1));
}

/** The spot nearest (x, y) on its own tile that no lip can reach, for a walker the ground has just dropped beside or under. */
export function clearOfLips(x: number, y: number): { x: number; y: number } {
  const inside = (v: number) => {
    const edge = Math.floor(v / CAVE_TILE) * CAVE_TILE;
    return Math.min(edge + CAVE_TILE - RIM - 0.1, Math.max(edge + RIM + 0.1, v));
  };
  return { x: inside(x), y: inside(y) };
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
 * A cave level's floor and decks as flat arrays over their bounding box, so a
 * flood reads tiles by index instead of through maps. Built once per floor:
 * tiles are only added while a cave is generated (cells' heights are read
 * live, so a drained lake still counts).
 */
class FlowGrid {
  minC = Infinity; minR = Infinity; w = 0; h = 0;
  floor: (Cell | undefined)[] = [];
  decks: (Cell | undefined)[] = [];

  constructor(floorMap: Floor, deckMap: Decks, readonly floorSize = floorMap.size, readonly deckSize = deckMap.size) {
    let maxC = -Infinity, maxR = -Infinity;
    for (const map of [floorMap, deckMap]) {
      for (const key of map.keys()) {
        const c = key % KEY_SPAN - KEY_BIAS, r = Math.floor(key / KEY_SPAN) - KEY_BIAS;
        if (c < this.minC) this.minC = c;
        if (c > maxC) maxC = c;
        if (r < this.minR) this.minR = r;
        if (r > maxR) maxR = r;
      }
    }
    if (maxC < this.minC) return;
    // A ring of empty tiles round the edge, so neighbours never fall off the arrays.
    this.minC--; this.minR--;
    this.w = maxC - this.minC + 2;
    this.h = maxR - this.minR + 2;
    this.floor = new Array(this.w * this.h);
    this.decks = new Array(this.w * this.h);
    for (const [key, cell] of floorMap) this.floor[this.index(key)] = cell;
    for (const [key, cell] of deckMap) this.decks[this.index(key)] = cell;
  }

  index(key: number): number {
    return (Math.floor(key / KEY_SPAN) - KEY_BIAS - this.minR) * this.w + (key % KEY_SPAN - KEY_BIAS - this.minC);
  }

  /** The tile index of a key, or -1 off the grid. */
  indexOf(key: number): number {
    const c = key % KEY_SPAN - KEY_BIAS - this.minC, r = Math.floor(key / KEY_SPAN) - KEY_BIAS - this.minR;
    return c < 0 || r < 0 || c >= this.w || r >= this.h ? -1 : r * this.w + c;
  }

  keyOf(index: number): number {
    return caveCellKey(index % this.w + this.minC, Math.floor(index / this.w) + this.minR);
  }

  /** The surface at tile `t` a walker at height `z` steps onto, as `stepsTo` picks it. */
  stepOk(t: number, z: number, maxStep: number): boolean {
    const deck = this.decks[t];
    const cell = deck && z >= deck.z - CAVE_STEP ? deck : this.floor[t];
    return !!cell && Math.abs(cell.z - z) <= maxStep;
  }
}

const grids = new WeakMap<Floor, WeakMap<Decks, FlowGrid>>();

function flowGrid(floor: Floor, decks: Decks): FlowGrid {
  let byDecks = grids.get(floor);
  if (!byDecks) grids.set(floor, byDecks = new WeakMap());
  let grid = byDecks.get(decks);
  if (!grid || grid.floorSize !== floor.size || grid.deckSize !== decks.size) byDecks.set(decks, grid = new FlowGrid(floor, decks));
  return grid;
}

/** Pre-build the flat navigation grid for a prepared cave layout off the entry frame. */
export function prepareFlowGrid(floor: Floor, decks: Decks): void {
  flowGrid(floor, decks);
}

/**
 * A field's distances, read like a map keyed as the floor is (`+ DECK_NODE` for
 * a deck node). Backed by the flood's flat arrays; stamped, so a new flood
 * never has to clear them.
 */
class FlowDist {
  grid: FlowGrid | null = null;
  stamp = 0;
  seen = new Uint32Array(0);
  value = new Int32Array(0);
  /** Visited node indices, in flood order. */
  order: number[] = [];

  private node(key: number): number {
    const grid = this.grid;
    if (!grid) return -1;
    const deck = key >= DECK_NODE;
    const t = grid.indexOf(deck ? key - DECK_NODE : key);
    return t < 0 ? -1 : deck ? t + grid.w * grid.h : t;
  }

  get size(): number { return this.order.length; }

  get(key: number): number | undefined {
    const n = this.node(key);
    return n >= 0 && this.seen[n] === this.stamp ? this.value[n] : undefined;
  }

  has(key: number): boolean { return this.get(key) !== undefined; }

  *keys(): IterableIterator<number> {
    const grid = this.grid!, tiles = grid.w * grid.h;
    for (const n of this.order) yield n >= tiles ? grid.keyOf(n - tiles) + DECK_NODE : grid.keyOf(n);
  }

  clear(): void {
    this.stamp++;
    this.order.length = 0;
  }
}

/**
 * Breadth-first step distances (in tiles) from a goal over the tread graph,
 * out to `radius` tiles. `open(column, row)` vetoes tiles a walker can't use
 * (closed gates, the flooded crossing). Diagonals need both orthogonal tiles
 * open so paths never cut a cliff corner. A tile under a bridge is two nodes:
 * the floor, and the deck, which joins the graph only at its own height.
 */
export class CaveFlow {
  readonly dist = new FlowDist();
  goalKey = -1;

  /** Tallest step a walker of this field takes; `Infinity` for a climber that scales cliffs. */
  constructor(readonly maxStep = CAVE_STEP) {}

  // What `stepsTo` found: up to two nodes, the floor first, then the deck.
  private readonly stepKeys = [0, 0];
  private readonly stepCells: Cell[] = [ORIGIN, ORIGIN];
  // `open` per tile, asked once a flood: 1 open, 2 shut, stamped like the distances.
  private openSeen = new Uint32Array(0);
  private openValue = new Uint8Array(0);
  private queue = new Int32Array(0);

  /**
   * The floor or deck nodes at a tile a walker standing on `from` can step
   * onto, written to `stepKeys`/`stepCells`; returns how many. Used by `next`;
   * the flood reads the grid directly.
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
   * `from` (a walker's position) ends the flood `slack` steps past the walker's node (under a bridge, the
   * passage they stand in and not the deck over them): the field fills
   * outward from the goal, so nothing further on is ever read by `next` from there. A walker it never
   * reaches (another level) still gets the whole radius.
   */
  build(floor: Floor, goalX: number, goalY: number, radius: number, open: (column: number, row: number) => boolean,
    decks: Decks = NO_DECKS, goalZ?: number, from?: { x: number; y: number; z?: number; slack: number }): void {
    const dist = this.dist;
    dist.clear();
    const gc = Math.floor(goalX / CAVE_TILE), gr = Math.floor(goalY / CAVE_TILE);
    const tileKey = caveCellKey(gc, gr);
    const goal = caveSurfaceAt(floor, decks, tileKey, goalZ);
    this.goalKey = goal && goal === decks.get(tileKey) ? tileKey + DECK_NODE : tileKey;
    const grid = flowGrid(floor, decks);
    dist.grid = grid;
    if (!goal) return;
    const w = grid.w, tiles = w * grid.h, nodes = tiles * 2;
    if (dist.seen.length < nodes) {
      dist.seen = new Uint32Array(nodes);
      dist.value = new Int32Array(nodes);
      this.queue = new Int32Array(nodes);
    }
    if (this.openSeen.length < tiles) {
      this.openSeen = new Uint32Array(tiles);
      this.openValue = new Uint8Array(tiles);
    }
    const stamp = dist.stamp, seen = dist.seen, value = dist.value, order = dist.order, queue = this.queue;
    const openSeen = this.openSeen, openValue = this.openValue;
    const minC = grid.minC, minR = grid.minR, floorCells = grid.floor, deckCells = grid.decks, maxStep = this.maxStep;
    const deckStep = Math.min(maxStep, CAVE_STEP);
    const isOpen = (t: number): boolean => {
      if (openSeen[t] !== stamp) {
        openSeen[t] = stamp;
        openValue[t] = open(t % w + minC, Math.floor(t / w) + minR) ? 1 : 2;
      }
      return openValue[t] === 1;
    };
    const start = grid.index(tileKey) + (this.goalKey >= DECK_NODE ? tiles : 0);
    seen[start] = stamp;
    value[start] = 0;
    order.push(start);
    queue[0] = start;
    let tail = 1;
    const fromKey = from ? caveNodeAt(floor, decks, from.x, from.y, from.z) : -1;
    const fromNode = !from ? -2 : fromKey >= DECK_NODE ? grid.indexOf(fromKey - DECK_NODE) + tiles : grid.indexOf(fromKey);
    for (let i = 0; i < tail; i++) {
      const node = queue[i];
      const d = value[node];
      if (d >= radius) continue;
      const t = node >= tiles ? node - tiles : node;
      const here = node >= tiles ? deckCells[t]! : floorCells[t]!;
      const hz = here.z;
      for (let n = 0; n < NEIGHBOURS.length; n++) {
        const dc = NEIGHBOURS[n][0], dr = NEIGHBOURS[n][1];
        const nt = t + dr * w + dc;
        if (nt < 0 || nt >= tiles || !isOpen(nt)) continue;
        for (let k = 0; k < 2; k++) {
          const next = k === 0 ? floorCells[nt] : deckCells[nt];
          if (!next || Math.abs(next.z - hz) > (k === 0 ? maxStep : deckStep)) continue;
          const nn = k === 0 ? nt : nt + tiles;
          if (seen[nn] === stamp) continue;
          if (dc && dr) {
            // Both tiles the step squeezes between: open, and one tread from each end.
            const a = t + dc, b = t + dr * w;
            if (!isOpen(a) || !isOpen(b) || !grid.stepOk(a, hz, maxStep) || !grid.stepOk(b, hz, maxStep)
              || !grid.stepOk(a, next.z, maxStep) || !grid.stepOk(b, next.z, maxStep)) continue;
          }
          seen[nn] = stamp;
          value[nn] = d + 1;
          order.push(nn);
          if (nn === fromNode) radius = Math.min(radius, d + 1 + from!.slack);
          queue[tail++] = nn;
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
