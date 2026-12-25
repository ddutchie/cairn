import { describe, expect, it } from "vitest";
import { Autopilot } from "./autopilot";
import type { LittleFireSave } from "./save";
import { LittleFireSim } from "./sim";
import { StormSystem, type StormCtx } from "./systems/storm";
import { GUST_GAP_MIN, GUST_GAP_SPREAD, GUST_WARN, SQUALL_BURN, STORM_BURN, WINDBREAK_COST, WINDBREAK_HP } from "./tuning";
import { treeWind, weatherBurn, weatherForDay } from "./weather";

it("builds foliage sway with the gust warning and returns to the prevailing wind", () => {
  const base = treeWind("storm");
  expect(treeWind("storm", GUST_WARN)).toBe(base);
  const mid = treeWind("storm", GUST_WARN / 2);
  expect(mid).toBeLessThan(base);
  expect(treeWind("storm", 1)).toBeLessThan(mid);
  expect(treeWind("storm", 0)).toBe(base);
});

const SIZE = { width: 233, height: 320 };

it("shelters low hearth sparks and leaves combat sparks alone", () => {
  const sim = new LittleFireSim(SIZE);
  sim.startGame("melee");
  sim.weather = "storm";
  Object.assign(sim.hero, { x: 6, y: 0, wood: 5 });
  const drift = (hearth: boolean) => {
    const spark = { x: 0, y: 0, z: 5, vx: 0, vy: 0, vz: 1, life: 22, maxLife: 22,
      kind: "ember" as const, hearth, color: "#fff2a0", size: 2 };
    sim.particles.push(spark);
    sim.step();
    return spark.vx;
  };
  const open = drift(true);
  expect(open).toBeLessThan(0);
  expect(drift(false)).toBe(0);
  expect(sim.buildWindbreak()).toBe(true);
  expect(drift(true)).toBeCloseTo(open * 0.2);
  sim.calm = true;
  expect(drift(true)).toBe(0);
});

/** A storm night by a lit fire, with the hero standing at it. */
function stormCtx(more: Partial<StormCtx> = {}) {
  const ctx = {
    addScore: () => {}, banner: () => {}, burst: () => {}, soundAt: () => {}, surfaceZ: () => 0,
    calm: false, grateMult: 1, day: 8, hasOath: () => false, events: [], pops: [], phase: "night", state: "play", weather: "storm", shake: 0,
    fire: { x: 0, y: 0, lit: true, fuel: 80, maxFuel: 120, level: 2 },
    hero: { x: 6, y: 0, wood: 5 },
    rand: () => 0.5,
    ...more,
  };
  return ctx as unknown as StormCtx & { events: string[]; pops: { text: string }[] };
}

/** Steps a storm until its next gust lands; returns the ticks it took. */
function untilGust(storm: StormSystem, ctx: { events: string[] }): number {
  for (let i = 1; i < GUST_GAP_MIN + GUST_GAP_SPREAD + GUST_WARN + 10; i++) {
    storm.step();
    if (ctx.events.includes("storm-gust")) return i;
  }
  throw new Error("no gust");
}

