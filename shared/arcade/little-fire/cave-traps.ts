import { hash2, mulberry32 } from "../pixel/terrain";

/**
 * Crypt traps (phase 6 of the cave network plan). They live on the built
 * stretch only: the stairs between crypt halls, the side vaults off them, and
 * the halls themselves.
 *
 * - Dart walls: a row of pressure plates across a stair, all but one plain
 *   flag at the edge, wired to slots in the wall two rows further down. Tread
 *   any plate and the lane glows for a beat before darts sweep across it.
 * - Spikes: in each vault doorway, on a fixed rhythm. The tips show before
 *   they shoot up.
 * - The boulder: one per crypt run, on the longest stair. A plate near the top
 *   lets it go behind you, and it rolls the stair to the bottom. The way out is
 *   forward, or into a side vault.
 * - Swinging blades: a pendulum from a beam across a stair, on a fixed swing.
 *   Cross while it is over the far wall.
 * - Collapsing floor: a patch of cracked flags in each crypt hall. A beat after
 *   it is trodden on it drops into a pit two treads deep, with a rubble ramp at
 *   one end to climb back out by.
 *
 * The boulder's plate sits off the line a walker takes down the stair, and a
 * dart row always leaves its one safe flag, so a route round exists; foes
 * blunder onto them, and the traps hurt foes too.
 */

const TILE = 12;

export type CaveTrapKind = "darts" | "spikes" | "boulder" | "blade" | "collapse";
export type CaveTrapCell = { x: number; y: number; z: number };

export interface CaveTrap {
  kind: CaveTrapKind;
  /** The chamber whose stair (or vault) the trap is on. */
  index: number;
  /** Where it is set off (darts, boulder): the map marks it here. Null for traps that run on their own. */
  plate: CaveTrapCell | null;
  /** Every tile that sets it off: the boulder's one plate, or a dart row's plates. */
  plates: CaveTrapCell[];
  /**
   * Tiles it strikes: the dart lane's row, the spiked doorway, a spike strip
   * across a stair, the row a blade swings across, or the flags that give way.
   */
  lane: CaveTrapCell[];
  /** Collapse: how far each `lane` tile drops (the pit, or half that for the ramp). */
  drops: number[];
  /** Darts: the wall they fly from (-1 west, 1 east). Spikes: the vault's side. */
  side: -1 | 1;
  /** Boulder: the line it rolls down, start to end. */
  path: CaveTrapCell[];
  /** Spikes and blades: offset into the rhythm, so they don't all go together. */
  phase: number;
  state: "armed" | "fuse" | "firing" | "rearm" | "spent";
  timer: number;
  /** Boulder: where it is while it rolls, and where its rubble lies after. */
  roll: { x: number; y: number; z: number; along: number; speed: number; spin: number } | null;
  /** Walkers already struck this firing (foe ids; heroes are below zero). */
  hits: Set<number>;
  /** Spikes: the rhythm cycle `hits` belongs to. */
  cycle: number;
  /** Set off at least once: the cave map marks it once seen. */
  sprung: boolean;
}

export const DART_FUSE = 30;
export const DART_FLIGHT = 16;
const DART_REARM = 150;
export const SPIKE_PERIOD = 150;
export const SPIKE_WARN = 28;
export const SPIKE_UP = 40;
export const BOULDER_FUSE = 24;
export const BOULDER_RADIUS = 7;
const BOULDER_TOP_SPEED = 1.75;

export const BLADE_PERIOD = 120;
/** Pivot height above the stair, and the arm's length: the blade passes at waist height. */
export const BLADE_PIVOT = 38;
export const BLADE_ARM = 31;
export const COLLAPSE_FUSE = 20;
/** A collapse drops two treads: too deep to step out of but by the ramp. */
export const COLLAPSE_DEPTH = 12;

export const TRAP_DAMAGE = {
  darts: { hero: 9, foe: 16 },
  spikes: { hero: 8, foe: 14 },
  boulder: { hero: 24, foe: 80 },
  blade: { hero: 11, foe: 20 },
  collapse: { hero: 7, foe: 12 },
} as const;

/** Rows of a stair before and after which no trap goes: the mouths stay clear for the gates. */
const MOUTH_ROWS = 4;
/** How far a plate's centre sits from the walk line, at least. */
const PLATE_CLEARANCE = 18;

