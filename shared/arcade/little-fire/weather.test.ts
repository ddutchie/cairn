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

  it("turns a storm into full blizzard snow above the snow line and fades out rain audio", async () => {
    const { pickWeather } = await import("./render");
    const { SNOW_LINE } = await import("./weather");
    expect(pickWeather("storm", "clearing", SNOW_LINE + 1)).toEqual({ type: "snow", intensity: 1 });
    expect(pickWeather("squall", "clearing", SNOW_LINE + 1)).toEqual({ type: "snow", intensity: 0.8 });
    expect(pickWeather("storm", "clearing", 0)).toEqual({ type: "rain", intensity: 1 });

    const sim = new LittleFireSim({ ...SIZE, projects: DEMO_DATA.projects });
    sim.startGame("melee");
    Object.assign(sim, { weather: "storm" });
    sim.hero.z = 0;
    expect(sim.ambience.rain).toBe(1);
    sim.hero.z = SNOW_LINE + 4;
    expect(sim.ambience.rain).toBe(0);
    expect(sim.ambience.wind).toBe(1);
  });
});

describe("ash", () => {
  it("falls on Act II's first day, burns the fire a touch slower and piles no snow", async () => {
    const { weatherForDay } = await import("./weather");
    const { pickWeather } = await import("./render");
    expect(weatherForDay(4)).toBe("ash");
    expect(weatherBurn("ash", false)).toBe(0.95);
    expect(isSnowy("ash")).toBe(false);
    expect(isGusty("ash")).toBe(false);
    expect(pickWeather("ash", "clearing", 0).type).toBe("ash");
  });
});

describe("lightning and the northern lights", () => {
  const night = () => {
    const sim = new LittleFireSim({ width: 233, height: 320, projects: DEMO_DATA.projects });
    sim.startGame("melee");
    Object.assign(sim, { weather: "storm", phase: "night" });
    return sim;
  };

  it("strikes a tree outside the fire's light, which burns, then falls as logs", async () => {
    const { LIGHTNING_BURN, LIGHTNING_GAP_MIN } = await import("./tuning");
    const sim = night();
    const inner = sim as unknown as { strikeCd: number; stepLightning(): void; woodlandSystem: { stepTreesAndDrops(): void } };
    inner.strikeCd = 1;
    inner.stepLightning();
    const struck = sim.trees.find(t => t.burn);
    expect(struck).toBeTruthy();
    expect(Math.hypot(struck!.x - sim.fire.x, struck!.y - sim.fire.y)).toBeGreaterThan(sim.fireLightRadius);
    expect(inner.strikeCd).toBeGreaterThanOrEqual(LIGHTNING_GAP_MIN);
    expect(sim.lightning).toBeTruthy();
    const drops = sim.drops.length, chopped = sim.treesChopped;
    for (let i = 0; i < LIGHTNING_BURN; i++) inner.woodlandSystem.stepTreesAndDrops();
    expect(struck!.hp).toBe(0);
    expect(sim.drops.length).toBeGreaterThan(drops);
    expect(sim.treesChopped).toBe(chopped);
  });

  it("hurts a hero standing too close", async () => {
    const { LIGHTNING_DAMAGE } = await import("./tuning");
    const sim = night();
    const tr = sim.trees.find(t => t.hp > 0)!;
    Object.assign(sim.hero, { x: tr.x + 10, y: tr.y });
    const hp = sim.hero.hp;
    sim.strikeTree(tr);
    expect(sim.hero.hp).toBe(hp - LIGHTNING_DAMAGE);
  });

  it("brings the northern lights on most snowy nights, the same for a seed and day", async () => {
    const { auroraTonight } = await import("./weather");
    expect(auroraTonight(7, 10, "storm")).toBe(false);
    const nights = Array.from({ length: 30 }, (_, d) => auroraTonight(7, d, "snow"));
    expect(nights.filter(Boolean).length).toBeGreaterThan(10);
    expect(nights.filter(Boolean).length).toBeLessThan(30);
    expect(auroraTonight(7, 11, "snow")).toBe(auroraTonight(7, 11, "snow"));
  });
});
