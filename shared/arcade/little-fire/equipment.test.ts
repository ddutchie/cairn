import { describe, expect, it } from "vitest";
import { caveTileKey } from "./cave";
import { gearOffer, isWeapon, type GearRoll } from "./equipment";
import type { LittleFireSave } from "./save";
import { LittleFireSim } from "./sim";

const size = { width: 233, height: 320 };

function startAtCache(day: number) {
  const sim = new LittleFireSim(size);
  sim.startGame("magic");
  sim.day = day;
  sim.nightsSurvived = day - 1;
  Object.assign(sim.hero, sim.caveEntrance);
  expect(sim.enterCave()).toBe(true);
  const cache = sim.caveGearZone!;
  expect(cache).toBeTruthy();
  sim.cave!.index = cache.regionIndex;
  Object.assign(sim.hero, { x: cache.x, y: cache.y, z: cache.z });
  expect(sim.caveGearOpen).toBe(false);
  sim.cave!.cleared = true;
  expect(sim.caveGearOpen).toBe(true);
  expect(sim.caveChestOpen).toBe(false);
  return sim;
}

function saved(sim: LittleFireSim): LittleFireSave {
  let result: LittleFireSave | undefined;
  sim.persist(value => {
    if (value && value.kind !== "record") result = value;
    return true;
  });
  expect(result).toBeDefined();
  return result!;
}