export interface TrapPlacement {
  seed: number;
  from: number;
  /** `caveTileKey`: passed in, as cave.ts imports this module. */
  key: (x: number, y: number) => number;
  regions: readonly { x: number; origin: number; gateY: number; passage: readonly { x: number; y: number }[] }[];
  floor: ReadonlyMap<number, CaveTrapCell>;
  decks: ReadonlyMap<number, unknown>;
  mainPassage: ReadonlySet<number>;
  built: ReadonlySet<number>;
  /** Tiles a prop stands on, or a pot. */
  occupied: (key: number) => boolean;
  doors: readonly { door: { x: number; y: number }; x: number; z: number; index: number }[];
  /** Crypt halls, for the collapsing floors: centre, and half width and depth. */
  halls: readonly { index: number; x: number; y: number; width: number; depth: number }[];
  /** Explicit north-south crypt stair bands (used by 2D graph caves so E/W passages don't mix into row scans). */
  stairBands?: readonly { index: number; tiles: ReadonlySet<number>; passage: readonly { x: number; y: number }[] }[];
}

type Row = { y: number; z: number; xs: number[]; walk: number };

export function makeTrap(kind: CaveTrapKind, index: number, rest: Partial<CaveTrap>): CaveTrap {
  return {
    kind, index, plate: null, plates: [], lane: [], drops: [], side: 1, path: [], phase: 0,
    state: "armed", timer: 0, roll: null, hits: new Set(), cycle: -1, sprung: false, ...rest,
  };
}

