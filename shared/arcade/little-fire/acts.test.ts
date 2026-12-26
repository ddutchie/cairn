import { describe, expect, it } from "vitest";
import { actCard, actForDay, ACTS, dawnLine, bossTitle, FINAL_NIGHT, GIANT_HP_MULT, isBossNight } from "./acts";
import { Autopilot } from "./autopilot";
import { CharacterRigs, GIANT_RIG_SCALE } from "./character-rigs";
import { CINDER_TRIAL_NIGHT, hasTitan, SURVIVE_NIGHTS } from "./night-waves";
import { CYCLE_FRAMES, LittleFireSim } from "./sim";
import { weatherForDay } from "./weather";

const SIZE = { width: 233, height: 320 };

/** A run stood at dusk of `day`, ready to step into the night and on to the next dawn. */
function runAt(day: number, nightsSurvived = day - 1) {
  const sim = new LittleFireSim(SIZE);
  sim.startGame("melee");
  Object.assign(sim, { day, nightsSurvived });
  sim.hero.hp = sim.hero.maxHp = 5000;
  return sim;
}

/** Steps through the rest of the day until dawn of the next one. */
function toNextDawn(sim: LittleFireSim) {
  const start = sim.day;
  for (let i = 0; i < CYCLE_FRAMES * 2 && sim.day === start; i++) {
    sim.fire.fuel = sim.fire.maxFuel;
    sim.step();
  }
  expect(sim.day).toBe(start + 1);
}

describe("Acts", () => {
  it("splits twelve nights into four acts of three days", () => {
    expect(FINAL_NIGHT).toBe(12);
    expect([1, 3, 4, 6, 7, 9, 10, 12].map(d => actForDay(d)?.number)).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
    expect(actForDay(13)).toBeNull();
    expect(ACTS.map(a => a.firstDay)).toEqual([1, 4, 7, 10]);
  });

  it("sets each day's weather from its act, and keeps snow for the Long Winter", () => {
    const days = Array.from({ length: 12 }, (_, i) => weatherForDay(i + 1));
    expect(days).toEqual([
      "clear", "breeze", "mist",
      "ash", "squall", "storm",
      "mist", "storm", "storm",
      "snow", "snow", "blizzard",
    ]);
    expect(days.slice(0, 9)).not.toContain("snow");
    // After the acts, Valhalla's weather cycles.
    expect([13, 14, 15, 16, 17, 18].map(weatherForDay)).toEqual(["clear", "mist", "snow", "storm", "blizzard", "clear"]);
  });

  it("puts a boss on the third night of each act, then every third night", () => {
    const nights = Array.from({ length: 18 }, (_, i) => i + 1).filter(hasTitan);
    expect(nights).toEqual([3, 6, 9, 12, 15, 18]);
    expect(isBossNight(5)).toBe(false);
    expect(bossTitle(6)).toBe("AN EVEN LARGER CONTENDER");
    expect(bossTitle(12)).toBe("THE CINDER TRIAL");
  });

  it("moves the Hearth Ward to the end of Act II and mastery to the end of Act IV", () => {
    expect(SURVIVE_NIGHTS).toBe(6);
    expect(CINDER_TRIAL_NIGHT).toBe(12);
    const sim = runAt(6, 5);
    expect(sim.hearthWard).toBe(0);
    toNextDawn(sim);
    expect(sim.hearthWard).toBe(0.2);
    expect(sim.masteredClasses.has("melee")).toBe(false);

    const last = runAt(12, 11);
    toNextDawn(last);
    expect(last.masteredClasses.has("melee")).toBe(true);
  });

  it("sends the giant Titan on night 6", () => {
    const ordinary = runAt(5).spawnBoss();
    const giant = runAt(6).spawnBoss();
    const nextAct = runAt(7).spawnBoss();
    expect(giant.maxHp).toBeGreaterThanOrEqual(Math.round(ordinary.maxHp * GIANT_HP_MULT));
    expect(nextAct.maxHp).toBeLessThan(giant.maxHp);
    // Drawn a size up, from its own rig.
    expect(giant.giant).toBe(true);
    expect(ordinary.giant).toBeUndefined();
    const rigs = new CharacterRigs();
    const size = (giant: boolean) => Math.max(...rigs.foeRig("titan", false, giant).kit.parts.map(p => p.mesh.rad));
    expect(size(true) / size(false)).toBeCloseTo(GIANT_RIG_SCALE, 1);
  });

  it("opens Acts II to IV with a card that holds the world until it is dismissed", () => {
    expect(actCard(ACTS[0], { villageDir: "NW" })?.costs).toContain("BRAM TRADES IN THE VILLAGE TO THE NORTHWEST");
    expect(actCard(ACTS[1])?.lines[0]).toContain("BURNED THE VILLAGE");

    const sim = runAt(3);
    sim.calm = true;
    toNextDawn(sim);
    expect(sim.storyCard).toMatchObject({ kind: "act", title: "ACT II · THE BURNED VILLAGE" });
    const tick = sim.cycleTick;
    for (let i = 0; i < 10; i++) sim.step();
    expect(sim.cycleTick).toBe(tick);
    // A stray key straight away does not skip it.
    sim.setKey("Enter", true);
    expect(sim.storyCard).toBeTruthy();
    for (let i = 0; i < 30; i++) sim.step();
    sim.setKey("Enter", false);
    sim.setKey("Enter", true);
    expect(sim.storyCard).toBeNull();
    sim.step();
    expect(sim.cycleTick).toBe(tick + 1);

    // No card between acts.
    toNextDawn(sim);
    expect(sim.storyCard).toBeNull();
  });

  it("lets the autopilot play from Act I into Act II", () => {
    const sim = new LittleFireSim(SIZE);
    sim.startGame("range");
    sim.hero.hp = sim.hero.maxHp = 5000;
    const bot = new Autopilot();
    for (let i = 0; i < CYCLE_FRAMES * 3 + 400 && sim.day < 4; i++) {
      sim.fire.fuel = Math.max(sim.fire.fuel, 30);
      bot.tick(sim);
      sim.step();
    }
    expect(sim.day).toBe(4);
    for (let i = 0; i < 60; i++) { bot.tick(sim); sim.step(); }
    expect(sim.storyCard).toBeNull();
  });
});

