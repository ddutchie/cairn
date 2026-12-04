import { describe, expect, it } from "vitest";
import { DEMO_DATA } from "../pixel/arcade-data";
import { LittleFireSim } from "./sim";
import { isGusty, isSnowy, MIST_SPAWN, weatherBurn } from "./weather";

const SIZE = { width: 233, height: 320 };

describe("mist and blizzard", () => {
  it("makes a blizzard snow with a storm's gusts, which a windbreak tames", () => {
    expect(isSnowy("blizzard") && isGusty("blizzard")).toBe(true);
    expect(isSnowy("storm") || isGusty("snow") || isGusty("mist")).toBe(false);
    expect(weatherBurn("blizzard", false)).toBe(weatherBurn("storm", false));
    expect(weatherBurn("blizzard", true)).toBe(weatherBurn("snow", false));
    expect(weatherBurn("mist", false)).toBeLessThan(1);
  });

  it("lets a windbreak go up, and gusts blow, on a blizzard night", () => {
    const sim = new LittleFireSim({ ...SIZE, projects: DEMO_DATA.projects });
    sim.startGame("melee");
    Object.assign(sim, { weather: "blizzard" });
    Object.assign(sim.hero, { x: 0, y: 20, wood: 10 });
    expect(sim.canBuildWindbreak).toBe(true);
    Object.assign(sim, { weather: "snow" });
    expect(sim.canBuildWindbreak).toBe(false);
  });

  it("brings raiders out of the mist closer to the fire", () => {
    const reach = (weather: "clear" | "mist") => {
      const sim = new LittleFireSim({ ...SIZE, projects: DEMO_DATA.projects });
      sim.startGame("melee");
      Object.assign(sim, { weather, day: 3 });
      let far = 0;
      for (let i = 0; i < 40; i++) far = Math.max(far, Math.hypot(...(({ x, y }) => [x, y])(sim.spawnWaveEnemy("imp"))));
      return far;
    };
    expect(reach("mist")).toBeLessThan(reach("clear") * (MIST_SPAWN + 0.05));
  });
});