/** Lays the crypt's traps. Same seed, same traps. */
export function placeCaveTraps(input: TrapPlacement): CaveTrap[] {
  const { regions, floor, decks, mainPassage, built, seed, key: tileKey } = input;
  const roll = mulberry32(seed ^ 0x74726170);
  const traps: CaveTrap[] = [];
  const doorRows = new Set(input.doors.map(({ door }) => door.y));
  // Each crypt stair as rows of tiles, top to bottom, with the line a walker takes.
  const stairs = new Map<number, Row[]>();
  if (input.stairBands) {
    for (const band of input.stairBands) {
      const byY = new Map<number, Row>();
      for (const key of band.tiles) {
        const cell = floor.get(key);
        if (!cell) continue;
        const row = byY.get(cell.y) ?? { y: cell.y, z: cell.z, xs: [], walk: NaN };
        row.xs.push(cell.x);
        byY.set(cell.y, row);
      }
      const rows = [...byY.values()].sort((a, b) => a.y - b.y);
      for (const row of rows) {
        row.xs.sort((a, b) => a - b);
        row.walk = band.passage.find(point => Math.abs(point.y - (row.y + 6)) < TILE / 2)?.x
          ?? (row.xs[0] + row.xs[row.xs.length - 1] + TILE) / 2;
      }
      if (rows.length > MOUTH_ROWS * 2 + 2) stairs.set(band.index, rows);
    }
  } else {
    for (let index = input.from; index < regions.length - 1; index++) {
      const region = regions[index], next = regions[index + 1];
      const gapStart = region.gateY, gapEnd = 2 * next.origin - next.gateY;
      const byY = new Map<number, Row>();
      for (const key of mainPassage) {
        const cell = floor.get(key)!;
        if (cell.y < gapStart || cell.y >= gapEnd) continue;
        const row = byY.get(cell.y) ?? { y: cell.y, z: cell.z, xs: [], walk: NaN };
        row.xs.push(cell.x);
        byY.set(cell.y, row);
      }
      const rows = [...byY.values()].sort((a, b) => a.y - b.y);
      for (const row of rows) {
        row.xs.sort((a, b) => a - b);
        row.walk = region.passage.find(point => point.y === row.y + 6)?.x ?? (row.xs[0] + row.xs[row.xs.length - 1] + TILE) / 2;
      }
      stairs.set(index, rows);
    }
  }
  // A row a trap can use: fully built (dressed crypt stone), not under a bridge, not a vault doorway.
  const dressed = (row: Row) => row.xs.every(x => {
    const key = tileKey(x, row.y);
    return built.has(key) && !decks.has(key);
  }) && !doorRows.has(row.y);
  // A plate tile in `rows[k]` clear of the walk line there and on the rows either side.
  const plateIn = (rows: Row[], k: number): CaveTrapCell | null => {
    const row = rows[k];
    const lines = [rows[k - 1], row, rows[k + 1]].filter(Boolean).map(r => r.walk);
    const spots = row.xs.filter(x => lines.every(walk => Math.abs(x + TILE / 2 - walk) >= PLATE_CLEARANCE)
      && !input.occupied(tileKey(x, row.y)));
    if (!spots.length) return null;
    const x = spots[Math.floor(roll() * spots.length)];
    return { x, y: row.y, z: row.z };
  };
  const lane = (row: Row) => row.xs.map(x => ({ x, y: row.y, z: row.z }));

  // The boulder goes on the longest stair that has room for its plate in the top third.
  let boulderStair = -1;
  const longest = [...stairs.keys()].sort((a, b) => stairs.get(b)!.length - stairs.get(a)!.length || a - b);
  for (const index of longest) {
    const rows = stairs.get(index)!;
    for (let k = MOUTH_ROWS + 1; k <= Math.floor(rows.length * 0.4) && k < rows.length - MOUTH_ROWS; k++) {
      if (!dressed(rows[k])) continue;
      const plate = plateIn(rows, k);
      if (!plate) continue;
      const path = rows.slice(2, rows.length - 2).map(row => ({ x: row.walk, y: row.y + 6, z: row.z }));
      traps.push(makeTrap("boulder", index, { plate, plates: [plate], path }));
      boulderStair = index;
      break;
    }
    if (boulderStair >= 0) break;
  }
  // A dart wall on every other crypt stair: the plate, then the lane two rows on.
  const placeDarts = (index: number, rows: Row[], fromRow: number): boolean => {
    const candidates: number[] = [];
    for (let k = Math.max(MOUTH_ROWS + 1, fromRow); k + 2 < rows.length - MOUTH_ROWS; k++) {
      if (dressed(rows[k]) && dressed(rows[k + 2]) && dressed(rows[k + 1])) candidates.push(k);
    }
    // Try them in a seeded order until one has a safe flag that joins the rows either side.
    for (let tries = candidates.length; tries > 0; tries--) {
      const pick = candidates.splice(Math.floor(roll() * candidates.length), 1)[0];
      const plateRow = rows[pick];
      if (plateRow.xs.length < 3) continue;
      // The safe flag: the end of the row farther from the walk line, so it takes a step aside.
      const [west, east] = [plateRow.xs[0], plateRow.xs[plateRow.xs.length - 1]];
      const safe = Math.abs(west + TILE / 2 - plateRow.walk) >= Math.abs(east + TILE / 2 - plateRow.walk) ? west : east;
      if (input.occupied(tileKey(safe, plateRow.y))) continue;
      // Straight on from it, both ways: plates either side rule out the diagonals.
      if (![rows[pick - 1], rows[pick + 1]].every(row => row.xs.includes(safe) && !input.occupied(tileKey(safe, row.y)))) continue;
      const plates = plateRow.xs.filter(x => x !== safe).map(x => ({ x, y: plateRow.y, z: plateRow.z }));
      const row = rows[pick + 2];
      // From the wall the stair hugs least, so the darts cross its whole width.
      const side: -1 | 1 = row.walk - row.xs[0] > row.xs[row.xs.length - 1] + TILE - row.walk ? -1 : 1;
      traps.push(makeTrap("darts", index, { plate: plates[0], plates, lane: lane(row), side }));
      return true;
    }
    return false;
  };
  let darts = 0;
  for (const [index, rows] of stairs) {
    if (index !== boulderStair && placeDarts(index, rows, 0)) darts++;
  }
  // A short crypt may have no other stair with room: then the darts share the
  // boulder's, well below its plate.
  if (!darts && boulderStair >= 0) {
    const boulder = traps.find(t => t.kind === "boulder")!;
    const rows = stairs.get(boulderStair)!;
    placeDarts(boulderStair, rows, rows.findIndex(row => row.y === boulder.plate!.y) + 3);
  }
  // Spikes in every vault doorway.
  for (const cell of input.doors) {
    traps.push(makeTrap("spikes", cell.index, {
      lane: [{ x: cell.door.x, y: cell.door.y, z: cell.z }],
      side: cell.x > cell.door.x ? 1 : -1,
      phase: Math.floor(hash2(cell.door.x, cell.door.y, seed ^ 0x7370696b) * SPIKE_PERIOD),
    }));
  }
  // A crypt without vaults gets a spike strip across a stair instead, between the other traps.
  if (!input.doors.length) {
    const taken = new Set(traps.flatMap(trap => [...trap.plates.map(cell => cell.y), ...trap.lane.map(cell => cell.y)]));
    for (const [index, rows] of stairs) {
      if (index === boulderStair) continue;
      const k = rows.findIndex((row, k) => k > MOUTH_ROWS && k < rows.length - MOUTH_ROWS && dressed(row)
        && [-1, 0, 1].every(d => !taken.has(row.y + d * TILE)));
      if (k < 0) continue;
      traps.push(makeTrap("spikes", index, {
        lane: lane(rows[k]), phase: Math.floor(hash2(index, rows[k].y, seed ^ 0x7370696b) * SPIKE_PERIOD),
      }));
      break;
    }
  }
  placeBladesAndCollapses(input, stairs, boulderStair, traps, dressed);
  return traps;
}

