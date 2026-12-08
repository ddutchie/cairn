import { caveBossFor } from "./cave-boss";
import { describe, expect, it } from "vitest";
import { DEMO_DATA } from "../pixel/arcade-data";
import { WeatherFx } from "../pixel/weather";
import { dawnLine, FINAL_NIGHT, storySoFar, valhallaLine } from "./acts";
import { CYCLE_FRAMES, LittleFireSim } from "./sim";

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

describe("cutaways", () => {
  const play = () => {
    const sim = new LittleFireSim(SIZE);
    sim.startGame("melee");
    sim.storyCard = null;
    return sim;
  };
  const rim = (sim: LittleFireSim) => (sim as unknown as { rimSystem: { spawnEdgeEvent(k?: string): { x: number; y: number } | null } }).rimSystem;

  it("shows the run's first meteor coming down, holding the world, and lands it", () => {
    const sim = play();
    const ev = rim(sim).spawnEdgeEvent("meteor")!;
    expect(sim.cutaway?.kind).toBe("meteor");
    const tick = sim.cycleTick;
    let fell = 0;
    while (sim.cutaway) {
      const at = sim.meteorFall();
      if (at) { fell++; expect(at.z).toBeGreaterThan(sim.cutaway.z); }
      sim.step();
    }
    expect(fell).toBeGreaterThan(40);
    expect(sim.cycleTick).toBe(tick);
    expect(sim.scorches.some((d) => Math.hypot(d.x - ev.x, d.y - ev.y) < 1)).toBe(true);
    // Later meteors get only their banner.
    rim(sim).spawnEdgeEvent("meteor");
    expect(sim.cutaway).toBeNull();
  });

  it("keeps the first meteor shown after continuing a saved run", () => {
    const sim = new LittleFireSim({ ...SIZE, projects: DEMO_DATA.projects });
    sim.startGame("melee");
    sim.spawnEdgeEvent("meteor");
    sim.skipCutaway();
    // Save after a different rim event so the save cannot infer the reveal from the active event.
    sim.spawnEdgeEvent("waystone");
    sim.suspend();
    let save: unknown;
    sim.persist(value => { save = value; return true; });
    const resumed = new LittleFireSim({ ...SIZE, save });
    expect(resumed.continueRun()).toBe(true);
    resumed.spawnEdgeEvent("meteor");
    expect(resumed.meteorShown).toBe(true);
    expect(resumed.cutaway).toBeNull();
  });

  it("goes out and comes back to the hero", () => {
    const sim = play();
    expect(sim.startCutaway("boss", 300, 0, 0)).toBe(true);
    const blends: number[] = [];
    while (sim.cutaway) { blends.push(sim.cutawayBlend); sim.step(); }
    expect(blends[0]).toBe(0);
    expect(Math.max(...blends)).toBe(1);
    expect(blends[blends.length - 1]).toBeLessThan(0.05);
  });

  it("skips on a tap or Enter, and still lands a skipped meteor", () => {
    const sim = play();
    const ev = rim(sim).spawnEdgeEvent("meteor")!;
    sim.down(10, 10);
    expect(sim.cutaway).toBeNull();
    expect(sim.scorches.some((d) => Math.hypot(d.x - ev.x, d.y - ev.y) < 1)).toBe(true);
    sim.startCutaway("boss", 100, 0, 0);
    sim.setKey("Enter", true);
    expect(sim.cutaway).toBeNull();
  });

  it("goes to see a titan arrive", () => {
    const sim = play();
    const boss = sim.spawnBoss();
    expect(sim.cutaway?.kind).toBe("boss");
    expect(sim.cutaway?.x).toBe(boss.x);
  });

  const dawn = (sim: LittleFireSim, day: number) => {
    Object.assign(sim, { day: day - 1, phase: "night", cycleTick: CYCLE_FRAMES - 1 });
    sim.step();
  };

  it("holds the camera over the pyre while the Act II card is open", () => {
    const sim = play();
    dawn(sim, 4);
    expect(sim.cutaway?.kind).toBe("village");
    expect(sim.villageStage).toBe("burning");
    expect(sim.storyCard).toBeNull();
    const tick = sim.cycleTick;
    for (let i = 0; i < 170; i++) sim.step();
    expect(sim.storyCard?.title).toBe("ACT II · THE BURNED VILLAGE");
    expect(sim.cutawayBlend).toBe(1);
    expect(sim.cycleTick).toBe(tick);
    sim.setKey("Enter", true);
    expect(sim.storyCard).toBeNull();
    for (let i = 0; i < 40 && sim.cutaway; i++) sim.step();
    expect(sim.cutaway).toBeNull();
    expect(sim.cycleTick).toBe(tick);
  });

  it("opens the village card when skipped or when Reduce Motion is on", () => {
    const skipped = play();
    dawn(skipped, 4);
    skipped.down(10, 10);
    expect(skipped.cutaway).toBeNull();
    expect(skipped.storyCard?.title).toBe("ACT II · THE BURNED VILLAGE");
    const calm = play();
    calm.calm = true;
    dawn(calm, 4);
    expect(calm.cutaway).toBeNull();
    expect(calm.storyCard?.title).toBe("ACT II · THE BURNED VILLAGE");
  });

  it("crowns the cavern mouth for the day's boss, and for the guardian in Act III", () => {
    const sim = play();
    expect(sim.caveBossAhead.guardian).toBe(false);
    dawn(sim, 7);
    sim.skipCutaway();
    // The guardian's family and colour, the ones its fight will use.
    expect(sim.caveBossAhead).toMatchObject({ guardian: true });
    expect(sim.storyCard?.lines.join(" ")).toContain(caveBossFor((sim as unknown as { caveMode: { guardian: { seed: number } } }).caveMode.guardian.seed).name.toUpperCase());
  });

  it("shows Act III's card over the cavern and flies back once it is closed", () => {
    const sim = play();
    dawn(sim, 7);
    expect(sim.cutaway?.kind).toBe("cavern");
    for (let i = 0; i < 120 && !sim.storyCard; i++) sim.step();
    // The card is up while the camera is still out at the cavern mouth.
    expect(sim.storyCard?.title).toBe("ACT III · THE CAVERN");
    expect(sim.cutawayBlend).toBe(1);
    // It holds there for as long as the card is read.
    for (let i = 0; i < 200; i++) sim.step();
    expect(sim.cutawayBlend).toBe(1);
    expect(sim.dismissStoryCard()).toBe(true);
    // Then straight back to the hero, not another hold.
    for (let i = 0; i < 40 && sim.cutaway; i++) sim.step();
    expect(sim.cutaway).toBeNull();
    expect(sim.storyCard).toBeNull();
  });

  it("reveals the cavern and closes the story on the Twelfth Dawn before Valhalla", () => {
    const cavern = play();
    dawn(cavern, 7);
    expect(cavern.cutaway?.kind).toBe("cavern");
    cavern.skipCutaway();
    expect(cavern.storyCard?.title).toBe("ACT III · THE CAVERN");

    const finale = play();
    dawn(finale, FINAL_NIGHT + 1);
    expect(finale.cutaway?.kind).toBe("dawn");
    finale.skipCutaway();
    expect(finale.storyCard?.title).toBe("THE TWELFTH DAWN");
    for (let i = 0; i < 35; i++) finale.step();
    expect(finale.dismissStoryCard()).toBe(true);
    expect(finale.storyCard?.title).toBe("VALHALLA");
  });

  it("plays none under Reduce Motion", () => {
    const sim = play();
    Object.assign(sim, { calm: true });
    expect(sim.startCutaway("boss", 100, 0, 0)).toBe(false);
    rim(sim).spawnEdgeEvent("meteor");
    expect(sim.cutaway).toBeNull();
  });
});