describe("Storm nights", () => {
  it("blows in on the last night of Act II and through Act III, and burns hotter", () => {
    expect([6, 8, 9].map(weatherForDay)).toEqual(["storm", "storm", "storm"]);
    expect(weatherBurn("storm", false)).toBe(STORM_BURN);
    expect(weatherBurn("storm", true)).toBe(SQUALL_BURN);
  });

  it("warns before a gust, then tears fuel off the fire", () => {
    const ctx = stormCtx();
    const storm = new StormSystem(ctx);
    const ticks = untilGust(storm, ctx);
    expect(ticks).toBe(GUST_GAP_MIN + GUST_WARN);
    expect(ctx.events.indexOf("storm-gust-warn")).toBeLessThan(ctx.events.indexOf("storm-gust"));
    expect(ctx.fire.fuel).toBeLessThanOrEqual(76);
    expect(ctx.fire.fuel).toBeGreaterThanOrEqual(74);
  });

  it("never puts the fire out with a gust alone", () => {
    const ctx = stormCtx({ fire: { x: 0, y: 0, lit: true, fuel: 3, maxFuel: 120, level: 1 } as StormCtx["fire"] });
    const storm = new StormSystem(ctx);
    untilGust(storm, ctx);
    expect(ctx.fire.fuel).toBe(1);
  });

  it("is calm by day and in other weather", () => {
    for (const more of [{ phase: "day" as const }, { weather: "squall" as const }]) {
      const ctx = stormCtx(more);
      const storm = new StormSystem(ctx);
      for (let i = 0; i < 2000; i++) storm.step();
      expect(ctx.events).toEqual([]);
      expect(ctx.fire.fuel).toBe(80);
    }
  });

  it("builds a windbreak that blocks gusts, takes brute blows and comes down at dawn", () => {
    const ctx = stormCtx();
    const storm = new StormSystem(ctx);
    expect(storm.buildWindbreak()).toBe(true);
    expect(ctx.hero.wood).toBe(5 - WINDBREAK_COST);
    expect(storm.canBuildWindbreak).toBe(false);

    untilGust(storm, ctx);
    expect(ctx.fire.fuel).toBe(80);
    expect(ctx.pops.some(p => p.text === "GUST BLOCKED")).toBe(true);

    expect(storm.shieldFire(20)).toBe(true);
    expect(storm.windbreak?.hp).toBe(WINDBREAK_HP - 20);
    expect(storm.shieldFire(WINDBREAK_HP)).toBe(true);
    expect(storm.windbreak).toBeNull();
    expect(storm.shieldFire(10)).toBe(false);

    storm.buildWindbreak();
    expect(storm.windbreak).toBeNull(); // only 2 wood left
    ctx.hero.wood = 3;
    storm.buildWindbreak();
    expect(storm.windbreak).toBeTruthy();
    (ctx as { day: number }).day = 9;
    storm.step();
    expect(storm.windbreak).toBeNull();
  });

  it("can only be built at the fire on a storm day", () => {
    expect(new StormSystem(stormCtx({ weather: "squall" })).canBuildWindbreak).toBe(false);
    expect(new StormSystem(stormCtx({ hero: { x: 200, y: 0, wood: 5 } as StormCtx["hero"] })).canBuildWindbreak).toBe(false);
    expect(new StormSystem(stormCtx({ phase: "day" })).canBuildWindbreak).toBe(true);
  });

  it("puts the windbreak up from the fire's button, saves it, and burns slower behind it", () => {
    const sim = new LittleFireSim(SIZE);
    sim.startGame("melee");
    sim.weather = "storm";
    sim.hero.wood = 6;
    Object.assign(sim.hero, { x: sim.fire.x + 8, y: sim.fire.y + 8 });
    expect(sim.canBuildWindbreak).toBe(true);
    sim.setKey("KeyE", true);
    expect(sim.windbreak).toBeTruthy();
    expect(sim.hero.wood).toBe(6 - WINDBREAK_COST);

    let save: LittleFireSave | null = null;
    sim.suspend();
    sim.persist(s => { save = JSON.parse(JSON.stringify(s)); return true; });
    const resumed = new LittleFireSim({ ...SIZE, save });
    expect(resumed.continueRun()).toBe(true);
    expect(resumed.windbreak).toEqual(sim.windbreak);

    // Same fire, same tick count: the sheltered one keeps more fuel.
    const open = new LittleFireSim(SIZE);
    open.startGame("melee");
    open.weather = "storm";
    for (const s of [sim, open]) { s.fire.fuel = 100; s.fire.lit = true; }
    for (let i = 0; i < 300; i++) { sim.step(); open.step(); }
    expect(sim.fire.fuel).toBeGreaterThan(open.fire.fuel);
  });

  it("lets the autopilot get through a storm night with the windbreak up", () => {
    const sim = new LittleFireSim(SIZE);
    sim.startGame("range");
    sim.weather = "storm";
    sim.setPhase("dusk");
    sim.hero.wood = 8;
    const bot = new Autopilot();
    let built = false;
    for (let i = 0; i < 600 && !built; i++) {
      bot.tick(sim);
      sim.step();
      built = !!sim.windbreak;
    }
    expect(built).toBe(true);
  });
});
