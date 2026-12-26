import { expect, it } from "vitest";
import { Autopilot, playDay, setupNight } from "./autopilot";
import { CYCLE_FRAMES, LittleFireSim } from "./sim";

it("starts late dusk fixtures with the weather and snow of their act", () => {
  const sim = new LittleFireSim({ width: 480, height: 270 });
  setupNight(sim, "range", 12, true);
  expect(sim.weather).toBe("blizzard");
  expect(sim.snowCover).toBe(1);
  setupNight(sim, "range", 4, true);
  expect(sim.weather).toBe("ash");
  expect(sim.snowCover).toBe(0);
});

it("counts a living Titan swept away at dawn as banished", () => {
  const sim = new LittleFireSim({ width: 480, height: 270 });
  setupNight(sim, "melee", 3, true);
  sim.phase = "night";
  sim.cycleTick = CYCLE_FRAMES - 1;
  sim.spawnBoss();
  expect(playDay(sim, new Autopilot()).boss).toBe("banished");
});

it("holds a healthy Mystic near the hearth but retreats when wounded", () => {
  const sim = new LittleFireSim({ width: 480, height: 270 });
  setupNight(sim, "magic", 3, true);
  sim.phase = "night";
  sim.hero.y = -14;
  const foe = sim.spawnWaveEnemy("imp");
  Object.assign(foe, { x: 0, y: -25 });
  const bot = new Autopilot();
  const think = () => { for (let i = 0; i < 20; i++) bot.tick(sim); };
  think();
  expect(sim.moveTarget).toBeNull();
  sim.hero.hp = 10;
  think();
  expect(sim.moveTarget).not.toBeNull();
});
