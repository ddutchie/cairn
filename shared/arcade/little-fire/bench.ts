/**
 * `--bench-cave`: a scripted run for profiling (native prototype and app, and headless).
 * The hero walks from camp to the cavern mouth along a planned route ("walk"), goes in and
 * fights through every region to the guardian and the chest ("cave"), then "done". The hero
 * can't die and the fire can't go out, so every run covers the same ground.
 *
 * Bot work stays small per frame so the frame timings measure the game, not the bot: the walk's
 * route search runs a bounded number of expansions a step, and the cave's generation (a real
 * cost every player pays on the way in) is timed apart as `enterMs`.
 */
import { Autopilot, caveBotStep, setupNight } from "./autopilot";
import { WORLD_R, type LittleFireSim } from "./sim";

export const BENCH_WALK_STEPS = 60 * 60;
/** Long enough to clear all eight regions and the guardian; the chest ends the run sooner. */
export const BENCH_CAVE_STEPS = 60 * 300;
/** Route grid (world units) and the route search's time a step (ms): about 1 ms whatever the device. */
const GRID = 8;
const SEARCH_MS_PER_STEP = 1;
/** Within this of the mouth, the hero steps in. */
const MOUTH_REACH = 14;

type Point = { x: number; y: number };

interface RouteSearch {
  goal: Point;
  minX: number; minY: number; cols: number; rows: number;
  /** Per cell: 0 unknown, 1 open, 2 blocked. */
  walk: Uint8Array;
  cost: Float32Array;
  parent: Int32Array;
  closed: Uint8Array;
  heap: number[];
  start: number;
  goalCell: number;
  found: number;
}

export interface BenchState {
  phase: "walk" | "cave" | "dusk" | "night" | `siege ${number}` | "done";
  /** `--bench-minutes M`: hold the night this many steps, fighting all the way; 0 plays it to dawn. */
  siegeSteps: number;
  /** The clock the siege holds at, once night has come. */
  heldTick?: number;
  /** `--bench-night N`: the overworld bot playing night N from dusk to dawn. */
  bot?: Autopilot;
  peakFoes: number;
  steps: number;
  note: string | null;
  /** Cave generation on the way in (ms), apart from the bot's own time. */
  enterMs: number;
  /** Bot time this report window (ms); the host reads and resets it. */
  botMs: number;
  route: Point[] | null;
  search: RouteSearch | null;
  replans: number;
  lastX: number; lastY: number;
  sidestep: number; side: number;
  /** Cave progress for the summary. */
  region: string;
  bossSeen: boolean;
}

/** Standalone hosts (Apple TV, Mac) draw a random world per run; benches all play this one. */
export const BENCH_WORLD_SEED = 0x8e4c;

export function startBench(sim: LittleFireSim): BenchState {
  sim.standaloneSeed = BENCH_WORLD_SEED;
  // Fixtures skip the start screen, which came after them; a standalone world is rebuilt from the seed.
  if (sim.state === "title" || sim.isStandalone) sim.startGame("melee");
  sim.setPhase("day");
  sim.discoverCave();
  // The fixture's day may already have spent its cavern visit.
  sim.allowCaveVisit();
  return {
    phase: "walk", steps: 0, note: null, enterMs: 0, botMs: 0, route: null, search: null, replans: 0,
    lastX: sim.hero.x, lastY: sim.hero.y, sidestep: 0, side: 1, region: "", bossSeen: false, peakFoes: 0, siegeSteps: 0,
  };
}

/**
 * `--bench-night N`: night N on the overworld, upgraded as a player would be by then, played by
 * the autopilot from dusk to dawn ("dusk", "night"). The busiest the surface gets: a full wave,
 * fog, torches and the fire's light.
 */
export const BENCH_NIGHT_STEPS = 60 * 240;

/** Foes kept alive through a siege: as many as a late wave has up at once. */
export const SIEGE_FOES = 16;