/**
 * Blades on the crypt stairs and a collapsing floor in each crypt hall. On
 * their own random stream, so the older traps keep their places.
 */
function placeBladesAndCollapses(input: TrapPlacement, stairs: ReadonlyMap<number, Row[]>, boulderStair: number,
  traps: CaveTrap[], dressed: (row: Row) => boolean): void {
  const { floor, decks, built, key: tileKey, seed } = input;
  const roll = mulberry32(seed ^ 0x626c6164);
  // A blade on each stair but the boulder's, on a row at least three tiles
  // wide, two rows clear of anything already there. If no other stair placed
  // one (e.g. a single N/S crypt stair), share the boulder's stair safely.
  let blades = 0;
  const tryBlade = (index: number, rows: Row[]) => {
    const taken = traps.filter(trap => trap.index === index)
      .flatMap(trap => [...trap.plates.map(cell => cell.y), ...trap.lane.map(cell => cell.y)]);
    const free = rows.filter((row, k) => k > MOUTH_ROWS && k < rows.length - MOUTH_ROWS && dressed(row) && row.xs.length >= 3
      && taken.every(y => Math.abs(y - row.y) > 2 * TILE));
    if (!free.length) return;
    const row = free[Math.floor(roll() * free.length)];
    traps.push(makeTrap("blade", index, {
      lane: row.xs.map(x => ({ x, y: row.y, z: row.z })),
      phase: Math.floor(hash2(index, row.y, seed ^ 0x6277696e) * BLADE_PERIOD),
    }));
    blades++;
  };
  for (const [index, rows] of stairs) {
    if (index === boulderStair) continue;
    tryBlade(index, rows);
  }
  if (!blades && boulderStair >= 0) {
    tryBlade(boulderStair, stairs.get(boulderStair)!);
  }
  // A collapse in each crypt hall: a patch three tiles across and two deep, on
  // dressed, level, clear stone with a ring of the same floor round it, so
  // there is always a way past. Two tiles drop into the pit; the end column
  // drops half as far, for the ramp out.
  const clear = (x: number, y: number, z: number) => {
    const key = tileKey(x, y), cell = floor.get(key);
    return !!cell && cell.z === z && built.has(key) && !decks.has(key) && !input.occupied(key);
  };
  for (const hall of input.halls) {
    const spots: { x: number; y: number; z: number }[] = [];
    const reach = hall.depth - 5 * TILE;
    for (let y = Math.ceil((hall.y - reach) / TILE) * TILE; y + 2 * TILE <= hall.y + reach; y += TILE) {
      for (let x = Math.ceil((hall.x - hall.width + 2 * TILE) / TILE) * TILE; x + 3 * TILE <= hall.x + hall.width - 2 * TILE; x += TILE) {
        // Off the hall's middle, where the way from door to door runs.
        if (x < hall.x + 2 * TILE && x + 3 * TILE > hall.x - 2 * TILE) continue;
        const z = floor.get(tileKey(x, y))?.z;
        if (z === undefined) continue;
        let ok = true;
        for (let dy = -1; dy <= 2 && ok; dy++) for (let dx = -1; dx <= 3 && ok; dx++) ok = clear(x + dx * TILE, y + dy * TILE, z);
        if (ok) spots.push({ x, y, z });
      }
    }
    if (!spots.length) continue;
    const spot = spots[Math.floor(roll() * spots.length)];
    // The ramp at the end nearer the hall's middle, so the climb out faces the way on.
    const rampColumn = spot.x + TILE * 1.5 < hall.x ? 2 : 0;
    const lane: CaveTrapCell[] = [], drops: number[] = [];
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 3; dx++) {
        lane.push({ x: spot.x + dx * TILE, y: spot.y + dy * TILE, z: spot.z });
        drops.push(dx === rampColumn ? COLLAPSE_DEPTH / 2 : COLLAPSE_DEPTH);
      }
    }
    traps.push(makeTrap("collapse", hall.index, { lane, drops }));
  }
}

