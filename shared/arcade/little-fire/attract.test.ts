import { expect, it } from "vitest";
import { AttractMode, IDLE_TICKS } from "./attract";
import { LittleFireSim } from "./sim";

function title() {
  const sim = new LittleFireSim({ width: 640, height: 360, best: 123 });
  sim.attract = new AttractMode();
  return sim;
}

function advance(sim: LittleFireSim, n: number) {
  for (let i = 0; i < n; i++) sim.step();
}

it("starts a separate live run after 20 seconds of uninterrupted class selection", () => {
  const sim = title();
  sim.showSettings = true;
  advance(sim, IDLE_TICKS);
  sim.showSettings = false;
  advance(sim, IDLE_TICKS - 1);
  expect(sim.attract?.guest).toBeUndefined();
  advance(sim, 120);
  expect(sim.attract?.guest?.t).toBeGreaterThan(30);
  expect(sim.state).toBe("title");
  expect(sim.best).toBe(123);
  sim.persist(() => { throw Error("guest save leaked"); });
  expect(sim.events).toEqual([]);
  sim.setKey("Enter", true);
  expect(sim.attract?.guest).toBeUndefined();
  expect(sim.state).toBe("title");
});