/**
 * With `minutes`, the night never ends: the clock holds, every foe that falls is replaced, and
 * neither the hero nor the fire can die. For heat, and for anything else that only shows after
 * minutes of fighting; each minute reports on its own ("siege 1", "siege 2").
 */
export function startNightBench(sim: LittleFireSim, day: number, minutes = 0): BenchState {
  sim.standaloneSeed = BENCH_WORLD_SEED;
  setupNight(sim, "melee", day, true);
  return {
    phase: "dusk", steps: 0, note: `night ${day}`, enterMs: 0, botMs: 0, route: null, search: null, replans: 0,
    lastX: sim.hero.x, lastY: sim.hero.y, sidestep: 0, side: 1, region: "", bossSeen: false, peakFoes: 0, bot: new Autopilot(), siegeSteps: minutes * 3600,
  };
}

export function benchStep(sim: LittleFireSim, bench: BenchState, now: () => number = () => performance.now()): void {
  sim.hero.hp = sim.hero.maxHp;
  if (sim.fire) sim.fire.fuel = sim.fire.maxFuel;
  bench.steps++;
  if (bench.bot && bench.siegeSteps && siegeStep(sim, bench)) return;
  if (bench.bot) {
    const alive = sim.enemies.filter(e => e.hp > 0).length;
    if (alive > bench.peakFoes) bench.peakFoes = alive;
    const timedOut = bench.steps > BENCH_NIGHT_STEPS;
    if ((bench.phase === "night" && sim.phase === "day") || timedOut) {
      bench.note = `night ${sim.day - (sim.phase === "day" ? 1 : 0)}, up to ${bench.peakFoes} foes at once${timedOut ? "; timed out" : ""}`;
      bench.phase = "done";
      return;
    }
    if (sim.phase === "night") bench.phase = "night";
    sim.storyCard = null;
    bench.bot.tick(sim);
    return;
  }
  if (bench.phase === "walk") walkStep(sim, bench, now);
  else if (bench.phase === "cave") caveStep(sim, bench);
}

/** Hold the night and keep the foes coming; true once the bench has nothing else to do this step. */
function siegeStep(sim: LittleFireSim, bench: BenchState): boolean {
  if (bench.heldTick === undefined) {
    if (sim.phase !== "night") return false;
    // The timed part starts with the night.
    bench.heldTick = sim.cycleTick;
    bench.steps = 0;
  }
  if (bench.steps >= bench.siegeSteps) {
    bench.note += `, ${Math.round(bench.siegeSteps / 3600)} min siege, up to ${bench.peakFoes} foes at once`;
    bench.phase = "done";
    return true;
  }
  sim.cycleTick = bench.heldTick;
  bench.phase = `siege ${Math.floor(bench.steps / 3600) + 1}`;
  let alive = sim.enemies.filter(e => e.hp > 0).length;
  for (; alive < SIEGE_FOES; alive++) sim.spawnWaveEnemy();
  bench.peakFoes = Math.max(bench.peakFoes, alive);
  sim.storyCard = null;
  bench.bot!.tick(sim);
  return true;
}

