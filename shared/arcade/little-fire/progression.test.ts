import { describe, expect, it } from "vitest";
import { Autopilot } from "./autopilot";
import { CINDER_TRIAL_NIGHT, CYCLE_FRAMES, FIRE_FEED_RANGE, LittleFireSim, SURVIVE_NIGHTS } from "./sim";

function dawn(sim: LittleFireSim): void {
  sim.phase = "night";
  sim.cycleTick = CYCLE_FRAMES - 1;
  sim.step();
}

function tap(sim: LittleFireSim, rect: { x: number; y: number; w: number; h: number }): void {
  sim.down(rect.x + rect.w / 2, rect.y + rect.h / 2);
  sim.up();
}

describe("A Little Fire progression", () => {
  it("brings reserve wood into feeding range before the fire goes out", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("magic");
    sim.hero.y = FIRE_FEED_RANGE + 1;
    sim.fire.fuel = 24;
    const bot = new Autopilot();
    for (let i = 0; i < 30; i++) {
      bot.tick(sim);
      sim.step();
    }
    expect(sim.fire.fuel).toBeGreaterThan(24);
    expect(sim.hero.wood).toBeLessThan(2);
  });

  it("unlocks and equips armor through the Hero sheet after the first night", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, inputMode: "touch" });
    sim.startGame("range");
    expect(sim.equipItem("trailcoat")).toBe(false);
    dawn(sim);
    expect(sim.heroLevel).toBe(2);
    expect(sim.hero.maxHp).toBe(110);

    tap(sim, sim.sheetButtonRect());
    tap(sim, sim.sheetLayout().equipment);
    const row = sim.sheetLayout().items.find(rect => rect.id === "trailcoat")!;
    tap(sim, row);
    tap(sim, sim.sheetLayout().equip);
    expect(sim.armor).toBe("trailcoat");
    expect(sim.heroSpeedMult).toBeCloseTo(1.12);
    tap(sim, sim.sheetLayout().close);
    expect(sim.showSheet).toBe(false);

    sim.startGame("range");
    expect(sim.armor).toBe("clothes");
    expect(sim.ownedEquipment).not.toContain("trailcoat");
  });

  it("keeps Torin's forged weapon when the camp's temporary attack bonus fades", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("melee");
    const smith = sim.npcs.find(n => n.id === "smith")!;
    sim.hero.wood = sim.npcUpgradeCost(smith);
    expect(sim.tradeWithNpc("upgrade", smith)).toBe(true);
    expect(sim.npcUnlock?.reward).toContain("ASHCLEAVER");
    sim.setKey("Escape", true);
    const standardRange = sim.heroAttackRange;
    sim.setKey("KeyC", true);
    sim.setKey("Tab", true);
    sim.setKey("Enter", true);
    expect(sim.weapon).toBe("forge");
    expect(sim.heroAttackRange).toBeGreaterThan(standardRange);
    sim.setKey("Escape", true);

    smith.stackFuel = 0;
    sim.step();
    expect(sim.upgrades.power).toBe(0);
    expect(sim.weapon).toBe("forge");
    expect(sim.heroAttackDamage).toBeGreaterThan(sim.attackDamageFor("standard"));
  });

  it("lets the player refill a stack without buying an affordable tier", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, inputMode: "touch" });
    sim.startGame("range");
    const smith = sim.npcs.find(n => n.id === "smith")!;
    sim.hero.x = smith.fireX;
    sim.hero.y = smith.fireY;
    sim.hero.wood = 8;
    expect(sim.tradeWithNpc("topup", smith)).toBe(false);
    tap(sim, sim.feedButtonRect());
    expect(sim.npcTrade).toBe(smith);
    const tick = sim.cycleTick;
    sim.step();
    expect(sim.cycleTick).toBe(tick);
    tap(sim, sim.npcTradeLayout().upgrade);
    expect(sim.npcUnlock?.npc).toBe(smith);
    expect(sim.hero.wood).toBe(5);
    sim.setKey("Escape", true);

    smith.stackFuel = 70;
    expect(sim.npcTradeOptions(smith).upgrade.enabled).toBe(true);
    tap(sim, sim.feedButtonRect());
    tap(sim, sim.npcTradeLayout().topup);
    expect(smith.level).toBe(1);
    expect(smith.stackFuel).toBe(100);
    expect(sim.hero.wood).toBe(4);
    expect(sim.campTopUps).toBe(1);
    expect(sim.npcUnlock).toBeNull();
    expect(sim.tradeWithNpc("topup", smith)).toBe(false);
    expect(sim.hero.wood).toBe(4);
  });

  it("has the bot maintain an active craft and reserve the remaining wood", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("range");
    const smith = sim.npcs.find(n => n.id === "smith")!;
    sim.npcs = [smith];
    smith.level = 1;
    smith.stackFuel = 40;
    sim.hero.x = smith.fireX;
    sim.hero.y = smith.fireY;
    sim.hero.wood = 8;
    sim.fire.fuel = sim.fire.maxFuel;
    expect(sim.npcTradeOptions(smith).upgrade.enabled).toBe(true);

    new Autopilot().tick(sim);

    expect(smith.level).toBe(1);
    expect(smith.stackFuel).toBe(85);
    expect(sim.hero.wood).toBe(7);
    expect(sim.tradesMade).toBe(0);
    expect(sim.campTopUps).toBe(1);
  });

  it("plays the forged weapon cue for a shot and uses the usual animation to chop", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("range");
    const smith = sim.npcs.find(n => n.id === "smith")!;
    sim.hero.wood = sim.npcUpgradeCost(smith);
    sim.tradeWithNpc("upgrade", smith, { showUnlock: false });
    sim.equipItem("forge");
    const tree = sim.trees[0];
    sim.trees = [];
    sim.performAction(sim.hero.x + 70, sim.hero.y);
    expect(sim.hero.forgedSwing).toBe(true);
    expect(sim.projectiles[0].forged).toBe(true);

    sim.hero.attackCd = 0;
    sim.hero.x = tree.x - 20;
    sim.hero.y = tree.y;
    sim.trees = [tree];
    sim.performAction(tree.x, tree.y);
    expect(sim.hero.forgedSwing).toBe(false);
    expect(sim.projectiles).toHaveLength(1);
  });

  it("awards the Hearth Ward and the Cinder Trial milestone on their respective dawns", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("magic");
    sim.nightsSurvived = SURVIVE_NIGHTS - 1;
    dawn(sim);
    expect(sim.hearthWard).toBe(0.2);
    expect(sim.bannerText).toContain("HEARTH WARD");
    sim.nightsSurvived = CINDER_TRIAL_NIGHT - 1;
    dawn(sim);
    expect(sim.heroLevel).toBe(6);
    expect(sim.bannerText).toContain("CINDER TRIAL");
    expect(sim.state).toBe("play");
  });

  it("gives the enraged trial Titan one wider follow-up slam", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("melee");
    sim.day = CINDER_TRIAL_NIGHT;
    sim.setPhase("night");
    const titan = sim.spawnBoss();
    titan.x = 0;
    titan.y = 110;
    titan.enraged = true;
    titan.slamWindup = 1;
    sim.step();
    expect(titan.slamEcho).toBe("queued");
    for (let i = 0; i < 48; i++) sim.step();
    expect(titan.slamEcho).toBe("released");
    expect(titan.slamRadius).toBeGreaterThan(76);
    expect(titan.slamWindup).toBeGreaterThan(0);
  });
});