describe("Act I's card", () => {
  it("opens a new run from the title screen, but not a resumed one", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.requestNewRun("melee");
    expect(sim.storyCard?.title).toBe("ACT I · THE CLEARING");
    expect(sim.storyCard?.costs.some(c => /VILLAGE TO THE (NORTH|SOUTH|EAST|WEST)/.test(c))).toBe(true);
    const bare = new LittleFireSim({ width: 233, height: 320 });
    bare.startGame("melee");
    expect(bare.storyCard).toBeNull();
  });

  it("tells the story a line at a time at dawn, changing once the guardian falls", () => {
    expect(dawnLine(1)).toBeNull();
    expect(dawnLine(3)).toContain("KEEPER");
    expect(dawnLine(8)).not.toBe(dawnLine(8, true));
    expect(dawnLine(9, true)).toContain("YOURS");
    expect(actCard(ACTS[3], { guardianSlain: true })?.lines[0]).toContain("FIRST EMBER");
    expect(actCard(ACTS[3])?.lines[0]).not.toContain("FIRST EMBER");
  });
});

describe("epilogue", () => {
  it("tells the run's ending with what it did", async () => {
    const { epilogueCard } = await import("./acts");
    const card = epilogueCard({ trees: 1, foes: 40, trades: 0, guardianSlain: true });
    expect(card.title).toBe("THE TWELFTH DAWN");
    expect(card.lines[0]).toMatch(/FIRST EMBER/);
    expect(card.costs).toEqual(["1 TREE FELLED FOR THE FIRE", "40 RAIDERS TURNED BACK", "NOT ONE TRADE: THE FIRE WAS YOURS ALONE"]);
  });
});