function walkStep(sim: LittleFireSim, bench: BenchState, now: () => number): void {
  const mouth = sim.caveEntrance;
  if (!mouth) { bench.note = "no cavern mouth"; bench.phase = "done"; return; }
  const h = sim.hero;
  const toMouth = Math.hypot(mouth.x - h.x, mouth.y - h.y);
  if (toMouth < MOUTH_REACH || bench.steps > BENCH_WALK_STEPS) {
    if (bench.steps > BENCH_WALK_STEPS) bench.note = `walk timed out ${toMouth.toFixed(0)} from the mouth; placed there`;
    Object.assign(h, mouth);
    sim.moveTarget = null;
    // Walking up to the mouth can spend the day's visit before the bot steps in.
    sim.allowCaveVisit();
    const t = now();
    const entered = sim.enterCave();
    bench.enterMs = now() - t;
    if (!entered) {
      bench.note = `cave refused: state ${sim.state}, phase ${sim.phase}`;
      bench.phase = "done";
      return;
    }
    bench.phase = "cave";
    bench.steps = 0;
    return;
  }

  // Plan (a little each step), then follow the route; replan when held up.
  if (!bench.route) {
    bench.search ??= beginSearch(sim, h, mouth);
    const route = continueSearch(sim, bench.search, now() + SEARCH_MS_PER_STEP, now);
    if (route === undefined) {
      // Still searching: head straight for the mouth meanwhile.
      sim.moveTarget = { x: mouth.x, y: mouth.y };
      return;
    }
    bench.search = null;
    if (route && route.length > 1) {
      // The hero kept walking toward the mouth while A* searched; drop earlier waypoints
      // behind the hero so it never turns back toward the fire to hit route[0].
      let best = 0, bestD = Infinity;
      for (let i = 0; i < route.length; i++) {
        const d = Math.hypot(route[i].x - h.x, route[i].y - h.y);
        if (d < bestD) { bestD = d; best = i; }
      }
      bench.route = route.slice(best);
    } else {
      bench.route = route ?? [];
    }
    if (!route) bench.note = "no route to the mouth; walking straight";
  }
  if (bench.steps % 45 === 0) {
    const moved = Math.hypot(h.x - bench.lastX, h.y - bench.lastY);
    bench.lastX = h.x;
    bench.lastY = h.y;
    if (moved < 6 && bench.steps > 45) {
      // Something the grid can't see (a foe, wildlife) holds the hero: sidestep, then replan.
      bench.sidestep = 30 * (bench.side = -bench.side);
      bench.route = null;
      bench.replans++;
    }
  }
  if (bench.sidestep) {
    const k = Math.sign(bench.sidestep);
    const dx = mouth.x - h.x, dy = mouth.y - h.y, len = Math.hypot(dx, dy) || 1;
    sim.moveTarget = { x: h.x - dy / len * 40 * k, y: h.y + dx / len * 40 * k };
    bench.sidestep -= k;
    return;
  }
  const route = bench.route;
  if (!route) return;
  while (route.length > 1 && Math.hypot(route[0].x - h.x, route[0].y - h.y) < GRID * 0.75) route.shift();
  // Follow the route cell by cell. (Skipping ahead along open lines looked smoother but cost up to
  // 100 ms a step on Apple TV, where JavaScriptCore runs without a JIT.)
  const target = route[0] ?? mouth;
  sim.moveTarget = { x: target.x, y: target.y };
}

function caveStep(sim: LittleFireSim, bench: BenchState): void {
  const cave = sim.cave;
  if (!cave) { bench.note = bench.note ?? "left the cavern"; bench.phase = "done"; return; }
  const last = cave.index === cave.regions.length - 1;
  bench.region = `${cave.index + 1}/${cave.regions.length} ${cave.regions[cave.index].name}`;
  if (last && sim.enemies.some(e => e.hp > 0)) bench.bossSeen = true;
  if (sim.caveGearOpen) sim.chooseCaveReward(sim.caveGearOffer.length);
  if (sim.caveChestOpen) {
    sim.chooseCaveReward(0);
    if (last) { bench.note = `cleared ${bench.region}`; bench.phase = "done"; return; }
  }
  if (bench.steps > BENCH_CAVE_STEPS) { bench.note = `cave timed out in ${bench.region}`; bench.phase = "done"; return; }
  sim.storyCard = null;
  caveBotStep(sim);
}

