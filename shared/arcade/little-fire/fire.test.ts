import { expect, it } from "vitest";
import { LittleFireSim } from "./sim";
import { FIRE_FEED_RANGE } from "./tuning";

it("charges one wood for a top-up and ignores repeat presses until fuel gain is visible", () => {
  const sim = new LittleFireSim({ width: 480, height: 270 });
  sim.startGame("range");
  Object.assign(sim.hero, { x: sim.fire.x, y: sim.fire.y, wood: 3 });
  sim.fire.fuel = sim.fire.maxFuel - 4;
  expect(sim.feedFire()).toBe(true);
  expect(sim.hero.wood).toBe(2);
  expect(sim.fire.fuel).toBe(sim.fire.maxFuel);
  const score = sim.score;
  expect(sim.canFeedFire).toBe(false);
  sim.fire.fuel -= 0.1;
  expect(sim.feedFire()).toBe(false);
  expect(sim.hero.wood).toBe(2);
  expect(sim.score).toBe(score);
  sim.fire.fuel -= 1;
  expect(sim.canFeedFire).toBe(true);
  sim.hero.x += FIRE_FEED_RANGE + 1;
  expect(sim.feedFire()).toBe(false);
  expect(sim.hero.wood).toBe(2);
});