/** Where spikes are in their rhythm: 0 down, rising through the warning, 1 up. */
export function spikeRise(trap: CaveTrap, t: number): number {
  const c = (t + trap.phase) % SPIKE_PERIOD;
  const upAt = SPIKE_PERIOD - SPIKE_UP;
  if (c >= upAt) return 1;
  const warnAt = upAt - SPIKE_WARN;
  // The tips creep out to a third, then wait: the shot up is sudden.
  return c >= warnAt ? Math.min(1, (c - warnAt) / 8) * 0.3 : 0;
}

/** A blade's swing at `t`: where the blade is across its row, its height, and the arm's angle. */
export function bladeSwing(trap: CaveTrap, t: number): { x: number; y: number; z: number; angle: number; pivotX: number } {
  const first = trap.lane[0], last = trap.lane[trap.lane.length - 1];
  const pivotX = (first.x + last.x + TILE) / 2;
  const reach = Math.min(0.95, ((last.x + TILE - first.x) / 2 - 3) / BLADE_ARM);
  const angle = Math.asin(reach) * Math.sin(((t + trap.phase) / BLADE_PERIOD) * Math.PI * 2);
  return {
    x: pivotX + Math.sin(angle) * BLADE_ARM, y: first.y + TILE / 2,
    z: first.z + BLADE_PIVOT - Math.cos(angle) * BLADE_ARM, angle, pivotX,
  };
}

/** Whether a blade at `t` is close enough to `x` on its row to cut. */
function bladeAt(trap: CaveTrap, t: number, x: number, reach: number): boolean {
  return Math.abs(bladeSwing(trap, t).x - x) < reach;
}

/** True when the tiles under `trap.lane` hurt right now. */
export function trapLaneLive(trap: CaveTrap, t: number): boolean {
  if (trap.kind === "spikes") return spikeRise(trap, t) >= 1;
  return trap.kind === "darts" && trap.state === "firing";
}

/** Whether a point stands on a trap tile, at its height (not on a bridge above it). */
export function onTrapTile(cell: CaveTrapCell, x: number, y: number, z: number): boolean {
  return x >= cell.x && x < cell.x + TILE && y >= cell.y && y < cell.y + TILE && Math.abs(z - cell.z) < 7;
}

export interface TrapWalker { id: number; x: number; y: number; z: number }

export interface TrapHooks {
  /** Where the traps are heard from. */
  listener: { readonly y: number };
  heroes: TrapWalker[];
  foes: readonly TrapWalker[];
  /** A trap strikes a walker (heroes have ids below zero); `kx`, `ky` push it away. */
  strike(walker: TrapWalker, trap: CaveTrap, kx: number, ky: number): void;
  cue(event: "trap-click" | "trap-darts" | "trap-spikes" | "trap-rumble" | "trap-crash" | "trap-blade" | "trap-crumble",
    at: { x: number; y: number; z: number }): void;
  /** A collapse gives way: lower each of `trap.lane` by its `trap.drops`. */
  collapse(trap: CaveTrap): void;
}

