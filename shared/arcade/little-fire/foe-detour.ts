/**
 * A way round for a foe on the surface that has stopped getting closer to where it is going.
 * Steering skirts one rock at a time, which is all most foes ever need; a pocket between several,
 * or a rock against the river bank, takes looking further.
 */
interface Point { x: number; y: number }

export interface FoeProgress {
  /** Where it was heading when the count began, and the closest it has come. */
  tx: number; ty: number; best: number;
  /** Ticks since it last got closer. */
  idle: number;
  /** The way round, nearest step first, and the ticks left to walk it. */
  route?: Point[];
  ttl?: number;
}

/** Ticks without getting closer before a foe looks for a way round. */
const PATIENCE = 40;
/** Closer than this to its target it is already where it wants to be: circling the fire, or in the melee. */
const ARRIVED = 58;
/** A stop on the way, such as a bridge mouth, has to be reached. */
const REACHED = 4;
/** Search cell sizes: the finer one finds the tight gaps the first misses. And how many cells one search may open. */
const GRID = 9, FINE_GRID = 4;
const MAX_CELLS = 900;
/** A way round is dropped once its goal has moved this far, or the foe has been knocked this far off it. */
const MOVED_ON = 90, KNOCKED_OFF = 20;
/** A way round ends once it is this much closer than it began. */
const GAIN = 45;

interface Node extends Point { col: number; row: number; cost: number; from: Node | null; done: boolean }

/** A* from `from` to the first place `GAIN` closer to `to`, or within `near` of it; null when there is none nearby. */
export function findDetour(from: Point, to: Point, open: (x: number, y: number) => boolean,
  clear: (ax: number, ay: number, bx: number, by: number) => boolean, near = ARRIVED - GRID, grid = GRID): Point[] | null {
  const away = (p: Point) => Math.hypot(to.x - p.x, to.y - p.y);
  const enough = Math.max(near, away(from) - GAIN);
  const start: Node = { ...from, col: 0, row: 0, cost: 0, from: null, done: false };
  // Wedged between two rocks every step can graze one: the finer search may squeeze past on its first.
  const squeeze = grid === FINE_GRID;
  // Null marks a cell nothing can stand on.
  const cells = new Map<number, Node | null>([[0, start]]), queue = [start];
  const at = (col: number, row: number): Node | null => {
    const key = row * 4096 + col;
    let cell = cells.get(key);
    if (cell === undefined) {
      const x = from.x + col * grid, y = from.y + row * grid;
      cell = open(x, y) ? { x, y, col, row, cost: Infinity, from: null, done: false } : null;
      cells.set(key, cell);
    }
    return cell;
  };
  for (let opened = 0; queue.length && opened < MAX_CELLS; opened++) {
    let pick = 0, least = Infinity;
    for (let i = 0; i < queue.length; i++) {
      const total = queue[i].cost + away(queue[i]);
      if (total < least) { least = total; pick = i; }
    }
    const node = queue[pick];
    queue[pick] = queue[queue.length - 1];
    queue.pop();
    if (away(node) <= enough) {
      const route: Point[] = [];
      for (let n: Node | null = node; n?.from; n = n.from) route.push({ x: n.x, y: n.y });
      return route.reverse();
    }
    node.done = true;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      if (!dc && !dr) continue;
      const next = at(node.col + dc, node.row + dr);
      if (!next || next.done) continue;
      if (dc && dr && !(squeeze && node === start) && (!at(node.col + dc, node.row) || !at(node.col, node.row + dr))) continue;
      const cost = node.cost + grid * Math.hypot(dc, dr);
      if (cost >= next.cost || !(squeeze && node === start) && !clear(node.x, node.y, next.x, next.y)) continue;
      if (!next.from) queue.push(next);
      next.cost = cost;
      next.from = node;
    }
  }
  return null;
}

/** Count a foe's step toward (tx, ty), its target or a `stop` on the way there, and return the next step of its way round once it needs one. */
export function detourStep(foe: Point & { progress?: FoeProgress }, tx: number, ty: number, stop: boolean,
  open: (x: number, y: number) => boolean, clear: (ax: number, ay: number, bx: number, by: number) => boolean): Point | null {
  const dist = Math.hypot(tx - foe.x, ty - foe.y);
  let p = foe.progress;
  if (p?.route) {
    while (p.route.length && Math.hypot(p.route[0].x - foe.x, p.route[0].y - foe.y) < 3) p.route.shift();
    const [next] = p.route;
    if (next && --p.ttl! > 0 && Math.hypot(p.tx - tx, p.ty - ty) <= MOVED_ON
      && Math.hypot(next.x - foe.x, next.y - foe.y) <= KNOCKED_OFF) return next;
    p = undefined;
  }
  // A new goal (the hero moved off, the next bridge) starts the count again.
  if (!p || Math.hypot(p.tx - tx, p.ty - ty) > 24) p = foe.progress = { tx, ty, best: dist, idle: 0 };
  if (dist < (stop ? REACHED : ARRIVED) || dist < p.best - 3) {
    p.best = dist;
    p.idle = 0;
    return null;
  }
  if (++p.idle < PATIENCE) return null;
  p.idle = 0;
  const to = { x: tx, y: ty }, near = stop ? GRID : ARRIVED - GRID;
  const route = findDetour(foe, to, open, clear, near) ?? findDetour(foe, to, open, clear, near, FINE_GRID);
  if (!route?.length) return null;
  p.route = route;
  p.ttl = 60 + route.length * 30;
  return route[0];
}