function beginSearch(sim: LittleFireSim, from: Point, goal: Point): RouteSearch {
  const margin = 200;
  const minX = Math.max(-WORLD_R, Math.min(from.x, goal.x) - margin);
  const minY = Math.max(-WORLD_R, Math.min(from.y, goal.y) - margin);
  const maxX = Math.min(WORLD_R, Math.max(from.x, goal.x) + margin);
  const maxY = Math.min(WORLD_R, Math.max(from.y, goal.y) + margin);
  const cols = Math.ceil((maxX - minX) / GRID) + 1, rows = Math.ceil((maxY - minY) / GRID) + 1;
  const n = cols * rows;
  const search: RouteSearch = {
    goal, minX, minY, cols, rows,
    walk: new Uint8Array(n), cost: new Float32Array(n).fill(Infinity), parent: new Int32Array(n).fill(-1),
    closed: new Uint8Array(n), heap: [], start: 0, goalCell: 0, found: -1,
  };
  const cellOf = (x: number, y: number) =>
    Math.max(0, Math.min(rows - 1, Math.round((y - minY) / GRID))) * cols + Math.max(0, Math.min(cols - 1, Math.round((x - minX) / GRID)));
  search.start = cellOf(from.x, from.y);
  search.goalCell = cellOf(goal.x, goal.y);
  search.cost[search.start] = 0;
  heapPush(search, search.start);
  void sim;
  return search;
}

/** A route once found, null if there is none, undefined while still searching. */
function continueSearch(sim: LittleFireSim, s: RouteSearch, deadline: number, now: () => number): Point[] | null | undefined {
  const { cols, rows, cost, parent, closed, walk, minX, minY, goal } = s;
  const px = (c: number) => minX + (c % cols) * GRID, py = (c: number) => minY + Math.floor(c / cols) * GRID;
  const open = (c: number) => {
    if (!walk[c]) walk[c] = sim.canWalkTo(px(c), py(c)) ? 1 : 2;
    return walk[c] === 1;
  };
  for (let i = 0; (i & 15) || now() < deadline; i++) {
    const c = heapPop(s);
    if (c < 0) return null;
    if (closed[c]) continue;
    closed[c] = 1;
    const x = px(c), y = py(c);
    // Any open cell within reach of the mouth will do: the mouth itself sits against the arch.
    if (Math.hypot(goal.x - x, goal.y - y) < MOUTH_REACH - 2) { s.found = c; break; }
    const col = c % cols, row = (c - col) / cols;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nc = col + dx, nr = row + dy;
        if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
        const next = nr * cols + nc;
        if (closed[next] || !open(next)) continue;
        // No corner cutting past a blocked neighbour, and no stepping over a bridge rail.
        if (dx && dy && (!open(row * cols + nc) || !open(nr * cols + col))) continue;
        if (sim.crossesBridgeRail(x, y, px(next), py(next))) continue;
        const g = cost[c] + (dx && dy ? Math.SQRT2 : 1) * GRID;
        if (g >= cost[next]) continue;
        cost[next] = g;
        parent[next] = c;
        heapPush(s, next);
      }
    }
  }
  if (s.found < 0) return undefined;
  const route: Point[] = [];
  for (let c = s.found; c >= 0 && c !== s.start; c = parent[c]) route.push({ x: px(c), y: py(c) });
  route.reverse();
  route.push({ x: goal.x, y: goal.y });
  return route;
}

// A binary min-heap on cost + straight-line distance to the goal.
function priority(s: RouteSearch, c: number): number {
  const x = s.minX + (c % s.cols) * GRID, y = s.minY + Math.floor(c / s.cols) * GRID;
  return s.cost[c] + Math.hypot(s.goal.x - x, s.goal.y - y);
}
function heapPush(s: RouteSearch, c: number): void {
  const h = s.heap;
  h.push(c);
  const p = priority(s, c);
  let i = h.length - 1;
  while (i > 0) {
    const up = (i - 1) >> 1;
    if (priority(s, h[up]) <= p) break;
    h[i] = h[up];
    i = up;
  }
  h[i] = c;
}
function heapPop(s: RouteSearch): number {
  const h = s.heap;
  if (!h.length) return -1;
  const top = h[0], last = h.pop()!;
  if (h.length) {
    const p = priority(s, last);
    let i = 0;
    for (;;) {
      const l = i * 2 + 1, r = l + 1;
      let m = i, mp = p;
      if (l < h.length) { const lp = priority(s, h[l]); if (lp < mp) { m = l; mp = lp; } }
      if (r < h.length && priority(s, h[r]) < mp) m = r;
      if (m === i) break;
      h[i] = h[m];
      i = m;
    }
    h[i] = last;
  }
  return top;
}
