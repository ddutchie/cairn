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
 *
 * Any other character is floor and a mark the realm reads by name (a foe, a
 * forge, the way out). Every non-digit stands at the height of the digit or dot
 * to its west, so a mark on a ledge stays on the ledge.
 */
import { CAVE_TILE, caveTileKey } from "./cave";
import { CAVE_STEP } from "./cave-relief";
import { bucketCaveScenery } from "./cave-scenery";
import { makeTrap } from "./cave-traps";
import type { TileStage } from "./stage";

export type StageMark = { x: number; y: number; z: number };

export interface StagePlan {
  rows: readonly string[];
  style: TileStage["style"];
}

const PILLAR_RADIUS = 10;

export function buildStage({ rows, style }: StagePlan): { stage: TileStage; marks: Map<string, StageMark[]> } {
  type World = TileStage["world"];
  const floor: World["floor"] = new Map(), decks: World["decks"] = new Map();
  const marks = new Map<string, StageMark[]>();
  const pillars: { x: number; y: number; z: number; radius: number }[] = [];
  const pots: World["pots"] = [];
  const traps: TileStage["traps"] = [];
  const left = -Math.floor(Math.max(...rows.map(row => row.length)) / 2) * CAVE_TILE;
  rows.forEach((row, r) => {
    const y = (rows.length - 1 - r) * CAVE_TILE;
    let z = 0;
    let strip: { x: number; y: number; z: number }[] | null = null;
    [...row].forEach((c, i) => {
      if (c === " ") { z = 0; strip = null; return; }
      if (c === ".") z = 0;
      else if (c >= "0" && c <= "9") z = Number(c) * CAVE_STEP;
      const x = left + i * CAVE_TILE, mid = { x: x + CAVE_TILE / 2, y: y + CAVE_TILE / 2, z };
      floor.set(caveTileKey(x, y), { x, y, z, base: z });
      if (c !== "^") strip = null;
      if (c === "P") pillars.push({ ...mid, radius: PILLAR_RADIUS });
      else if (c === "o") pots.push({ x: mid.x, y: mid.y, z, healing: 16, broken: false });
      else if (c === "^") {
        if (!strip) traps.push(makeTrap("spikes", 0, { lane: strip = [] }));
        strip.push({ x, y, z });
      } else if (!/[.0-9]/.test(c)) marks.set(c, [...marks.get(c) ?? [], mid]);
    });
  });
  const blocked = new Set<number>();
  for (const { x, y, radius } of pillars) {
    for (const cell of floor.values()) {
      if (Math.hypot(cell.x + 6 - x, cell.y + 6 - y) < radius + 2) blocked.add(caveTileKey(cell.x, cell.y));
    }
  }
  const potTiles: TileStage["potTiles"] = new Map();
  for (const pot of pots) potTiles.set(caveTileKey(pot.x, pot.y), pot);
  const none = () => new Map<number, never[]>();
  return {
    marks,
    stage: {
      style, blocked, potTiles, traps, gates: [], built: new Set(), collapses: 0, trapAvoid: new Set(),
      world: { floor, decks, pots, halfLength: Infinity },
      sluice: { x: Infinity, y: Infinity, drained: true, crossingTiles: new Set(), lakeCells: new Set() },
      scenery: {
        growth: none(), water: none(), plants: none(), decor: none(), secrets: none(), springs: none(), falls: none(),
        minnows: none(), ruins: none(), wards: none(), crystals: none(), drips: none(), lamps: none(),
        pillars: bucketCaveScenery(pillars), pots: bucketCaveScenery(pots),
      },
    },
  };
}
