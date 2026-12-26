import { expect, it } from "vitest";
import { NO_HUD } from "../pixel/hud";
import { roomMap } from "./room-map";
import { LittleFireSim } from "./sim";

/** A branching cavern: 0-1-2-3-4-7 to the chest, 5 off 1 with a drop to 6, and 6 behind 2 with the key to 4. */
function cavern() {
  const sim = new LittleFireSim({ width: 480, height: 270, hud: NO_HUD, standalone: true });
  sim.standaloneSeed = 201;
  sim.startGame("range");
  sim.day = 13;
  sim.discoverCave();
  Object.assign(sim.hero, sim.caveEntrance!);
  sim.enterCave();
  const mode = sim["caveMode"], cave = sim.cave!;
  const stand = (at: number, been: number[], won: number[]) => {
    cave.index = at;
    mode.visitedRegions = new Set(been);
    mode.clearedRegions = new Set(won);
    return roomMap(sim);
  };
  return { sim, mode, cave, stand };
}

it("shows the first room and only that something lies beyond", () => {
  const { rooms, ways } = roomMap(cavern().sim);
  expect(rooms.map(r => [r.index, r.been, r.here, r.won])).toEqual([[0, true, true, false], [1, false, false, false]]);
  expect(ways.map(w => [w.from, w.to, w.been])).toEqual([[0, 1, false]]);
});

it("hints at side rooms next to where the player has been, and at no others", () => {
  const { rooms } = cavern().stand(1, [0, 1], [0]);
  expect(rooms.map(r => r.index)).toEqual([0, 1, 2, 5]);
  expect(rooms.some(r => r.chest || r.key)).toBe(false);
});

it("marks a sealed gate and the room with its key, until the key is won", () => {
  const { sim, mode, cave, stand } = cavern();
  const lock = cave.gates.find(g => g.regionIndex === 3 && g.toRegion === 4)!.lock!;
  const before = stand(3, [0, 1, 2, 3], [0, 1, 2, 3]);
  expect(before.ways.find(w => w.to === 4)!.shut).toBe("key");
  expect(before.rooms.filter(r => r.key).map(r => r.index)).toEqual([6]);
  expect(before.ways.find(w => w.to === 6)!.shut).toBe("bar");
  mode.collectedKeys.add(lock);
  const after = roomMap(sim);
  expect([after.ways.find(w => w.to === 4)!.shut, after.rooms.some(r => r.key)]).toEqual([null, false]);
  // From below, the drop it came by is only drawn once the ledge above it is known too.
  expect(stand(6, [0, 1, 2, 6], []).ways.some(w => w.drop)).toBe(false);
  expect(stand(6, [0, 1, 5, 6], []).ways.find(w => w.drop)).toMatchObject({ from: 5, to: 6, been: true });
});

it("shows the chest from the room before it, each room in a place of its own", () => {
  const { rooms } = cavern().stand(4, [0, 1, 2, 3, 4], [0, 1, 2, 3, 4]);
  expect(rooms.find(r => r.chest)).toMatchObject({ index: 7, been: false });
  expect(new Set(rooms.map(r => `${r.east},${r.north}`)).size).toBe(rooms.length);
});
