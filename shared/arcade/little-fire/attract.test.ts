import { expect, it } from "vitest";
import { AttractMode, IDLE_TICKS, SCENE_TICKS } from "./attract";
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

it("rotates unlocked heroes through distinct worlds, storms, waves and a Titan", () => {
  const sim = title();
  advance(sim, IDLE_TICKS);
  const worlds = new Set<number>();
  const heroes = new Set<string>();
  for (const day of [1, 8, 2, 6]) {
    const guest = sim.attract!.guest!;
    expect(guest.day).toBe(day);
    worlds.add(guest.seed);
    heroes.add(guest.heroClass);
    let combat = false, titan = false;
    for (let i = 0; i < SCENE_TICKS; i++) {
      combat ||= guest.enemies.length > 0;
      titan ||= guest.enemies.some(e => e.kind === "titan");
      sim.step();
    }
    if (day === 8) expect(guest.weather).toBe("storm");
    if (day === 2) expect(combat).toBe(true);
    if (day === 6) expect(titan).toBe(true);
  }
  expect(worlds.size).toBe(4);
  expect(heroes).toEqual(new Set(["magic", "range", "melee"]));
});

it("only features the Hearth Keeper after the title has unlocked the class", () => {
  const sim = title();
  sim.heroClass = "keeper"; // A stale selection cannot bypass the roster.
  advance(sim, IDLE_TICKS);
  expect(sim.attract?.guest?.heroClass).not.toBe("keeper");
  sim.valhallaReached = true;
  const heroes = new Set<string>();
  for (let i = 0; i < 4; i++) {
    advance(sim, SCENE_TICKS);
    heroes.add(sim.attract!.guest!.heroClass);
  }
  expect(heroes).toEqual(new Set(["magic", "range", "melee", "keeper"]));
});