/** One tick of every trap. Spikes run on `t`; plate traps on their own state. */
export function stepCaveTraps(traps: readonly CaveTrap[], t: number, hooks: TrapHooks): void {
  const walkers = [...hooks.heroes, ...hooks.foes];
  const strikeOnce = (trap: CaveTrap, walker: TrapWalker, kx: number, ky: number) => {
    if (trap.hits.has(walker.id)) return;
    trap.hits.add(walker.id);
    hooks.strike(walker, trap, kx, ky);
  };
  for (const trap of traps) {
    if (trap.kind === "spikes") {
      const cell = trap.lane[0];
      const rise = spikeRise(trap, t);
      const cycle = Math.floor((t + trap.phase) / SPIKE_PERIOD);
      if (cycle !== trap.cycle) { trap.cycle = cycle; trap.hits.clear(); }
      if (rise < 1) continue;
      if ((t + trap.phase) % SPIKE_PERIOD === SPIKE_PERIOD - SPIKE_UP && Math.abs(hooks.listener.y - cell.y) < 160) {
        hooks.cue("trap-spikes", { x: cell.x + 6, y: cell.y + 6, z: cell.z });
      }
      for (const walker of walkers) {
        if (!trap.lane.some(tile => onTrapTile(tile, walker.x, walker.y, walker.z))) continue;
        trap.sprung = true;
        strikeOnce(trap, walker, -trap.side, 0);
      }
      continue;
    }
    if (trap.kind === "blade") {
      const row = trap.lane[0];
      // A fresh set of hits each way it swings.
      const cycle = Math.floor(((t + trap.phase) * 2) / BLADE_PERIOD + 0.5);
      if (cycle !== trap.cycle) { trap.cycle = cycle; trap.hits.clear(); }
      const swing = bladeSwing(trap, t);
      if (Math.abs(swing.angle) < 0.08 && Math.abs(hooks.listener.y - row.y) < 160) hooks.cue("trap-blade", swing);
      const ahead = bladeSwing(trap, t + 1).x - swing.x;
      for (const walker of walkers) {
        if (Math.abs(walker.y - swing.y) > 5 || Math.abs(walker.z - row.z) > 7 || !bladeAt(trap, t, walker.x, 4)) continue;
        trap.sprung = true;
        strikeOnce(trap, walker, Math.sign(ahead) || 1, 0);
      }
      continue;
    }
    if (trap.kind === "collapse") {
      if (trap.state === "spent") continue;
      if (trap.state === "armed") {
        if (!walkers.some(walker => trap.lane.some(cell => onTrapTile(cell, walker.x, walker.y, walker.z)))) continue;
        trap.state = "fuse";
        trap.timer = COLLAPSE_FUSE;
        trap.sprung = true;
        hooks.cue("trap-crumble", { ...trap.lane[0], x: trap.lane[0].x + 18, y: trap.lane[0].y + 12 });
        continue;
      }
      if (--trap.timer > 0) continue;
      trap.state = "spent";
      // Whoever is on the pit tiles falls with it; the ramp end only stumbles.
      for (const walker of walkers) {
        if (trap.lane.some((cell, i) => trap.drops[i] === COLLAPSE_DEPTH && onTrapTile(cell, walker.x, walker.y, walker.z))) {
          strikeOnce(trap, walker, 0, 0);
        }
      }
      hooks.collapse(trap);
      hooks.cue("trap-crash", { ...trap.lane[0], x: trap.lane[0].x + 18, y: trap.lane[0].y + 12 });
      continue;
    }
    const plate = trap.plate!;
    if (trap.state === "armed") {
      if (!walkers.some(walker => trap.plates.some(cell => onTrapTile(cell, walker.x, walker.y, walker.z)))) continue;
      trap.state = "fuse";
      trap.timer = trap.kind === "darts" ? DART_FUSE : BOULDER_FUSE;
      trap.sprung = true;
      trap.hits.clear();
      hooks.cue("trap-click", { x: plate.x + 6, y: plate.y + 6, z: plate.z });
      if (trap.kind === "boulder") hooks.cue("trap-rumble", trap.path[0]);
      continue;
    }
    if (trap.state === "spent") continue;
    if (trap.kind === "darts") {
      if (--trap.timer > 0) {
        if (trap.state === "firing") {
          for (const walker of walkers) {
            if (trap.lane.some(cell => onTrapTile(cell, walker.x, walker.y, walker.z))) strikeOnce(trap, walker, -trap.side, 0);
          }
        }
        continue;
      }
      if (trap.state === "fuse") {
        trap.state = "firing";
        trap.timer = DART_FLIGHT;
        const from = trap.side > 0 ? trap.lane[trap.lane.length - 1] : trap.lane[0];
        hooks.cue("trap-darts", { x: from.x + 6, y: from.y + 6, z: from.z });
      } else if (trap.state === "firing") {
        trap.state = "rearm";
        trap.timer = DART_REARM;
      } else {
        trap.state = "armed";
      }
      continue;
    }
    // The boulder: a beat of rumbling, then it rolls the stair once.
    if (trap.state === "fuse") {
      if (--trap.timer > 0) continue;
      const start = trap.path[0];
      trap.state = "firing";
      trap.roll = { x: start.x, y: start.y, z: start.z, along: 0, speed: 0.35, spin: 0 };
      continue;
    }
    const ball = trap.roll!;
    ball.speed = Math.min(BOULDER_TOP_SPEED, ball.speed + 0.035);
    ball.along += ball.speed;
    ball.spin += ball.speed / BOULDER_RADIUS;
    const at = pointAlong(trap.path, ball.along);
    const dx = at.x - ball.x, dy = at.y - ball.y, step = Math.hypot(dx, dy) || 1;
    Object.assign(ball, { x: at.x, y: at.y, z: at.z });
    for (const walker of walkers) {
      if (Math.hypot(walker.x - ball.x, walker.y - ball.y) > BOULDER_RADIUS + 5 || Math.abs(walker.z - ball.z) > 12) continue;
      strikeOnce(trap, walker, dx / step, dy / step);
    }
    if (at.end) {
      trap.state = "spent";
      hooks.cue("trap-crash", ball);
    }
  }
}