describe("cavern gear", () => {
  it("offers reproducible rolls, with outfit milestones and Legendary Valhalla drops", () => {
    const campaign: GearRoll[] = [], afterlife: GearRoll[] = [];
    for (let seed = 1; seed <= 80; seed++) {
      expect(gearOffer(seed, 1, false, false, false).map(item => item.id)).toEqual(["cave", "delver"]);
      const second = gearOffer(seed, 2, false, false, false);
      expect(isWeapon(second[0].id)).toBe(true);
      expect(second[1].id).toBe("delver");
      expect(gearOffer(seed, 3, false, false, false)[1].id).toBe("trailcoat");
      expect(gearOffer(seed, 6, false, false, false)[1].id).not.toBe("hearthplate");
      expect(gearOffer(seed, 7, false, false, false)[1].id).toBe("hearthplate");
      expect(gearOffer(seed, 10, false, true, false)[1].id).toBe("rimeweave");
      expect(gearOffer(seed, 10, false, true, true)).toEqual(gearOffer(seed, 10, false, true, true));
      campaign.push(...gearOffer(seed, 10, false, true, true));
      afterlife.push(...gearOffer(seed, 13, true, true, true));
    }
    expect(afterlife.some(item => item.rarity === "legendary" && item.affix)).toBe(true);
    expect(afterlife.filter(item => item.rarity === "common").length).toBeLessThan(
      campaign.filter(item => item.rarity === "common").length,
    );
  });

  it("can roll a Legendary weapon or outfit on Day 1 at much lower odds than in Valhalla", () => {
    const legendaryIds = (valhalla: boolean) => Array.from({ length: 2_000 }, (_, seed) =>
      gearOffer(seed, 1, valhalla, false, false))
      .flat()
      .filter(roll => roll.rarity === "legendary")
      .map(roll => roll.id);
    const campaign = legendaryIds(false);
    const afterlife = legendaryIds(true);
    expect(new Set(campaign)).toEqual(new Set(["cave", "delver"]));
    expect(campaign.length).toBeLessThan(afterlife.length / 10);
  });

  it.each(["cave", "delver"] as const)("can equip the %s cache reward on Day 1", id => {
    const sim = startAtCache(1);
    const index = sim.caveGearOffer.findIndex(roll => roll.id === id);
    expect(index).toBeGreaterThanOrEqual(0);
    expect(sim.chooseCaveReward(index)).toBe(true);
    expect(sim.equipItem(id)).toBe(true);
    expect(isWeapon(id) ? sim.weapon : sim.armor).toBe(id);
    expect(sim.day).toBe(1);
    expect(sim.ownedEquipment).not.toContain("trailcoat");
    expect(sim.ownedEquipment).not.toContain("hearthplate");
  });

  it("takes one roll without ending the expedition, saves equipped gear and prevents a second claim on reload", () => {
    const sim = startAtCache(7);
    const offer = sim.caveGearOffer[1];
    expect(offer.id).toBe("hearthplate");
    const card = sim.caveRewardRects()[1];
    sim.down(card.x + card.w / 2, card.y + card.h / 2);
    sim.up();
    expect(sim.gearRolls.hearthplate).toEqual(offer);
    expect(sim.gearClaimDay).toBe(7);
    expect(sim.cave).not.toBeNull();
    expect(sim.relics).toEqual([]);
    expect(sim.chooseCaveReward(0)).toBe(false);
    expect(sim.equipItem("hearthplate")).toBe(true);
    const guard = sim.guardFor("hearthplate");
    expect(guard).toBeGreaterThan(0.28);

    const resumed = new LittleFireSim({ ...size, save: saved(sim) });
    expect(resumed.continueRun()).toBe(true);
    expect(resumed.armor).toBe("hearthplate");
    expect(resumed.gearRolls.hearthplate).toEqual(offer);
    expect(resumed.guardFor("hearthplate")).toBe(guard);
    expect(resumed.enterCave()).toBe(true);
    expect(resumed.caveGearZone).toBeNull();
    expect(resumed.chestOffer).toHaveLength(3);
  });

  it("lets a controller leave a cache without picking either item", () => {
    const sim = startAtCache(2);
    sim.setKey("ArrowDown", true);
    sim.setKey("ArrowDown", false);
    expect(sim.caveRewardFocus).toBe(1);
    sim.setKey("Escape", true);
    expect(sim.caveGearOpen).toBe(false);
    expect(sim.cave).not.toBeNull();
    expect(sim.gearRolls).toEqual({});
  });

  it("grandfathers outfits already unlocked in an older save", () => {
    const sim = new LittleFireSim(size);
    sim.startGame("range");
    const old = { ...saved(sim), day: 2, nightsSurvived: 1, armor: "hearthplate" as const, gearRolls: undefined, legacyArmor: undefined };
    const resumed = new LittleFireSim({ ...size, save: old });
    expect(resumed.continueRun()).toBe(true);
    expect(resumed.armor).toBe("hearthplate");
    expect(resumed.ownedEquipment).toContain("trailcoat");
    expect(resumed.equipItem("trailcoat")).toBe(true);
  });

  it("casts the new Ranger, Mystic and Keeper attack patterns through the action input", () => {
    const sim = new LittleFireSim(size);
    for (const cls of ["range", "magic", "keeper"] as const) {
      sim.startGame(cls);
      sim.trees = [];
      sim.gearRolls.cave = { id: "cave", rarity: "rare", power: 8, affix: "quick" };
      expect(sim.equipItem("cave")).toBe(true);
      expect(sim.performAction(sim.hero.x + 90, sim.hero.y)).toBe(true);
      if (cls === "range") {
        expect(sim.projectiles).toHaveLength(3);
        expect(new Set(sim.projectiles.map(p => p.volleyHits)).size).toBe(1);
      } else if (cls === "magic") {
        expect(sim.projectiles[0]).toMatchObject({ chill: true, bank: false });
      } else {
        expect(sim.shockwaves.some(wave => wave.life >= 60)).toBe(true);
      }
    }
  });

  it.each([
    { upper: true, aimedAtFoe: true },
    { upper: true, aimedAtFoe: false },
    { upper: false, aimedAtFoe: true },
  ])("keeps a Groundwire charge on the attacked level (%o)", ({ upper, aimedAtFoe }) => {
    const sim = new LittleFireSim(size);
    sim.startGame("keeper");
    Object.assign(sim.hero, sim.caveEntrance);
    expect(sim.enterCave()).toBe(true);
    sim.enemies = [];
    sim.gearRolls.cave = { id: "cave", rarity: "common", power: 1 };
    expect(sim.equipItem("cave")).toBe(true);
    const room = sim.caveRoom!;
    for (const pot of room.pots) pot.broken = true;
    const x = sim.hero.x, y = sim.hero.y + 42, key = caveTileKey(x, y);
    const floor = room.floor.get(key)!;
    expect(floor).toBeDefined();
    const deck = { ...floor, z: floor.z + 27 };
    room.decks.set(key, deck);
    const attackHeight = upper ? deck.z : floor.z;
    sim.hero.z = attackHeight;
    if (aimedAtFoe) {
      const target = sim.spawnWaveEnemy("imp");
      Object.assign(target, { x, y, z: attackHeight, hp: 1000, maxHp: 1000 });
    }

    expect(sim.performAction(x, y)).toBe(true);
    expect(sim.shockwaves.find(wave => wave.color === "#79e6e1")).toMatchObject({ x, y, z: attackHeight + 2 });
  });
});
