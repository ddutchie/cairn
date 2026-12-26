/**
 * What the player knows of a cavern's rooms: where they have been, what each way leads to, and
 * what holds a gate shut. A room next to one they have been in is known to be there and no more,
 * so the map hints at a side path without giving it away. `passes/cave/room-map.ts` draws it.
 */
import { CELL_SPACING } from "./cave";
import type { LittleFireSim } from "./sim";

export interface MapRoom {
  index: number;
  /** Its place among the rooms: east and north, a room apart. */
  east: number; north: number;
  been: boolean; won: boolean; here: boolean;
  /** Holds a key still to be won, for a gate the player has come to. */
  key: boolean;
  chest: boolean;
}
export interface MapWay {
  from: number; to: number;
  /** The player knows both ends. */
  been: boolean;
  /** Shut until its key is found, or until it is unbarred from the other side. */
  shut: "key" | "bar" | null;
  /** One can only go down, `from` to `to`. */
  drop: boolean;
}

export function roomMap(sim: LittleFireSim): { rooms: MapRoom[]; ways: MapWay[] } {
  const cave = sim.cave!, { been, won } = sim.caveRooms, last = cave.regions.length - 1;
  const known = new Set(been), ways: MapWay[] = [], wanted = new Set<string>();
  for (const edge of cave.edges) {
    const { from, to } = edge, both = been.has(from) && been.has(to);
    // The way back up a drop, and a loop's far end, are only known once both ends are.
    if (!both && (edge.shortcut || !(been.has(from) || (been.has(to) && !edge.oneWay)))) continue;
    known.add(from).add(to);
    const gate = cave.gates.find(g => g.regionIndex === from && g.toRegion === to);
    const shut = !gate || sim.isCaveGateOpen(gate) ? null : gate.openFromFar ? "bar" : gate.lock && !sim.hasCaveKey(gate.lock) ? "key" : null;
    if (shut === "key") wanted.add(gate!.lock!);
    ways.push({ from, to, been: both, shut, drop: !!edge.oneWay });
  }
  const holds = (i: number) => !!cave.regions[i].keyId && wanted.has(cave.regions[i].keyId!);
  // Before a sealed gate the player is told where its key lies, so its room shows too.
  cave.regions.forEach((_, i) => { if (holds(i)) known.add(i); });
  return {
    ways,
    rooms: [...known].sort((a, b) => a - b).map(index => ({
      index, east: Math.round(cave.regions[index].x / CELL_SPACING), north: Math.round(cave.regions[index].origin / CELL_SPACING),
      been: been.has(index), won: won.has(index), here: index === cave.index, key: holds(index), chest: index === last,
    })),
  };
}
