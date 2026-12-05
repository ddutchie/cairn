import { describe, expect, it } from "vitest";
import { WeatherFx } from "../pixel/weather";
import { dawnLine, FINAL_NIGHT, storySoFar } from "./acts";
import { LittleFireSim } from "./sim";

const SIZE = { width: 233, height: 320 };

describe("the story channel and the runestone", () => {
  it("keeps the story's line when an event banner follows it", () => {
    const sim = new LittleFireSim(SIZE);
    sim.startGame("melee");
    sim.tellStory("A LINE OF STORY");
    (sim as unknown as { banner(t: string): void }).banner("HIDDEN ALCOVE");
    expect(sim.storyText).toBe("A LINE OF STORY");
    expect(sim.storyTimer).toBeGreaterThan(0);
    expect(sim.bannerText).toBe("HIDDEN ALCOVE");
  });

  it("tells the story so far from the day alone", () => {
    expect(storySoFar(1).length).toBe(1);
    const five = storySoFar(5);
    expect(five).toContain(dawnLine(5));
    expect(five).not.toContain(dawnLine(6));
    expect(storySoFar(FINAL_NIGHT + 2).length).toBe(storySoFar(FINAL_NIGHT).length + 2);
  });

  it("opens the story from the runestone and holds the world still", () => {
    const sim = new LittleFireSim(SIZE);
    sim.startGame("melee");
    const stone = sim.rocks.find(r => r.kind === "runestone");
    expect(stone).toBeTruthy();
    Object.assign(sim.hero, { x: stone!.x + 10, y: stone!.y });
    Object.assign(sim, { day: 5 });
    expect(sim.readRunestone()).toBe(true);
    expect(sim.storyCard?.kind).toBe("lore");
    expect(sim.storyCard?.lines).toContain(dawnLine(5));
    const t = sim.cycleTick;
    sim.step();
    expect(sim.cycleTick).toBe(t);
    Object.assign(sim.hero, { x: stone!.x + 200 });
    sim.storyCard = null;
    expect(sim.readRunestone()).toBe(false);
  });
});

describe("tapping the runestone", () => {
  it("reads the story from anywhere when the tap lands on the stone", () => {
    const sim = new LittleFireSim(SIZE);
    sim.startGame("melee");
    Object.assign(sim.hero, { x: 0, y: 0 });
    sim.runestoneHit = { x: 60, y: 120, r: 12 };
    sim.down(200, 200);
    sim.up();
    expect(sim.storyCard).toBeNull();
    sim.down(64, 116);
    expect(sim.storyCard?.kind).toBe("lore");
  });
});

describe("rain on a tall screen", () => {
  it("fills the screen to the bottom and grows the pool with it", () => {
    const fx = new WeatherFx(140, 7, 233 * 320);
    const w = 233, h = 720;
    for (let i = 0; i < 600; i++) fx.step("rain", 0.9, -0.9, w, h);
    expect(fx.count).toBeGreaterThan(140);
    const ys = (fx as unknown as { pool: { y: number }[] }).pool.map(d => d.y);
    expect(ys.filter(y => y > h * 0.75).length).toBeGreaterThan(ys.length * 0.12);
  });
});
