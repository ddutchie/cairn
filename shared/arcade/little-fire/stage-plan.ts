/**
 * Realm rooms drawn as text and built into tile ground (`TileStage`).
 *
 * Rows run north to south, one character per 12-unit tile, with the last row at
 * y 0 and the middle column on x 0. Keep plans near the origin: tile keys only
 * reach about 24,500 units.
 *
 *   space   rock          0-9   floor, that many 6-unit treads up
 *   .       floor at 0    P     a stone support
 *   ^       floor spikes  o     a pot
 *   !       a blade swinging along the row
 *   _       cracked flags that give way
 *
 * Any other character is floor and a mark the realm reads by name (a foe, a
 * forge, the way out). Every non-digit stands at the height of the digit or dot
 * to its west, so a mark on a ledge stays on the ledge.
 */
import { CAVE_TILE, caveTileKey } from "./cave";
import { CAVE_STEP } from "./cave-relief";
import { bucketCaveScenery } from "./cave-scenery";
import { COLLAPSE_DEPTH, makeTrap } from "./cave-traps";
import type { TileStage } from "./stage";

export type StageMark = { x: number; y: number; z: number };

/** The tiles a prop fills, and whether shots stop at it too. */
export interface PropFoot { foot?: readonly [wide: number, deep: number]; tall?: boolean }

export interface StagePlan {
  rows: readonly string[];
  style: TileStage["style"];
  /** Marks that stand in the rock instead of on floor. */
  wall?: string;
  /** Marks whose tile lies this many treads under the floor round it. */
  sunk?: Readonly<Record<string, number>>;
  props?: Readonly<Record<string, PropFoot>>;
  /** Dressed stone and flags instead of raw rock, by row. */
  built?: (row: number) => boolean;
  /** Treads a row's zero stands at. */
  rise?: (row: number) => number;
}

const PILLAR_RADIUS = 10;
type Cell = { x: number; y: number; z: number };

export function buildStage({ rows, style, wall = "", sunk = {}, props = {}, built, rise }: StagePlan) {
  type World = TileStage["world"];
  const floor: World["floor"] = new Map(), decks: World["decks"] = new Map();
  const marks = new Map<string, StageMark[]>();
  const pillars: { x: number; y: number; z: number; radius: number }[] = [];
  const pots: World["pots"] = [];
  const traps: TileStage["traps"] = [];
  const cracked: Cell[] = [];
  const dressed = new Set<number>();
  /** Prop tiles: `tall` stops feet and shots, `low` only feet. */
  const tall = new Set<number>(), low = new Set<number>();
  const mark = (c: string, at: StageMark) => marks.set(c, [...marks.get(c) ?? [], at]);
  const left = -Math.floor(Math.max(...rows.map(row => row.length)) / 2) * CAVE_TILE;
  rows.forEach((row, r) => {
    const y = (rows.length - 1 - r) * CAVE_TILE;
    const level = (rise?.(r) ?? 0) * CAVE_STEP;
    let z = level, stripOf = "";
    let strip: Cell[] = [];
    [...row].forEach((c, i) => {
      const x = left + i * CAVE_TILE, mid = { x: x + CAVE_TILE / 2, y: y + CAVE_TILE / 2, z };
      if (c !== stripOf) stripOf = "";
      if (wall.includes(c)) mark(c, { ...mid, z: 0 });
      if (c === " " || wall.includes(c)) { z = level; return; }
      if (c === ".") z = level;
      else if (c >= "0" && c <= "9") z = level + Number(c) * CAVE_STEP;
      mid.z = z - (sunk[c] ?? 0) * CAVE_STEP;
      const key = caveTileKey(x, y);
      floor.set(key, { x, y, z: mid.z, base: mid.z });
      if (built?.(r)) dressed.add(key);
      if (c === "P") pillars.push({ ...mid, radius: PILLAR_RADIUS });
      else if (c === "o") pots.push({ x: mid.x, y: mid.y, z, healing: 16, broken: false });
      else if (c === "^" || c === "!") {
        if (!stripOf) traps.push(makeTrap(c === "^" ? "spikes" : "blade", 0, { lane: strip = [], phase: c === "^" ? 0 : r * 37 }));
        stripOf = c;
        strip.push({ x, y, z });
      } else if (c === "_") cracked.push({ x, y, z });
      else if (!/[.0-9]/.test(c)) mark(c, mid);
    });
  });
  // Each patch of cracked flags falls as one, its southern row half as far so there is a way back out.
  while (cracked.length) {
    const lane = [cracked.pop()!];
    for (const cell of lane) {
      for (let i = cracked.length - 1; i >= 0; i--) {
        if (Math.abs(cracked[i].x - cell.x) + Math.abs(cracked[i].y - cell.y) === CAVE_TILE) lane.push(...cracked.splice(i, 1));
      }
    }
    const south = Math.min(...lane.map(cell => cell.y));
    traps.push(makeTrap("collapse", 0, { lane, drops: lane.map(cell => (cell.y === south ? COLLAPSE_DEPTH / 2 : COLLAPSE_DEPTH)) }));
  }
  const blocked = new Set<number>();
  for (const { x, y, radius } of pillars) {
    for (const cell of floor.values()) {
      if (Math.hypot(cell.x + 6 - x, cell.y + 6 - y) < radius + 2) blocked.add(caveTileKey(cell.x, cell.y));
    }
  }
  for (const [c, { foot: [wide, deep] = [1, 1], tall: high }] of Object.entries(props)) {
    for (const at of marks.get(c) ?? []) {
      for (let dx = 0; dx < wide; dx++) {
        for (let dy = 0; dy < deep; dy++) {
          (high ? tall : low).add(caveTileKey(at.x + (dx - (wide - 1) / 2) * CAVE_TILE, at.y + (dy - (deep - 1) / 2) * CAVE_TILE));
        }
      }
    }
  }
  const potTiles: TileStage["potTiles"] = new Map();
  for (const pot of pots) potTiles.set(caveTileKey(pot.x, pot.y), pot);
  const none = () => new Map<number, never[]>();
  const stage: TileStage = {
    style, blocked, potTiles, traps, gates: [], built: dressed, collapses: 0,
    trapAvoid: new Set(traps.flatMap(trap => (trap.kind === "collapse" ? trap.lane : [])).map(cell => caveTileKey(cell.x, cell.y))),
    world: { floor, decks, pots, halfLength: Infinity },
    sluice: { x: Infinity, y: Infinity, drained: true, crossingTiles: new Set(), lakeCells: new Set() },
    scenery: {
      growth: none(), water: none(), plants: none(), decor: none(), secrets: none(), springs: none(), falls: none(),
      minnows: none(), ruins: none(), wards: none(), crystals: none(), drips: none(), lamps: none(),
      pillars: bucketCaveScenery(pillars), pots: bucketCaveScenery(pots),
    },
  };
  return { stage, marks, tall, low };
}
