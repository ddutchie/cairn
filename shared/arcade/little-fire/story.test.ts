import { describe, expect, it } from "vitest";
import { WeatherFx } from "../pixel/weather";
import { dawnLine, FINAL_NIGHT, storySoFar, valhallaLine } from "./acts";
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

describe("rain under a moving camera", () => {
  it("stays spread over the whole screen however the camera pans", () => {
    for (const [px, py, wind] of [[0, 0.5, 0], [0, -1.5, 0.3], [1.2, 0, -0.5], [-0.8, 1, 0.6]]) {
      const fx = new WeatherFx(140, 7, 233 * 320);
      const gx = [0, 0, 0, 0], gy = [0, 0, 0, 0];
      for (let t = 0; t < 1500; t++) {
        fx.step("rain", 1, wind, 233, 320);
        fx.pan(px, py);
        if (t < 300) continue;
        for (const d of (fx as unknown as { pool: { x: number; y: number }[] }).pool) {
          if (d.x < 0 || d.x >= 233 || d.y < 0 || d.y >= 320) continue;
          gx[Math.floor((d.x / 233) * 4)]++;
          gy[Math.floor((d.y / 320) * 4)]++;
        }
      }
      for (const g of [gx, gy]) {
        const mean = g.reduce((a, b) => a + b) / 4;
        for (const v of g) expect(Math.abs(v / mean - 1), `pan ${px},${py} wind ${wind}: ${g.join(" ")}`).toBeLessThan(0.2);
      }
    }
  });
});

describe("scrolling the runestone's story", () => {
  const open = () => {
    const sim = new LittleFireSim(SIZE);
    sim.startGame("melee");
    Object.assign(sim, { day: FINAL_NIGHT + 2 });
    sim.runestoneHit = { x: 60, y: 120, r: 12 };
    sim.down(60, 120);
    sim.up();
    expect(sim.storyCard?.kind).toBe("lore");
    // What the HUD sets each frame: a long story in a short window.
    sim.storyScroll.setSize(400, 90);
    sim.storyScrollHit = { x: 20, y: 100, w: 190, h: 90 };
    for (let i = 0; i < 40; i++) sim.step();
    return sim;
  };

  it("drifts down by itself, and a drag on it scrolls without closing the card", () => {
    const sim = open();
    const before = sim.storyScroll.offset;
    for (let i = 0; i < 200; i++) sim.step();
    expect(sim.storyScroll.offset).toBeGreaterThan(before);
    sim.down(100, 180);
    sim.move(100, 120);
    sim.up();
    expect(sim.storyCard).not.toBeNull();
    expect(sim.storyScroll.offset).toBeGreaterThan(50);
  });

  it("still closes on a tap, on the story or beside it", () => {
    const sim = open();
    sim.down(100, 150);
    sim.up();
    expect(sim.storyCard).toBeNull();
    const other = open();
    other.down(5, 5);
    expect(other.storyCard).toBeNull();
  });

  it("stays still under Reduce Motion until dragged", () => {
    const sim = open();
    Object.assign(sim, { calm: true });
    const before = sim.storyScroll.offset;
    for (let i = 0; i < 300; i++) sim.step();
    expect(sim.storyScroll.offset).toBe(before);
  });
});

describe("the runestone lights up for an unread line", () => {
  it("glows until read, and again when a new day adds a line", () => {
    const sim = new LittleFireSim(SIZE);
    sim.startGame("melee");
    expect(sim.runestoneUnread).toBe(true);
    sim.runestoneHit = { x: 60, y: 120, r: 12 };
    sim.down(60, 120);
    sim.up();
    expect(sim.runestoneUnread).toBe(false);
    sim.storyCard = null;
    Object.assign(sim, { day: 2 });
    expect(sim.runestoneUnread).toBe(true);
  });
});

describe("the runestone's story as it happened", () => {
  it("tells the dawns before the guardian fell as they were", () => {
    // Slain on night 9: dawns 8 and 9 came before it.
    const late = storySoFar(12, { guardianSlainDay: 9 });
    expect(late).toContain(dawnLine(8, false));
    expect(late).toContain(dawnLine(9, false));
    // Slain in the cavern on day 7: both dawns after tell of the ember.
    const early = storySoFar(12, { guardianSlainDay: 7 });
    expect(early).toContain(dawnLine(8, true));
    expect(early).toContain(dawnLine(9, true));
  });

  it("keeps the Valhalla lines a Valhalla-mode run was told at each oath", () => {
    const lines = storySoFar(3, { valhallaRun: true, oathDay: 2, cottage: "ROADMAP" });
    expect(lines).toContain(valhallaLine(2, "ROADMAP"));
    expect(lines).not.toContain(valhallaLine(3, "ROADMAP"));
  });

  it("closes while the debug freeze is on, the world still held", () => {
    const sim = new LittleFireSim(SIZE);
    sim.startGame("melee");
    sim.frozen = true;
    expect(sim.readRunestone(true)).toBe(true);
    const day = sim.cycleTick;
    for (let i = 0; i < 200; i++) sim.step();
    expect(sim.storyCardReady).toBe(true);
    expect(sim.cycleTick).toBe(day);
  });

  it("starts a new run with no old story on the ticker", () => {
    const sim = new LittleFireSim(SIZE);
    sim.startGame("melee");
    sim.tellStory("AN OLD LINE");
    sim.startGame("melee");
    expect(sim.storyTimer).toBe(0);
  });
});