/** The point `along` units down a polyline, and whether that is its end. */
export function pointAlong(path: readonly CaveTrapCell[], along: number): CaveTrapCell & { end: boolean } {
  let left = along;
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i], b = path[i + 1];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (left <= length) {
      const u = length ? left / length : 1;
      return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u, end: false };
    }
    left -= length;
  }
  const last = path[path.length - 1];
  return { ...last, end: true };
}

/** Whether a lane is live now or will be within `margin` ticks. */
function threatens(trap: CaveTrap, t: number, margin: number): boolean {
  if (trap.kind === "darts") return trap.state === "fuse" || trap.state === "firing";
  if (trap.kind === "blade" || trap.kind === "collapse") return true;
  if (trap.kind !== "spikes") return false;
  return (t + trap.phase) % SPIKE_PERIOD >= SPIKE_PERIOD - SPIKE_UP - SPIKE_WARN - margin;
}

/**
 * Whether a walker about to cross from (x, y) to (tx, ty) should hold back: the
 * line runs through a dart lane or spikes that are live, or soon will be. One
 * already standing in the lane is never held, so it carries on out.
 */
export function trapHoldsWay(traps: readonly CaveTrap[], t: number, x: number, y: number, tx: number, ty: number): boolean {
  const inside = (cell: CaveTrapCell, px: number, py: number, pad: number) =>
    px > cell.x - pad && px < cell.x + TILE + pad && py > cell.y - pad && py < cell.y + TILE + pad;
  const length = Math.hypot(tx - x, ty - y);
  const samples = Math.max(1, Math.ceil(length / 3));
  for (const trap of traps) {
    if (!trap.lane.length || !threatens(trap, t, 24)) continue;
    // Collapse tiles only trigger when stepped directly on (`onTrapTile`), so a
    // 5-unit pad would falsely stall walkers skirting the adjacent safe tile.
    const pad = trap.kind === "collapse" ? 1 : 5;
    if (trap.lane.some(cell => inside(cell, x, y, pad))) continue;
    for (let i = 1; i <= samples; i++) {
      const px = x + (tx - x) * i / samples, py = y + (ty - y) * i / samples;
      if (!trap.lane.some(cell => inside(cell, px, py, pad))) continue;
      // Cracked flags: never walk onto them. A blade: wait while it will be
      // near where the line crosses, over the next few steps.
      if (trap.kind === "collapse" && trap.state === "armed") return true;
      if (trap.kind === "blade") {
        let near = false;
        for (let dt = 0; dt <= 22 && !near; dt += 2) near = bladeAt(trap, t + dt, px, 10);
        if (near) return true;
        break;
      }
      if (trap.kind !== "collapse") return true;
      break;
    }
  }
  return false;
}
