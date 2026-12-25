import { describe, expect, it } from "vitest";
import { DEMO_DATA } from "../pixel/arcade-data";
import { LittleFireSim } from "./sim";
import type { LittleFireSave } from "./save";
import {
  MAX_RELICS, RELIC_BY_ID, relicFromLegacyReward, relicLevel, relicOffer, RELICS, relicStats, takeRelic, type OwnedRelic,
} from "./relics";

const SIZE = { width: 233, height: 320 };

/** A run stood at the chest of a cleared cavern. */
function atChest(day = 2) {
  const sim = new LittleFireSim({ ...SIZE, projects: DEMO_DATA.projects });
  sim.startGame("range");
  Object.assign(sim, { day, nightsSurvived: day - 1 });
  sim.discoverCave();
  Object.assign(sim.hero, sim.caveEntrance);
  expect(sim.enterCave()).toBe(true);
  const cave = sim.cave!;
  cave.index = cave.regions.length - 1;
  cave.cleared = true;
  Object.assign(sim.hero, { x: cave.chest.x, y: cave.chest.y });
  expect(sim.caveChestOpen).toBe(true);
  return sim;
}

describe("cave relics", () => {
  it("fit every line on a chest card", () => {
    for (const r of RELICS) {
      for (const line of r.lines) expect(line.length, r.id).toBeLessThanOrEqual(38);
      expect(`4  ${r.name}`.length + 6, r.id).toBeLessThanOrEqual(38);
    }
  });

  it("stack: their numbers combine, and a relic found again rises to level II", () => {
    const one = takeRelic([], "heavy-edge")!;
    const two = takeRelic(one, "basalt-lining")!;
    expect(relicStats(two)).toMatchObject({ power: 1.2, reach: 0.88, guard: 0.85, speed: 0.93 });
    const risen = takeRelic(two, "heavy-edge")!;
    expect(risen).toEqual([{ id: "heavy-edge", level: 2 }, { id: "basalt-lining", level: 1 }]);
    expect(relicStats(risen).power).toBeCloseTo(1.32);
  });

  it("asks for one to give up once three are carried", () => {
    const full: OwnedRelic[] = [{ id: "deepwell", level: 1 }, { id: "tallow", level: 1 }, { id: "slow-coal", level: 2 }];
    expect(takeRelic(full, "woodsman")).toBeNull();
    expect(takeRelic(full, "woodsman", 1)).toEqual([full[0], { id: "woodsman", level: 1 }, full[2]]);
    // Found again, it rises without asking.
    expect(takeRelic(full, "tallow")![1]).toEqual({ id: "tallow", level: 2 });
  });

  it("offers one for the class and two others, the same from the same seed, the crown only in the guardian's chest", () => {
    for (let seed = 1; seed < 40; seed++) {
      const offer = relicOffer(seed, "magic", [], false);
      expect(offer).toEqual(relicOffer(seed, "magic", [], false));
      expect(new Set(offer).size).toBe(3);
      expect(RELIC_BY_ID[offer[0]].cls).toBe("magic");
      expect(offer).not.toContain("ashen-crown");
      expect(offer.slice(1).every(id => !RELIC_BY_ID[id].cls)).toBe(true);
      expect(relicOffer(seed, "melee", [], true)[2]).toBe("ashen-crown");
    }
    // A relic at level II is done and never offered again.
    const done: OwnedRelic[] = [{ id: "ember-heart", level: 2 }, { id: "storm-glass", level: 2 }];
    for (let seed = 1; seed < 20; seed++) {
      const offer = relicOffer(seed, "magic", done, false);
      expect(offer).toHaveLength(3);
      expect(offer.some(id => relicLevel(done, id) === 2)).toBe(false);
    }
  });

  it("are chosen at the chest with a controller: Up/Down to focus, A to take, never on the press that was held", () => {
    const sim = atChest();
    const offered = sim.chestOffer;
    // An attack held as the cards come up doesn't take the first one.
    sim.setKey("Space", true);
    expect(sim.relics).toHaveLength(0);
    sim.setKey("Space", false);
    sim.setKey("ArrowDown", true);
    sim.setKey("ArrowDown", false);
    expect(sim.caveRewardFocus).toBe(1);
    sim.setKey("Space", true);
    expect(sim.relics).toEqual([{ id: offered[1], level: 1 }]);
  });

  it("are taken without giving up the way down to Helheim beside the chest, or the way home", () => {
    const spent = () => {
      const sim = atChest(11);
      sim.fire.fuel = 80;
      expect(sim.helheimAltarSpot).toBeTruthy();
      expect(sim.chooseCaveReward(0)).toBe(true);
      expect(sim.relics).toHaveLength(1);
      expect(sim.cave).not.toBeNull();
      expect(sim.caveChestOpen).toBe(false);
      expect(sim.chooseCaveReward(1)).toBe(false);
      return sim;
    };
    const home = spent();
    expect(home.canClimbOut).toBe(true);
    home.setKey("KeyE", true);
    expect(home.cave).toBeNull();
    expect(home.realm).toBeNull();

    const down = spent();
    const altar = down.helheimAltarSpot!;
    Object.assign(down.hero, { x: altar.x, y: altar.y });
    expect(down.canClimbOut).toBe(false);
    down.setKey("KeyE", true);
    expect(down.realm?.kind).toBe("helheim");
    expect(down.relics).toHaveLength(1);
  });

  it("are chosen at the chest, and with three carried, one is given up or the new one left", () => {
    const sim = atChest();
    const offered = sim.chestOffer;
    expect(offered).toHaveLength(3);
    expect(sim.chooseCaveReward(0)).toBe(true);
    expect(sim.relics).toEqual([{ id: offered[0], level: 1 }]);
    expect(sim.cave).toBeNull();

    const full = atChest(3);
    full.relics = [{ id: "deepwell", level: 1 }, { id: "tallow", level: 1 }, { id: "slow-coal", level: 1 }];
    const pick = full.chestOffer.findIndex(id => relicLevel(full.relics, id) === 0);
    const id = full.chestOffer[pick];
    full.chooseCaveReward(pick);
    // Still at the chest, asking which to give up: three carried and a fourth to leave it.
    expect(full.pendingRelic).toBe(id);
    expect(full.caveRewardRects()).toHaveLength(MAX_RELICS + 1);
    full.chooseCaveReward(1);
    expect(full.relics.map(r => r.id)).toEqual(["deepwell", id, "slow-coal"]);
    expect(full.cave).toBeNull();

    const keep = atChest(3);
    keep.relics = [{ id: "deepwell", level: 1 }, { id: "tallow", level: 1 }, { id: "slow-coal", level: 1 }];
    const kept = keep.relics.map(r => ({ ...r }));
    keep.chooseCaveReward(keep.chestOffer.findIndex(o => relicLevel(keep.relics, o) === 0));
    keep.setKey("Escape", true);
    expect(keep.relics).toEqual(kept);
    expect(keep.cave).toBeNull();
  });

  it("change the hero, the fire and the class skills", () => {
    const sim = new LittleFireSim({ ...SIZE, projects: DEMO_DATA.projects });
    sim.startGame("melee");
    const hp = sim.hero.maxHp, atk = sim.heroAttackDamage;
    sim.relics = [{ id: "deepwell", level: 2 }, { id: "heavy-edge", level: 1 }];
    sim.syncUpgradeStats();
    expect(sim.hero.maxHp).toBe(hp + 36);
    expect(sim.heroAttackDamage).toBeGreaterThan(atk);
    expect(sim.relicLevel("deepwell")).toBe(2);
    expect(sim.relicLevel("tallow")).toBe(0);
  });

  it("carry an old save's single chest reward over as the first relic", () => {
    expect(relicFromLegacyReward({ name: "Basalt lining" })).toEqual([{ id: "basalt-lining", level: 1 }]);
    expect(relicFromLegacyReward(null)).toEqual([]);
    const sim = new LittleFireSim({ ...SIZE, projects: DEMO_DATA.projects });
    sim.startGame("range");
    sim.suspend();
    let save: LittleFireSave | undefined;
    sim.persist(s => { save = JSON.parse(JSON.stringify(s)); return true; });
    const legacy = { ...save!, caveReward: { name: "Deepwell boon" } };
    delete legacy.relics;
    const resumed = new LittleFireSim({ ...SIZE, save: legacy });
    resumed.continueRun();
    expect(resumed.relics).toEqual([{ id: "deepwell", level: 1 }]);
  });
});
