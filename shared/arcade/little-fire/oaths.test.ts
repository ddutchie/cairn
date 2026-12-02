import { describe, expect, it } from "vitest";
import { DEMO_DATA } from "../pixel/arcade-data";
import { FINAL_NIGHT } from "./acts";
import { oathMultiplier, oathOffer, OATHS } from "./oaths";
import type { LittleFireSave, ValhallaRecord } from "./save";
import { LittleFireSim } from "./sim";

const SIZE = { width: 233, height: 320 };

type Internals = { openValhallaDawn(): void; endRun(reason: string, focus: "hero" | "fire"): void; addScore(n: number): void };
const inner = (sim: LittleFireSim) => sim as unknown as Internals;

/** A run at dawn on `day`, with the story card's hold already past. */
function dawnOn(day: number, save?: unknown) {
  const sim = new LittleFireSim({ ...SIZE, projects: DEMO_DATA.projects, save });
  sim.startGame("range");
  Object.assign(sim, { day, nightsSurvived: day - 1 });
  inner(sim).openValhallaDawn();
  sim.storyCardAt = -999;
  return sim;
}

function stored(sim: LittleFireSim): LittleFireSave | ValhallaRecord | null {
  let out: LittleFireSave | ValhallaRecord | null = null;
  sim.persist(s => { out = s && JSON.parse(JSON.stringify(s)); return true; });
  return out;
}

describe("Valhalla", () => {
  it("offers three different, unsworn oaths each dawn, the same for the same seed", () => {
    const a = oathOffer(7, 14, []), b = oathOffer(7, 14, []);
    expect(a).toEqual(b);
    expect(new Set(a).size).toBe(3);
    expect(oathOffer(7, 14, ["glass-hero", "lone-road", "swift-foes", "no-torches"])).toHaveLength(2);
    expect(oathOffer(7, 14, OATHS.map(o => o.id))).toEqual([]);
    expect(oathMultiplier(["swift-foes", "glass-hero"])).toBe(2.3);
  });

  it("opens with a card after the Cinder Trial, then the oaths", () => {
    expect(dawnOn(FINAL_NIGHT).oathChoices).toBeNull();
    const sim = dawnOn(FINAL_NIGHT + 1);
    expect(sim.storyCard?.title).toBe("VALHALLA");
    expect(sim.valhallaReached).toBe(true);
    expect(sim.oathChoices).toBeNull();
    sim.dismissStoryCard();
    expect(sim.oathChoices).toHaveLength(3);
  });

  it("raises the score multiplier with each oath sworn, and refusing keeps it", () => {
    const sim = dawnOn(FINAL_NIGHT + 2);
    const first = sim.oathChoices![0];
    sim.swearOath(0);
    expect(sim.oaths).toEqual([first]);
    expect(sim.scoreMult).toBeGreaterThan(1);
    const before = sim.score;
    inner(sim).addScore(100);
    expect(sim.score - before).toBe(Math.round(100 * sim.scoreMult));
    inner(sim).openValhallaDawn();
    sim.swearOath(-1);
    expect(sim.oaths).toEqual([first]);
  });

  it("holds the world still while the oaths are offered", () => {
    const sim = dawnOn(FINAL_NIGHT + 2);
    const tick = sim.cycleTick;
    for (let i = 0; i < 30; i++) sim.step();
    expect(sim.cycleTick).toBe(tick);
  });

  it("makes each oath bite", () => {
    const swear = (id: string) => {
      const sim = dawnOn(FINAL_NIGHT + 2);
      sim.oathChoices = [id as never];
      sim.swearOath(0);
      return sim;
    };
    const glass = swear("glass-hero");
    expect(glass.hero.maxHp).toBe(1);
    expect(glass.heroAttackDamage).toBe(2 * dawnOn(FINAL_NIGHT + 2).heroAttackDamage);

    const swift = swear("swift-foes");
    const plain = dawnOn(FINAL_NIGHT + 2);
    expect(swift.spawnWaveEnemy("imp").speed).toBeCloseTo(plain.spawnWaveEnemy("imp").speed * 1.2);

    const dark = swear("no-torches");
    Object.assign(dark.hero, { x: 200, y: 200, wood: 10 });
    expect(dark.canPlaceTorch).toBe(false);
  });

  it("keeps the oaths through a save, and remembers Valhalla after the run ends", () => {
    const sim = dawnOn(FINAL_NIGHT + 2);
    sim.swearOath(1);
    const sworn = [...sim.oaths];
    sim.suspend();
    const save = stored(sim) as LittleFireSave;
    expect(save.oaths).toEqual(sworn);
    expect(save.valhalla).toBe(true);
    const resumed = new LittleFireSim({ ...SIZE, save });
    resumed.continueRun();
    expect(resumed.oaths).toEqual(sworn);

    inner(sim).endRun("TEST", "hero");
    const record = stored(sim);
    expect(record).toEqual({ v: 1, kind: "record", valhalla: true });
    const next = new LittleFireSim({ ...SIZE, projects: DEMO_DATA.projects, save: record });
    expect(next.savedRun).toBeNull();
    expect(next.saveNotice).toBeNull();
    expect(next.valhallaToggleRect()).not.toBeNull();
    expect(new LittleFireSim({ ...SIZE, projects: DEMO_DATA.projects }).valhallaToggleRect()).toBeNull();
  });

  it("starts a run in Valhalla mode with oaths after the Act I card", () => {
    const sim = new LittleFireSim({ ...SIZE, projects: DEMO_DATA.projects, save: { v: 1, kind: "record", valhalla: true } });
    sim.setKey("KeyV", true);
    expect(sim.valhallaMode).toBe(true);
    sim.requestNewRun("magic");
    expect(sim.valhallaRun).toBe(true);
    expect(sim.storyCard?.title).toContain("ACT I");
    sim.storyCardAt = -999;
    sim.dismissStoryCard();
    expect(sim.oathChoices).toHaveLength(3);
  });

  it("wears the afterlife look in Valhalla, and on the title while the toggle is on", () => {
    const title = new LittleFireSim({ ...SIZE, projects: DEMO_DATA.projects, save: { v: 1, kind: "record", valhalla: true } });
    expect(title.afterlife).toBe(false);
    title.setKey("KeyV", true);
    expect(title.afterlife).toBe(true);
    expect(dawnOn(FINAL_NIGHT).afterlife).toBe(false);
    expect(dawnOn(FINAL_NIGHT + 1).afterlife).toBe(true);
  });
});
