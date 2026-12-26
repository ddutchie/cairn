import { expect, it } from "vitest";
import { NO_HUD } from "../pixel/hud";
import { Autopilot, TripBot } from "./autopilot";
import { CAVE_TILE, caveCellKey } from "./cave";
import { CaveFlow, caveNodeAt, DECK_NODE } from "./cave-nav";
import { equipFor } from "./loadout";
import type { HeroClass } from "./models";
import { LittleFireSim } from "./sim";

it("finds the walker in the passage under a bridge, not the deck over their head", () => {
  // A deck along row 0 over a deep passage; a stair down from its east end leads back under it.
  const floor = new Map<number, { x: number; y: number; z: number }>(), decks = new Map(floor);
  const put = (map: typeof floor, c: number, r: number, z: number) => map.set(caveCellKey(c, r), { x: c * CAVE_TILE, y: r * CAVE_TILE, z });
  for (let c = 0; c <= 6; c++) { put(decks, c, 0, 0); put(floor, c, 0, -60); }
  for (let c = 7; c <= 16; c++) put(floor, c, 0, -(c - 7) * 6);
  for (let r = 1; r <= 3; r++) put(floor, 16, r, -60);
  for (let c = 0; c <= 15; c++) put(floor, c, 3, -60);
  for (let r = 1; r <= 2; r++) put(floor, 3, r, -60);
  const flow = new CaveFlow(), at = (c: number) => (c + 0.5) * CAVE_TILE;
  flow.build(floor, at(0), at(0), 1e6, () => true, decks, 0, { x: at(3), y: at(0), z: -60, slack: 2 });
  const under = caveNodeAt(floor, decks, at(3), at(0), -60);
  expect(under).toBeLessThan(DECK_NODE);
  expect(flow.dist.get(under)).toBeGreaterThan(20);
});

/** Bots through a cavern of `world`; true once they are out, one way or the other. */
function through(world: number, day: number, classes: HeroClass[]): boolean {
  const sim = new LittleFireSim({ width: 480, height: 270, hud: NO_HUD, standalone: true });
  sim.standaloneSeed = world;
  sim.startGame(classes[0]);
  sim.day = day;
  for (const cls of classes.slice(1)) sim.addPlayer(cls, new Autopilot());
  sim["eachPlayer"](() => equipFor(sim, day, "par"));
  sim.storyCard = null;
  sim.fire.fuel = 90;
  sim.discoverCave();
  Object.assign(sim.hero, sim.caveEntrance!);
  expect(sim.enterCave()).toBe(true);
  for (let i = 0; i < 1200 && !sim.cave; i++) sim.step();
  const bot = new TripBot();
  for (let i = 0; i < 60 * 240 && sim.cave && !sim.players.every(p => p.finds.chestTaken); i++) {
    bot.step(sim);
    sim.step();
  }
  return !sim.cave || sim.players.every(p => p.finds.chestTaken);
}

// Each of these once held the bots for good: rooms apart, an island for a goal, a ward stone behind pots, a cracked wall.
it.each([
  [11, 13, ["range", "melee"]], [4, 6, ["magic"]], [13, 6, ["magic", "melee", "range"]], [62, 13, ["magic"]],
] as [number, number, HeroClass[]][])("brings bots through the cavern of world %i on day %i", (world, day, classes) => {
  expect(through(world, day, classes)).toBe(true);
});

it("opens a gate underfoot the moment it counts as open, whichever room the group is in", () => {
  const sim = new LittleFireSim({ width: 480, height: 270, hud: NO_HUD, standalone: true });
  sim.standaloneSeed = 201;
  sim.startGame("range");
  sim.day = 13;
  sim.discoverCave();
  Object.assign(sim.hero, sim.caveEntrance!);
  sim.enterCave();
  const cave = sim.cave!, gate = cave.gates.find(g => !g.openFromFar && !g.lock && g.regionIndex === cave.sluice.index)!;
  const shut = () => [...gate.tiles].some(tile => sim["caveMode"].closedGates().has(tile));
  sim["caveMode"].clearedRegions.add(gate.regionIndex);
  expect([sim.isCaveGateOpen(gate), shut()]).toEqual([false, true]);
  const stamp = sim.stageGates;
  // Its lake drains while the fight is in another room: nothing else changes.
  cave.sluice.drained = true;
  expect([sim.isCaveGateOpen(gate), shut(), sim.stageGates === stamp]).toEqual([true, false, false]);
});
