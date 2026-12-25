import { describe, expect, it } from "vitest";
import { DEMO_DATA } from "../pixel/arcade-data";
import { FINAL_NIGHT } from "./acts";
import { Autopilot } from "./autopilot";
import { oathMultiplier, oathOffer, OATHS, oathTier, OATH_BY_ID } from "./oaths";
import { valhallaLine } from "./acts";
import { SAVE_VERSION, type LittleFireSave, type ValhallaRecord } from "./save";
import { LittleFireSim } from "./sim";

const SIZE = { width: 233, height: 320 };

type Internals = { checkpointRun(): void; openValhallaDawn(): void; endRun(reason: string, focus: "hero" | "fire"): void; addScore(n: number): void };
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
    const sworn = ["glass-hero", "lone-road", "swift-foes", "no-torches", "hungry-fire", "dark-nights", "cold-hearth"] as const;
    // Lantern Bearer covers No Torches' ground: with No Torches sworn, only two remain.
    expect(oathOffer(7, 14, [...sworn]).sort()).toEqual(["bound-ember", "no-bridges", "open-ground"]);
    expect(oathOffer(7, 14, OATHS.map(o => o.id))).toEqual([]);
    expect(oathMultiplier(["swift-foes", "glass-hero"])).toBe(2.3);
  });

  it("opens with a card after the Cinder Trial, then the oaths", () => {
    expect(dawnOn(FINAL_NIGHT).oathChoices).toBeNull();
    const sim = dawnOn(FINAL_NIGHT + 1);
    // The run's ending first, then the VALHALLA card, then the oaths.
    sim.skipCutaway();
    expect(sim.storyCard?.title).toBe("THE TWELFTH DAWN");
    expect(sim.storyCard?.costs[0]).toMatch(/FELLED FOR THE FIRE$/);
    expect(sim.valhallaReached).toBe(true);
    sim.storyCardAt = -999;
    sim.dismissStoryCard();
    expect(sim.storyCard?.title).toBe("VALHALLA");
    expect(sim.oathChoices).toBeNull();
    sim.storyCardAt = -999;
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

  it("ignores taps over the hidden Valhalla toggle while a save notice occupies its row", () => {
    const title = new LittleFireSim({ ...SIZE, save: { v: SAVE_VERSION, kind: "record", valhalla: true } });
    const withNotice = new LittleFireSim({ ...SIZE, save: { v: SAVE_VERSION + 1, kind: "dawn", valhalla: true } });
    const toggle = title.valhallaToggleRect()!;
    const x = toggle.x + toggle.w / 2, y = toggle.y + toggle.h / 2;

    title.down(x, y);
    expect(title.valhallaMode).toBe(true);
    expect(withNotice.saveNotice).toBeTruthy();
    withNotice.down(x, y);
    expect(withNotice.valhallaMode).toBe(false);
  });

  it("offers a dawn's oaths again when the run was left before answering", () => {
    // Dawn saves the run, then opens the offer; leaving with it open writes nothing newer.
    const leftAtDawn = (day: number) => {
      const sim = new LittleFireSim({ ...SIZE, projects: DEMO_DATA.projects });
      sim.startGame("range");
      Object.assign(sim, { day, nightsSurvived: day - 1 });
      inner(sim).checkpointRun();
      inner(sim).openValhallaDawn();
      sim.suspend();
      const back = new LittleFireSim({ ...SIZE, save: stored(sim) });
      back.continueRun();
      return back;
    };
    const left = leftAtDawn(FINAL_NIGHT + 2);
    expect(left.oathChoices).toHaveLength(3);
    // Once answered, a save keeps the answer: no second offer that day.
    left.swearOath(-1);
    left.suspend();
    const answered = new LittleFireSim({ ...SIZE, save: stored(left) });
    answered.continueRun();
    expect(answered.oathChoices).toBeNull();
    // The first Valhalla dawn left before its card was closed: the card, then the oaths.
    const card = leftAtDawn(FINAL_NIGHT + 1);
    expect(card.storyCard?.title).toBe("THE TWELFTH DAWN");
    card.storyCardAt = -999;
    card.dismissStoryCard();
    expect(card.storyCard?.title).toBe("VALHALLA");
    card.storyCardAt = -999;
    card.dismissStoryCard();
    expect(card.oathChoices).toHaveLength(3);
  });

  it("lets the autopilot refuse the oaths and play on", () => {
    const sim = dawnOn(FINAL_NIGHT + 2);
    const tick = sim.cycleTick;
    const bot = new Autopilot();
    for (let i = 0; i < 10; i++) { bot.tick(sim); sim.step(); }
    expect(sim.oathChoices).toBeNull();
    expect(sim.oaths).toEqual([]);
    expect(sim.cycleTick).toBeGreaterThan(tick);
  });

  it("keeps a Glass Hero's camp levels and fuel through a save", () => {
    const sim = dawnOn(FINAL_NIGHT + 2);
    sim.oathChoices = ["glass-hero"];
    sim.swearOath(0);
    const keeper = sim.npcs.find(n => n.id === "keeper")!;
    keeper.level = 3;
    sim.syncUpgradeStats();
    sim.fire.fuel = sim.fire.maxFuel;
    const fuel = sim.fire.fuel;
    sim.suspend();
    const resumed = new LittleFireSim({ ...SIZE, save: stored(sim) });
    resumed.continueRun();
    expect(resumed.upgrades.hearth).toBe(3);
    expect(resumed.fire.fuel).toBe(fuel);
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

describe("the oath screen and the newer oaths", () => {
  it("raises a card on the first tap and swears it on the second", () => {
    const sim = dawnOn(FINAL_NIGHT + 2);
    const offered = sim.oathChoices!;
    const card = sim.oathLayout().cards[1];
    const tap = () => { sim.down(card.x + 4, card.y + 4); sim.up(); };
    tap();
    expect(sim.oathFocus).toBe(1);
    expect(sim.oaths).toEqual([]);
    tap();
    expect(sim.oaths).toEqual([offered[1]]);
    expect(sim.oathChoices).toBeNull();
  });

  it("weighs each oath for its card", () => {
    expect(oathTier(OATH_BY_ID["glass-hero"])).toBe("dire");
    expect(oathTier(OATH_BY_ID["cold-hearth"])).toBe("heavy");
    expect(oathTier(OATH_BY_ID["open-ground"])).toBe("light");
    expect(OATHS.every(o => o.quote.length > 0)).toBe(true);
  });

  it("Cold Hearth takes no wood at night; Open Ground allows no windbreak; Lantern Bearer no torches", () => {
    const sim = dawnOn(FINAL_NIGHT + 2);
    sim.oathChoices = null;
    sim.oaths = ["cold-hearth", "open-ground", "lantern-bearer"];
    Object.assign(sim.hero, { x: sim.fire.x + 16, y: sim.fire.y, wood: 20 });
    sim.phase = "day";
    expect(sim.canFeedFire).toBe(true);
    sim.phase = "night";
    expect(sim.canFeedFire).toBe(false);
    expect(sim.feedFire()).toBe(false);
    expect(sim.hero.wood).toBe(20);
    sim.weather = "storm";
    expect(sim.canBuildWindbreak).toBe(false);
    expect(sim.canPlaceTorch).toBe(false);
  });

  it("No Bridges bars the decks at night only", () => {
    const sim = dawnOn(FINAL_NIGHT + 2);
    sim.oathChoices = null;
    const b = sim.bridges[0];
    const deck = { x: b.x, y: b.y };
    sim.phase = "day";
    sim.oaths = ["no-bridges"];
    expect(sim.canWalkTo(deck.x, deck.y)).toBe(true);
    sim.phase = "night";
    expect(sim.canWalkTo(deck.x, deck.y)).toBe(false);
  });

  it("tells Valhalla's story after each dawn's oath", () => {
    expect(valhallaLine(14, "ROADMAP")).toBe("BRAM REBUILDS ROADMAP, ONE BEAM AT A TIME");
    const sim = dawnOn(FINAL_NIGHT + 2);
    sim.swearOath(-1);
    expect(sim.storyText).toContain(valhallaLine(FINAL_NIGHT + 2, sim.village?.cottages[0]?.name));
  });
});
