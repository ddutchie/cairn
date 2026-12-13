import { describe, expect, it } from "vitest";
import { buildCave } from "./cave";
import { LittleFireSim } from "./sim";

function approach(ticks: number) {
  const sim = new LittleFireSim({ width: 233, height: 320 });
  sim.startGame("melee");
  sim.discoverCave();
  for (let i = 0; i < ticks; i++) {
    Object.assign(sim.hero, sim.caveEntrance);
    sim.step();
  }
  Object.assign(sim.hero, sim.caveEntrance);
  expect(sim.cave).toBeNull();
  return sim;
}

describe("cave preparation", () => {
  it("transfers the prepared floor only once, even on another visit with the same seed", () => {
    const sim = approach(240);
    const prepared = sim["caveMode"]["preparation"]?.ready;
    expect(prepared).toBeDefined();
    expect(sim.enterCave()).toBe(true);
    expect(sim.cave!.world.floor).toBe(prepared!.world.floor);
    sim.leaveCave();
    sim.allowCaveVisit();
    Object.assign(sim.hero, sim.caveEntrance);
    expect(sim.enterCave()).toBe(true);
    expect(sim.cave!.world.floor).not.toBe(prepared!.world.floor);
  });

  it("finishes an in-progress layout on early entry", () => {
    const sim = approach(5);
    const job = sim["caveMode"]["preparation"]!;
    expect(job.ready).toBeUndefined();
    expect(sim.enterCave()).toBe(true);
    expect(job.steps.next().done).toBe(true);
    const expected = buildCave(job.seed, job.quadrant);
    expect(sim.cave!.world.floor).toEqual(expected.world.floor);
    expect(sim.cave!.graph).toEqual(expected.graph);
  });

  it("checks the entrance and seed again before consuming a layout", () => {
    const sim = approach(240);
    const job = sim["caveMode"]["preparation"]!;
    const other = sim.caveEntrances.find(e => Math.sign(e.x) !== Math.sign(sim.caveEntrance!.x))!;
    sim.caveEntrance = other;
    Object.assign(sim.hero, other);
    expect(sim.enterCave()).toBe(true);
    expect(sim.cave!.style).not.toBe(job.ready!.style);
  });

  it("drops a stale layout on a new day or when walking away", () => {
    const sim = approach(5);
    const old = sim["caveMode"]["preparation"]!;
    sim.day++;
    sim.step();
    expect(sim["caveMode"]["preparation"]!.seed).not.toBe(old.seed);
    sim.hero.x = sim.caveEntrance!.x + 700;
    sim.step();
    expect(sim["caveMode"]["preparation"]).toBeNull();
  });
});
