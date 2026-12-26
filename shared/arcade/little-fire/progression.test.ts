import { NO_HUD } from "../pixel/hud";
import { titanBrain } from "./foes";
import { nearbyCaveScenery } from "./cave-scenery";
import { describe, expect, it } from "vitest";
import { caveAttackHits, caveBossFor } from "./cave-boss";
import { buildCave, CAVE_TILE, caveTileKey } from "./cave";
import { planCaveEncounter } from "./cave-encounters";
import { CAVE_STEP } from "./cave-relief";
import { Autopilot, caveTravelRegion, caveTravelTarget } from "./autopilot";
import { CINDER_TRIAL_NIGHT, CYCLE_FRAMES, FIRE_FEED_RANGE, LittleFireSim, SURVIVE_NIGHTS } from "./sim";
import { CAVE_SPEED_CAP, HERO_SPEED_CAP } from "./tuning";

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

  it("unlocks the Trailcoat on Day 3 and equips it through the Hero sheet", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, inputMode: "touch" });
    sim.startGame("range");
    expect(sim.equipItem("trailcoat")).toBe(false);
    dawn(sim);
    expect(sim.heroLevel).toBe(2);
    expect(sim.hero.maxHp).toBe(110);
    expect(sim.ownedEquipment).not.toContain("trailcoat");
    dawn(sim);
    expect(sim.ownedEquipment).toContain("trailcoat");
    expect(sim.ownedEquipment).not.toContain("hearthplate");

    tap(sim, sim.sheetButtonRect());
    // Try on the trailcoat, then confirm it after changing viewport size.
    tap(sim, sim.sheetLayout().slots.find(slot => slot.id === "armor")!);
    const row = sim.sheetLayout().items.find(rect => rect.id === "trailcoat")!;
    tap(sim, row);
    expect(sim.gearPreview).toBe("trailcoat");
    expect(sim.armor).toBe("clothes");
    expect(sim.heroSpeedMult).toBe(1);
    sim.resize(320, 320);
    expect(sim.gearPreview).toBe("trailcoat");
    expect(sim.sheetLayout().equip.x).toBeGreaterThan(160);
    tap(sim, sim.sheetLayout().equip);
    expect(sim.gearPreview).toBeNull();
    expect(sim.armor).toBe("trailcoat");
    expect(sim.heroSpeedMult).toBeCloseTo(1.12);
    tap(sim, sim.sheetLayout().close);
    expect(sim.showSheet).toBe(false);

    sim.startGame("range");
    expect(sim.armor).toBe("clothes");
    expect(sim.ownedEquipment).not.toContain("trailcoat");
  });

  it("keeps the menu and its hit targets fixed as the page changes", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, inputMode: "touch" });
    sim.startGame("melee");
    tap(sim, sim.sheetButtonRect());
    const chrome = () => {
      const { panel, hero, world, settings, close } = sim.sheetLayout();
      return { panel, hero, world, settings, close };
    };
    for (const width of [233, 320]) {
      sim.resize(width, 320);
      const frame = chrome();
      const tab = (["world", "settings", "hero"] as const);
      for (const id of tab) {
        tap(sim, frame[id]!);
        expect(sim.sheetTab).toBe(id);
        expect(chrome()).toEqual(frame);
      }
    }
  });

  it("goes back to the stats from an open slot, wherever the button is touched", () => {
    let overMap = 0;
    for (const [width, height] of [[180, 390], [233, 339], [390, 180]]) {
      const sim = new LittleFireSim({ width, height, inputMode: "touch", hud: NO_HUD, edgeToEdge: true });
      sim.startGame("melee");
      tap(sim, sim.sheetButtonRect());
      for (let at = 0.05; at < 1; at += 0.1) for (let down = 0.1; down < 1; down += 0.2) {
        tap(sim, sim.sheetLayout().slots[0]);
        expect(sim.gearOpen).toBe(true);
        const back = sim.sheetLayout().back!, map = sim.mapButtonRect(), x = back.x + at * back.w, y = back.y + down * back.h;
        if (x >= map.x && x <= map.x + map.w && y >= map.y && y <= map.y + map.h) overMap++;
        tap(sim, { x, y, w: 0, h: 0 });
        expect([sim.showSheet, sim.sheetTab, sim.gearOpen], `${width}x${height} at ${x},${y}`).toEqual([true, "hero", false]);
      }
    }
    // The MAP button lies hidden under it.
    expect(overMap).toBeGreaterThan(0);
  });

  it("stretches the sheet to the screen's edges only for a host that asks, clear of the camera", () => {
    // The iPhone Duo folded, in an app that puts nothing in its side rail: only the camera at its top is in the way.
    const camera = { ...NO_HUD, top: 5, topRight: 44 };
    const open = (edgeToEdge: boolean, width: number, hud = camera) => {
      const sim = new LittleFireSim({ width, height: 339, inputMode: "touch", hud, edgeToEdge });
      sim.startGame("melee");
      tap(sim, sim.sheetButtonRect());
      return sim;
    };
    const rail = { ...camera, right: 44 }, card = open(false, 233, rail).sheetLayout();
    expect(card.opening).toEqual(card.window);
    expect(card.panel.x + card.panel.w).toBeLessThanOrEqual(233 - rail.right);

    for (const width of [233, 466]) for (const hud of [camera, NO_HUD]) {
      const sim = open(true, width, hud);
      const { opening, close, settings, equip, wide } = sim.sheetLayout();
      expect(wide).toBe(width === 466);
      expect(opening).toMatchObject({ x: 0, y: 0 });
      const tabsEnd = settings!.x + settings!.w, clear = width - Math.max(8, hud.topRight);
      expect(tabsEnd).toBeLessThanOrEqual(clear);
      expect(tabsEnd).toBeGreaterThan(clear - 3);
      expect(close.x + close.w).toBe(width - 8);
      expect(equip.x + equip.w).toBe(width - 8);
      if (wide) expect(opening.w).toBeGreaterThanOrEqual(width / 2);
      else expect(opening.w).toBe(width);
      tap(sim, { x: width - 4, y: 336, w: 0, h: 0 });
      expect(sim.showSheet).toBe(true);
      tap(sim, close);
      expect(sim.showSheet).toBe(false);
    }
  });

  it("opens World on the fire and lets the player look at a camp without moving", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, inputMode: "touch" });
    sim.startGame("melee");
    const wanderer = sim.npcs[0];
    wanderer.discovered = true;
    const before = { x: sim.hero.x, y: sim.hero.y, tick: sim.cycleTick };
    tap(sim, sim.sheetButtonRect());
    tap(sim, sim.sheetLayout().world!);
    expect(sim.chosenPlace.id).toBe("hearth");
    tap(sim, sim.worldLayout().rows.find(row => row.place.id === wanderer.id)!);
    expect(sim.chosenPlace).toMatchObject({ name: wanderer.name, at: { x: wanderer.fireX, y: wanderer.fireY } });
    sim.resize(320, 320);
    sim.step();
    expect(sim.chosenPlace.id).toBe(wanderer.id);
    expect(sim.hero).toMatchObject({ x: before.x, y: before.y });
    expect(sim.cycleTick).toBe(before.tick);
    tap(sim, sim.sheetLayout().close);
    tap(sim, sim.sheetButtonRect());
    expect(sim.chosenPlace.id).toBe("hearth");
  });

  it("tries on and equips gear in the cavern without advancing the encounter or exiting", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, inputMode: "touch" });
    sim.startGame("melee");
    dawn(sim);
    sim.hasForgedWeapon = true;
    Object.assign(sim.hero, sim.caveEntrance);
    expect(sim.enterCave()).toBe(true);
    const cave = sim.cave;
    const before = { x: sim.hero.x, y: sim.hero.y };
    tap(sim, sim.sheetButtonRect());
    expect(sim.showSheet).toBe(true);
    expect(sim.sheetTab).toBe("hero");
    expect(sim.gearOpen).toBe(true);
    expect(sim.gearPreview).toBe("forge");
    expect(sim.weapon).toBe("standard");
    for (let i = 0; i < 30; i++) sim.step();
    expect(sim.hero).toMatchObject(before);
    sim.setKey("Space", true);
    expect(sim.weapon).toBe("forge");
    expect(sim.projectiles).toHaveLength(0);
    sim.setKey("Escape", true);
    expect(sim.showSheet).toBe(false);
    expect(sim.cave).toBe(cave);

    sim.setKey("KeyC", true);
    expect(sim.showSheet).toBe(true);
    tap(sim, sim.sheetLayout().close);
    tap(sim, sim.caveExitButtonRect());
    expect(sim.caveExitConfirm).toBe(true);
    tap(sim, sim.caveExitConfirmLayout().exit);
    expect(sim.cave).toBeNull();
    expect(sim.weapon).toBe("forge");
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

  it("goes back to the trade panel after an upgrade when another is affordable", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, inputMode: "touch" });
    sim.startGame("range");
    const smith = sim.npcs.find(n => n.id === "smith")!;
    sim.hero.x = smith.fireX;
    sim.hero.y = smith.fireY;
    sim.hero.wood = 40;
    tap(sim, sim.feedButtonRect());
    tap(sim, sim.npcTradeLayout().upgrade);
    expect(sim.npcUnlock?.npc).toBe(smith);
    expect(sim.npcTradeOptions(smith).upgrade.enabled).toBe(true);
    tap(sim, { x: 5, y: 5, w: 1, h: 1 });
    expect(sim.npcUnlock).toBeNull();
    expect(sim.npcTrade).toBe(smith);

    // With too little wood left, dismissing the card leaves the camp.
    tap(sim, sim.npcTradeLayout().upgrade);
    sim.hero.wood = 0;
    tap(sim, { x: 5, y: 5, w: 1, h: 1 });
    expect(sim.npcUnlock).toBeNull();
    expect(sim.npcTrade).toBeNull();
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
    expect(sim.npcTrade).toBeNull();
    expect(sim.tradeWithNpc("topup", smith)).toBe(false);
    expect(sim.hero.wood).toBe(4);
  });

  it("keeps the trade panel open after topping up a fire while another top-up or upgrade is available", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, controller: "gamepad" });
    sim.startGame("range");
    const smith = sim.npcs.find(n => n.id === "smith")!;
    smith.level = 1;
    smith.stackFuel = 10;
    sim.hero.x = smith.fireX;
    sim.hero.y = smith.fireY;
    sim.hero.wood = 2;

    sim.setKey("KeyE", true);
    sim.setKey("KeyE", false);
    expect(sim.npcTrade).toBe(smith);

    // First top-up: stack is still not full and 1 wood remains, so panel stays open on secondary.
    sim.setKey("KeyE", true);
    sim.setKey("KeyE", false);
    expect(sim.campTopUps).toBe(1);
    expect(sim.hero.wood).toBe(1);
    expect(sim.npcTrade).toBe(smith);
    expect(sim.tradeFocus).toBe("secondary");

    // Second top-up spends the last wood; neither top-up nor upgrade is affordable, so panel closes.
    sim.setKey("KeyE", true);
    sim.setKey("KeyE", false);
    expect(sim.campTopUps).toBe(2);
    expect(sim.hero.wood).toBe(0);
    expect(sim.npcTrade).toBeNull();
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

  it("lets the hero walk or drag away from the camp trade panel", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("range");
    const npc = sim.npcs.find(n => n.id === "smith")!;
    sim.hero.x = npc.fireX;
    sim.hero.y = npc.fireY + 20;
    sim.setKey("KeyE", true);
    expect(sim.npcTrade).toBe(npc);
    const y = sim.hero.y;
    sim.setKey("ArrowUp", true);
    sim.step();
    sim.setKey("ArrowUp", false);
    expect(sim.npcTrade).toBeNull();
    expect(sim.hero.y).toBeGreaterThan(y);

    sim.setKey("KeyE", true);
    expect(sim.npcTrade).toBe(npc);
    const dragY = sim.hero.y;
    sim.down(84, 100);
    sim.move(84, 74);
    sim.step();
    sim.up();
    expect(sim.npcTrade).toBeNull();
    expect(sim.hero.y).toBeGreaterThan(dragY);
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
    sim.skipCutaway();
    titan.x = 0;
    titan.y = 110;
    titanBrain(titan)!.enraged = true;
    titanBrain(titan)!.slamWindup = 1;
    sim.step();
    expect(titanBrain(titan)!.slamEcho).toBe("queued");
    for (let i = 0; i < 48; i++) sim.step();
    expect(titanBrain(titan)!.slamEcho).toBe("released");
    expect(titanBrain(titan)!.slamRadius).toBeGreaterThan(76);
    expect(titanBrain(titan)!.slamWindup).toBeGreaterThan(0);
  });
});

describe("Cavern expedition", () => {
  function atCaveEntrance() {
    const sim = new LittleFireSim({ width: 233, height: 320, inputMode: "touch" });
    sim.startGame("range");
    dawn(sim);
    sim.cycleTick = 299;
    sim.step();
    const mouth = sim.caveEntrance!;
    expect(mouth).toBeTruthy();
    expect(sim.canWalkTo(mouth.x, mouth.y)).toBe(true);
    Object.assign(sim.hero, { x: mouth.x, y: mouth.y, z: mouth.z });
    return sim;
  }

  function openCave() {
    const sim = atCaveEntrance();
    tap(sim, sim.feedButtonRect());
    expect(sim.cave).toBeTruthy();
    return sim;
  }

  it("does not enter a cave through the open Hero sheet", () => {
    const sim = atCaveEntrance();
    tap(sim, sim.sheetButtonRect());
    expect(sim.showSheet).toBe(true);
    tap(sim, sim.feedButtonRect());
    expect(sim.cave).toBeNull();
  });

  it("discards a cancelled cave map touch", () => {
    const sim = openCave();
    tap(sim, sim.mapButtonRect());
    sim.down(150, 150);
    sim.cancel();
    sim.up();
    expect(sim.showMap).toBe(true);
  });

  it("has 15 distinct boss identities across five attack patterns", () => {
    const roster = Array.from({ length: 15 }, (_, i) => caveBossFor(i));
    expect(new Set(roster.map(boss => boss.name)).size).toBe(15);
    expect(new Set(roster.map(boss => boss.color)).size).toBe(15);
    expect(new Set(roster.map(boss => boss.move)).size).toBe(5);
    const attack = { x: 0, y: 0, dx: 0, dy: 1, reach: 60, duration: 50, remaining: 50 };
    expect(caveAttackHits({ ...attack, shape: "line" }, 0, 40)).toBe(true);
    expect(caveAttackHits({ ...attack, shape: "line" }, 35, 40)).toBe(false);
    expect(caveAttackHits({ ...attack, shape: "ring" }, 0, 0)).toBe(false);
    expect(caveAttackHits({ ...attack, shape: "ring" }, 0, 40)).toBe(true);
  });

  it("holds an emptied room until its reinforcement waves are down", () => {
    const sim = openCave();
    const mode = (sim as unknown as { caveMode: { pendingWaves: Map<number, { waves: unknown[] }> } }).caveMode;
    const pending = () => mode.pendingWaves.get(sim.cave!.index) ?? null;
    let waves = 0;
    for (const [index, region] of sim.cave!.regions.entries()) {
      if (index === 0 || index === sim.cave!.regions.length - 1) continue;
      sim.enemies.length = 0;
      mode.pendingWaves.clear();
      if (sim.cave!.sluice.index === index - 1) sim.cave!.sluice.drained = true;
      const ward = sim.cave!.wards[index - 1];
      if (ward) ward.lit = true;
      const { floor, decks } = sim.cave!.world;
      const spot = [...floor.values(), ...decks.values()]
        .filter(c => c.z === region.level && !sim.cave!.blocked.has(caveTileKey(c.x, c.y))
          && Math.abs(c.x + 6 - region.x) < region.width - 24 && Math.abs(c.y + 6 - region.origin) < region.depth - 24)
        .sort((a, b) => Math.hypot(a.x - region.x, a.y - region.origin + 72) - Math.hypot(b.x - region.x, b.y - region.origin + 72))[0];
      Object.assign(sim.hero, { x: spot.x + 6, y: spot.y + 6, z: spot.z });
      sim.step();
      expect(sim.cave!.index).toBe(index);
      waves = pending()?.waves.length ?? 0;
      if (waves) break;
    }
    expect(waves).toBeGreaterThan(0);
    // Stepping into another room's fight (a side wing) keeps this room's waves for when the hero is back.
    const hub = sim.cave!.index;
    const wing = sim.cave!.regions.findIndex((r, i) => i !== hub && r.role === "side_wing");
    if (wing >= 0) {
      const caveMode = (sim as unknown as { caveMode: { startCaveEncounter(): void } }).caveMode;
      sim.cave!.index = wing;
      caveMode.startCaveEncounter();
      sim.cave!.index = hub;
      expect(pending()?.waves.length).toBe(waves);
    }
    sim.enemies.length = 0;
    Object.assign(sim.hero, { hp: 1e6, maxHp: 1e6, attackCd: 1e6 });
    for (let wave = 0; wave < waves; wave++) {
      sim.enemies.length = 0;
      sim.step();
      expect(sim.cave!.cleared).toBe(false);
      for (let t = 0; t < 80 && !sim.enemies.length; t++) sim.step();
      expect(sim.enemies.length).toBeGreaterThan(0);
    }
    sim.enemies.length = 0;
    sim.step();
    expect(pending()).toBeNull();
    expect(sim.cave!.cleared).toBe(true);
  });

  it.each([0, 1, 2, 3, 4])("knocks the hero down with archetype %i’s telegraphed strike", index => {
    const sim = openCave();
    for (const [index, region] of sim.cave!.regions.entries()) {
      if (index === 0) continue;
      sim.enemies.length = 0;
      // Skip the fight's reinforcement waves too.
      (sim as unknown as { caveMode: { pendingWaves: Map<number, unknown> } }).caveMode.pendingWaves.clear();
      if (sim.cave!.sluice.index === index - 1) sim.cave!.sluice.drained = true;
      const ward = sim.cave!.wards[index - 1];
      if (ward) ward.lit = true;
      // Arrive on a tile at the room's own level near its south door: a shaft's floor sits far below the room
      // before it, and a viaduct room's gorge far below its bridge.
      const { floor, decks } = sim.cave!.world;
      const spot = [...floor.values(), ...decks.values()]
        .filter(c => c.z === region.level && !sim.cave!.blocked.has(caveTileKey(c.x, c.y))
          && Math.abs(c.x + 6 - region.x) < region.width - 24 && Math.abs(c.y + 6 - region.origin) < region.depth - 24)
        .sort((a, b) => Math.hypot(a.x - region.x, a.y - region.origin + 72) - Math.hypot(b.x - region.x, b.y - region.origin + 72))[0];
      Object.assign(sim.hero, { x: spot.x + 6, y: spot.y + 6, z: spot.z });
      sim.step();
      expect(sim.cave!.index).toBe(index);
    }
    sim.skipCutaway();
    const boss = sim.enemies[0];
    boss.caveBoss = caveBossFor(index);
    titanBrain(boss)!.slamCd = 0;
    sim.hero.x = boss.x;
    sim.hero.y = boss.y - 45;
    sim.hero.attackCd = 200;
    const hp = sim.hero.hp;
    sim.step();
    expect(boss.caveAttack?.shape).toBe(boss.caveBoss.move);
    expect(sim.hero.hp).toBe(hp);
    for (let i = 0; i < boss.caveBoss.windup; i++) sim.step();
    expect(sim.hero.hp).toBeLessThan(hp);
    expect(sim.hero.knockdownTimer).toBe(45);
    expect(sim.performAction()).toBe(false);
    for (let i = 0; i < 45; i++) sim.step();
    expect(sim.hero.knockdownTimer).toBe(0);
  });

  it("connects all floor tiles, doors and dead-end pockets across seeds", () => {
    for (let seed = 0; seed < 24; seed++) {
      const cave = buildCave(seed);
      const { floor, halfLength } = cave.world;
      const start = { x: 0, y: -cave.rooms[0].halfLength + CAVE_TILE };
      const cells = [start];
      const visited = new Set([caveTileKey(start.x, start.y)]);
      for (const { x, y } of cells) {
        for (const [dx, dy] of [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]) {
          const key = caveTileKey(x + dx, y + dy);
          if (!floor.has(key) || visited.has(key)) continue;
          visited.add(key);
          cells.push({ x: x + dx, y: y + dy });
        }
      }
      expect(visited.size).toBe(floor.size);
      expect(visited.has(caveTileKey(cave.chest.x, halfLength - CAVE_TILE))).toBe(true);
      for (const landmark of [...cave.world.pots, ...cave.springs, ...cave.falls]) {
        expect(visited.has(caveTileKey(landmark.x, landmark.y))).toBe(true);
      }
    }
  });

  it("reaches every tile, landmark and the chest over treads, never up a cliff", () => {
    const kinds = new Set<string>();
    for (let seed = 0; seed < 24; seed++) {
      const cave = buildCave(seed);
      const { floor } = cave.world;
      // The sluice lowers the flooded steps before anyone crosses.
      for (const step of cave.sluice.stairs) floor.get(caveTileKey(step.x, step.y))!.z = step.z;
      for (const region of cave.regions) if (region.kind) kinds.add(region.kind);
      const { decks } = cave.world;
      const start = floor.get(caveTileKey(0, -cave.rooms[0].halfLength + CAVE_TILE))!;
      // Floor tiles and bridge decks are separate stops: a deck is walked onto at its own height only.
      const visited = new Set([caveTileKey(start.x, start.y)]);
      const reachedDecks = new Set<number>();
      const queue = [start];
      for (let i = 0; i < queue.length; i++) {
        const cell = queue[i];
        for (const [dx, dy] of [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]) {
          const key = caveTileKey(cell.x + dx, cell.y + dy);
          const next = floor.get(key), deck = decks.get(key);
          if (next && !visited.has(key) && Math.abs(next.z - cell.z) <= CAVE_STEP) {
            visited.add(key);
            queue.push(next);
          }
          if (deck && !reachedDecks.has(key) && Math.abs(deck.z - cell.z) <= CAVE_STEP) {
            reachedDecks.add(key);
            queue.push(deck);
          }
        }
      }
      expect(visited.size, `seed ${seed}`).toBe(floor.size);
      expect(reachedDecks.size, `seed ${seed}: every bridge deck`).toBe(decks.size);
      const relief = [...floor.values()].filter(cell => cell.z >= 12 || cell.z <= -12);
      expect(relief.length, `seed ${seed} has real height`).toBeGreaterThan(40);
      // Pillars never stand on a ledge lip, where they could plug a ramp or bridge.
      for (const pillar of cave.world.pillars) {
        for (let dy = -pillar.radius; dy <= pillar.radius; dy += CAVE_TILE / 2) {
          for (let dx = -pillar.radius; dx <= pillar.radius; dx += CAVE_TILE / 2) {
            const cell = floor.get(caveTileKey(pillar.x + dx, pillar.y + dy));
            if (!cell) continue;
            for (const [ex, ey] of [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]) {
              const side = floor.get(caveTileKey(cell.x + ex, cell.y + ey))?.z ?? cell.z;
              expect(Math.abs(side - cell.z)).toBeLessThanOrEqual(CAVE_STEP);
            }
          }
        }
      }
    }
    expect(kinds.size).toBe(6);
  });

  it("assigns a distinct dungeon style to each corner entrance", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    const styles = new Set<string>();
    for (let index = 0; index < 4; index++) {
      sim.startGame("range");
      const entrance = sim.caveEntrances[index];
      sim.caveEntrance = entrance;
      Object.assign(sim.hero, entrance);
      expect(sim.enterCave()).toBe(true);
      styles.add(sim.cave!.style.name);
      for (const room of sim.cave!.rooms) {
        for (const prop of room.decor) {
          for (const dx of [-9, 9]) for (const dy of [-9, 9]) {
            expect(room.floor.has(caveTileKey(prop.x + dx, prop.y + dy))).toBe(true);
          }
        }
      }
    }
    expect(styles.size).toBe(4);
  });

  it("keeps four permanent entrances and selects one on each day", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("range");
    const mouths = sim.caveEntrances;
    expect(mouths).toHaveLength(4);
    for (const mouth of mouths) {
      expect(sim.trees.some(tree => {
        const approachY = Math.max(mouth.y - 28, Math.min(tree.y, mouth.y + 8));
        return Math.hypot(tree.x - mouth.x, tree.y - approachY) < 24 + 24 * tree.scale;
      })).toBe(false);
    }
    const quadrants = new Set(mouths.map(mouth => `${Math.sign(mouth.x)},${Math.sign(mouth.y)}`));
    expect(quadrants.size).toBe(4);
    const opened = new Set();
    for (let day = 1; day <= 12; day++) {
      const mouth = sim.caveEntrance!;
      opened.add(mouth);
      expect(mouths).toContain(mouth);
      expect(sim.canWalkTo(mouth.x, mouth.y)).toBe(true);
      expect(sim.canWalkTo(mouth.x, mouth.y - 24)).toBe(true);
      // Both rock jambs and the rear wall behind the mouth are solid.
      expect(sim.canWalkTo(mouth.x - 22, mouth.y)).toBe(false);
      expect(sim.canWalkTo(mouth.x + 22, mouth.y)).toBe(false);
      expect(sim.canWalkTo(mouth.x, mouth.y + 10)).toBe(false);
      Object.assign(sim.hero, mouths.find(entrance => entrance !== mouth));
      expect(sim.canEnterCave).toBe(false);
      dawn(sim);
      expect(sim.caveEntrances).toBe(mouths);
    }
    expect(opened.size).toBeGreaterThan(1);
  });

  it("wakes a defeated hero by the fire, losing wood and some fuel but keeping the run", () => {
    const sim = openCave();
    const clock = sim.cycleTick;
    const fuel = sim.fire.fuel;
    sim.hero.hp = 1;
    sim.hero.attackCd = 100;
    Object.assign(sim.enemies[0], { x: sim.hero.x + 4, y: sim.hero.y, dormant: 0 });
    // Blows wind up before they land; then the screen fades to black on the hero where they fell.
    for (let tick = 0; tick < 40 && !sim.heroFalling; tick++) sim.step();
    expect(sim.heroFalling).toBe(true);
    expect(sim.cave).toBeTruthy();
    let blackest = 0;
    for (let tick = 0; tick < 400 && !sim.storyCard; tick++) {
      sim.step();
      blackest = Math.max(blackest, sim.fallFade);
      if (!sim.cave && sim.heroFalling) expect(sim.hero.knockdownTimer).toBeGreaterThan(0);
    }
    // Fully black between the cavern and the fire; the card opens once the hero is back on their feet.
    expect(blackest).toBe(1);
    expect(sim.fallFade).toBe(0);
    expect(sim.hero.knockdownTimer).toBe(0);
    expect(sim.state).toBe("play");
    expect(sim.cave).toBeNull();
    expect(sim.storyCard?.kind).toBe("fell");
    expect(sim.storyCard?.title).toBe("YOU AWAKE BY YOUR FIRE");
    expect(Math.hypot(sim.hero.x - sim.fire.x, sim.hero.y - sim.fire.y)).toBeLessThanOrEqual(30);
    expect(sim.hero.wood).toBe(0);
    expect(sim.hero.hp).toBe(Math.ceil(sim.hero.maxHp * 0.35));
    expect(sim.fire.fuel).toBeLessThan(fuel);
    expect(sim.fire.fuel).toBeGreaterThan(0);
    const burned = sim.fire.fuel;

    // The screen holds the world still and cannot be skipped at once.
    sim.step();
    expect(sim.dismissStoryCard()).toBe(false);
    for (let tick = 0; tick < 40; tick++) sim.step();
    expect(sim.cycleTick).toBe(clock);
    expect(sim.fire.fuel).toBe(burned);
    sim.setKey("Enter", true);
    expect(sim.storyCard).toBeNull();
    expect(sim.enterCave()).toBe(false);
    dawn(sim);
    expect(sim.hasAttemptedCave).toBe(false);
  });

  it("breaks a healing pot on hit and leaves its shards", () => {
    const sim = openCave();
    const pot = sim.caveRoom!.pots.find(pot => pot.healing > 0 && sim.canWalkTo(pot.x, pot.y + 18))!;
    sim.enemies = [];
    sim.hero.x = pot.x;
    sim.hero.y = pot.y + 18;
    sim.hero.z = pot.z ?? sim.surfaceZ(pot.x, pot.y);
    sim.hero.hp = 60;
    const hp = sim.hero.hp;
    expect(sim.performAction(pot.x, pot.y)).toBe(true);
    for (let frame = 0; frame < 10; frame++) sim.step();
    expect(pot.broken).toBe(true);
    expect(sim.hero.hp).toBe(Math.min(sim.hero.maxHp, hp + pot.healing));
  });

  it("restores health once at a cavern spring", () => {
    const sim = openCave();
    const spring = sim.cave!.springs[0];
    const z = sim.surfaceZ(spring.x, spring.y);
    Object.assign(sim.hero, { x: spring.x, y: spring.y, z, hp: 45 });
    sim.step();
    expect(sim.hero.hp).toBe(69);
    sim.step();
    expect(sim.hero.hp).toBe(69);
    expect(spring.used).toBe(true);
  });

  it("generates sealed caches for positive and negative cave seeds", () => {
    for (const seed of [100, 101, 102, 103, -100, -101, -102, -103]) {
      const cave = buildCave(seed);
      expect(cave.world.secrets.length).toBeGreaterThanOrEqual(2);
      // Block both tiles across each crack and flood from the entrance. A side
      // gallery must never connect to the far side of a sealed alcove.
      const blocked = new Set(cave.world.secrets.flatMap(wall =>
        [-6, 6].map(dy => caveTileKey(wall.x, wall.y + dy))));
      expect([...blocked].every(key => cave.world.floor.has(key))).toBe(true);
      const start = caveTileKey(0, 0);
      const queue = [cave.world.floor.get(start)!];
      const visited = new Set([start]);
      for (let i = 0; i < queue.length; i++) {
        const { x, y } = queue[i];
        for (const [dx, dy] of [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]) {
          const key = caveTileKey(x + dx, y + dy);
          const cell = cave.world.floor.get(key);
          if (!cell || visited.has(key) || blocked.has(key)) continue;
          visited.add(key);
          queue.push(cell);
        }
      }
      for (const pot of cave.world.pots.filter(pot => pot.healing === 32)) {
        expect(visited.has(caveTileKey(pot.x, pot.y))).toBe(false);
      }
    }
  });

  it.each(["range", "magic", "melee"] as const)("reveals a secret cache with %s attacks", heroClass => {
    const sim = openCave();
    sim.heroClass = heroClass;
    sim.enemies.length = 0;
    const wall = sim.caveRoom!.secrets[0];
    // Open the encounter gates up to this gallery to isolate the hidden wall.
    sim.cave!.index = sim.cave!.regions.findIndex(region => region.gateY > wall.y);
    sim.cave!.cleared = true;
    Object.assign(sim.hero, { x: wall.x - wall.direction * 12, y: wall.y });
    expect(sim.canWalkTo(wall.x, wall.y)).toBe(false);
    expect(sim.performAction()).toBe(true);
    expect(sim.canWalkTo(wall.x, wall.y)).toBe(false);
    sim.hero.attackCd = 0;
    expect(sim.performAction()).toBe(true);
    expect(sim.canWalkTo(wall.x, wall.y)).toBe(true);
    const cache = sim.caveRoom!.pots.find(pot => pot.healing === 32 && pot.y === wall.y)!;
    // The cache pot itself is solid until broken; the alcove round it is open.
    expect(sim.canWalkTo(cache.x, cache.y)).toBe(false);
    expect(sim.canWalkTo(cache.x - wall.direction * 9, cache.y)).toBe(true);
    expect(cache.broken).toBe(false);
  });

  it("keeps a nearer enemy behind solid rock out of tap targeting and melee cleaves", () => {
    const sim = openCave();
    sim.heroClass = "melee";
    sim.cave!.world.floor.delete(caveTileKey(12, 0));
    Object.assign(sim.hero, { x: 5, y: 6 });
    const [hidden, exposed] = sim.enemies;
    Object.assign(hidden, { x: 25, y: 6 });
    Object.assign(exposed, { x: 8, y: 32 });
    const hiddenHp = hidden.hp, exposedHp = exposed.hp;
    expect(sim.findActionTarget()).toMatchObject({ kind: "enemy", enemy: exposed });
    sim.raycast = () => ({ x: hidden.x, y: hidden.y });
    sim.down(110, 150);
    sim.up();
    expect(sim.hero.attackCd).toBe(0);
    sim.performAction(hidden.x, hidden.y);
    expect(hidden.hp).toBe(hiddenHp);
    expect(exposed.hp).toBeLessThan(exposedHp);
  });

  it("blocks shots and magic splash across a cave wall", () => {
    const sim = openCave();
    sim.heroClass = "magic";
    sim.cave!.world.floor.delete(caveTileKey(12, 0));
    Object.assign(sim.hero, { x: 5, y: 6 });
    const [hidden, exposed] = sim.enemies;
    Object.assign(hidden, { x: 25, y: 6, speed: 0 });
    Object.assign(exposed, { x: 5, y: 32, speed: 0 });
    const hiddenHp = hidden.hp, exposedHp = exposed.hp;
    sim.performAction(hidden.x, hidden.y);
    expect(sim.projectiles).toHaveLength(0);
    sim.hero.attackCd = 0;
    sim.performAction(exposed.x, exposed.y);
    sim.step();
    expect(exposed.hp).toBeLessThan(exposedHp);
    expect(hidden.hp).toBe(hiddenHp);
  });

  it("connects optional side wings and flanking tunnels cleanly for two-way exploration", () => {
    const sim = openCave();
    const cave = sim.cave!;
    const wing = cave.regions.find(r => r.role === "side_wing")!;
    expect(wing).toBeDefined();
    // Optional side wings are ungated and open for immediate exploration.
    const edgeToWing = cave.edges.find(e => e.to === cave.regions.indexOf(wing))!;
    expect(edgeToWing.gated).toBe(false);
    // Stepping into the side wing activates it and spawns its encounter.
    cave.cleared = true;
    sim.enemies.length = 0;
    const entryTile = cave.world.floor.has(caveTileKey(wing.x, wing.origin))
      ? { x: wing.x, y: wing.origin }
      : { x: wing.x + 60, y: wing.origin };
    Object.assign(sim.hero, { x: entryTile.x, y: entryTile.y, z: wing.level });
    sim.step();
    expect(cave.index).toBe(cave.regions.indexOf(wing));
    expect(sim.enemies.length).toBeGreaterThan(0);
  });

  it("requires the sluice to cross the flooded passage and exposes walkable stairs", () => {
    const sim = openCave();
    const cave = sim.cave!;
    const { sluice } = cave;
    sim.cave!.index = sluice.index;
    sim.cave!.cleared = true;
    sim.enemies.length = 0;
    const [step] = sluice.stairs;
    expect(sim.surfaceZ(step.x, step.y)).toBeLessThan(step.z);
    for (const s of sluice.stairs) {
      expect(sim.canWalkTo(s.x + 6, s.y + 6)).toBe(false);
    }
    tap(sim, sim.actionButtonRect());
    expect(sluice.drained).toBe(false);
    Object.assign(sim.hero, { x: sluice.x, y: sluice.y, z: cave.regions[sluice.index].level });
    tap(sim, sim.actionButtonRect());
    expect(sluice.drained).toBe(true);
    expect(sim.surfaceZ(step.x, step.y)).toBe(step.z);
    expect(sim.canWalkTo(step.x + 6, step.y + 6)).toBe(true);
    const spring = cave.springs.find(s => s.kind === "lake")!;
    const near = [...nearbyCaveScenery(cave.scenery.springs, spring.x, spring.y, 30)];
    expect(near).toContain(spring);
    spring.used = true;
    expect([...nearbyCaveScenery(cave.scenery.springs, spring.x, spring.y, 30)].find(s => s === spring)?.used).toBe(true);
  });

  it("steps down to the lake bed and heals at the water", () => {
    const sim = openCave();
    const lake = sim.cave!.springs.find(spring => spring.kind === "lake")!;
    const level = sim.caveBaseAt(lake.x, lake.y);
    expect(sim.surfaceZ(lake.x, lake.y) - level).toBeLessThan(0);
    // Dry bank south of the lake stays at chamber floor level
    expect(sim.surfaceZ(lake.x, lake.y - 90) - level).toBe(0);
    expect([...sim.caveRoom!.floor.values()].some(cell => cell.z - cell.base === -3)).toBe(true);
    Object.assign(sim.hero, { x: lake.x, y: lake.y, z: level - 8, hp: 45 });
    sim.step();
    expect(sim.hero.z).toBe(sim.surfaceZ(lake.x, lake.y));
    expect(sim.hero.hp).toBe(69);
  });

  it("keeps bats on this side of a closed cave gate when flying or hit", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("melee");
    Object.assign(sim.hero, sim.caveEntrance);
    expect(sim.enterCave()).toBe(true);
    const cave = sim.cave!;
    const region = cave.regions[cave.index];
    const gate = region.gateY - CAVE_TILE;
    const x = region.x + CAVE_TILE / 2;
    const y = gate - 1;
    expect(sim.canWalkTo(x, y)).toBe(true);
    expect(sim.canWalkTo(x, gate + 1)).toBe(false);
    // There is real floor on the other side of this gate.
    expect(cave.world.floor.has(caveTileKey(x, gate + 1))).toBe(true);
    const bat = sim.spawnWaveEnemy("bat");
    sim.enemies = [bat];
    Object.assign(bat, { x, y, z: sim.surfaceZ(x, y) + 18 });
    const combat = sim as unknown as { damageEnemy(e: typeof bat, damage: number, kx: number, ky: number): void };
    combat.damageEnemy(bat, 1, 0, 1);
    expect(bat.y).toBeLessThan(gate);
    // A flight aimed through the gate must respect the same collision as knockback.
    Object.assign(sim.hero, { x, y: gate + 40 });
    for (let i = 0; i < 12; i++) sim.step();
    expect(bat.y).toBeLessThan(gate);
    expect(cave.cleared).toBe(false);
  });

  it("lands a foe after an offscreen shrine collapse and routes it out of the pit", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("melee");
    sim.caveEntrance = sim.caveEntrances.find(p => p.x > 0 && p.y > 0) ?? null;
    Object.assign(sim.hero, sim.caveEntrance);
    expect(sim.enterCave()).toBe(true);
    const cave = sim.cave!;
    expect(cave.style.name).toBe("Buried Shrine");
    const collapse = cave.traps.find(trap => trap.kind === "collapse")!;
    cave.index = collapse.index;
    const cell = collapse.lane[collapse.drops.indexOf(Math.max(...collapse.drops))];
    const x = cell.x + CAVE_TILE / 2, y = cell.y + CAVE_TILE / 2;
    const foe = sim.spawnWaveEnemy("spitter");
    sim.enemies = [foe];
    Object.assign(foe, { x, y, z: cell.z, hp: 500, pinned: 2, attackCd: 200 });
    expect(Math.hypot(x - sim.hero.x, y - sim.hero.y)).toBeGreaterThan(250);
    collapse.state = "fuse";
    collapse.timer = 1;
    sim.step();
    expect(collapse.state).toBe("spent");
    expect(foe.z).toBeLessThan(cell.z);
    expect(foe.z).toBe(sim.surfaceZ(foe.x, foe.y));

    // Stand at the ramp's lip. A spitter would normally back away at this range.
    const ramp = collapse.lane[collapse.drops.indexOf(Math.min(...collapse.drops))];
    const rampDirection = Math.sign(ramp.x - cell.x);
    Object.assign(sim.hero, { x: ramp.x + CAVE_TILE / 2 + rampDirection * CAVE_TILE, y, z: cell.z });
    for (let t = 0; t < 120; t++) sim.step();
    expect(foe.z).toBeGreaterThanOrEqual(cell.z);
    expect(foe.hp).toBeGreaterThan(0);
  });

  it("clears a foe stuck below a cave floor but keeps one on the lowest surface", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("melee");
    Object.assign(sim.hero, sim.caveEntrance);
    expect(sim.enterCave()).toBe(true);
    const cave = sim.cave!;
    // A burrow is stationary, so its invalid Z cannot be repaired by the movement loop.
    const foe = sim.spawnWaveEnemy("brute");
    sim.enemies = [foe];
    const deck = [...cave.world.decks.values()][0];
    expect(deck).toBeDefined();
    const x = deck.x + CAVE_TILE / 2, y = deck.y + CAVE_TILE / 2;
    const floor = cave.world.floor.get(caveTileKey(x, y))!;
    Object.assign(foe, { x, y, z: floor.z, nest: { timer: 9999 } });
    for (let i = 0; i < 40; i++) sim.step();
    expect(sim.enemies).toContain(foe);
    expect(cave.cleared).toBe(false);

    foe.z = floor.z - 30;
    for (let i = 0; i < 20; i++) sim.step();
    expect(sim.enemies).toContain(foe);
    for (let i = 0; i < 20; i++) sim.step();
    expect(sim.enemies).toHaveLength(0);
    expect(cave.cleared).toBe(true);
    expect(sim.cavePathOpen).toBe(true);
  });

  it("freezes the surface on retreat and carries damage back without a reward", () => {
    const sim = openCave();
    const clock = sim.cycleTick;
    const fuel = sim.fire.fuel;
    for (let i = 0; i < 120; i++) sim.step();
    const hp = sim.hero.hp;
    tap(sim, sim.caveExitButtonRect());
    expect(sim.caveExitConfirm).toBe(true);
    tap(sim, sim.caveExitConfirmLayout().exit);
    expect(sim.cave).toBeNull();
    expect(sim.storyCard?.kind).toBe("left");
    expect(sim.relics).toEqual([]);
    expect(sim.cycleTick).toBe(clock);
    expect(sim.fire.fuel).toBe(fuel);
    expect(sim.hero.hp).toBe(hp);
    expect(sim.enterCave()).toBe(false);
    for (let tick = 0; tick < 40; tick++) sim.step();
    expect(sim.cycleTick).toBe(clock);
    tap(sim, { x: 10, y: 10, w: 1, h: 1 });
    expect(sim.storyCard).toBeNull();
    sim.step();
    expect(sim.cycleTick).toBe(clock + 1);
  });

  it("ignores B (Escape) in the cave and uses Menu (KeyG) to open Graphics + Exit Cavern", () => {
    const sim = openCave();
    const cave = sim.cave;
    expect(cave).not.toBeNull();

    // Pressing B (Escape) in the cave does not exit or open a menu.
    expect(sim.setKey("Escape", true)).toBe(true);
    sim.setKey("Escape", false);
    expect(sim.cave).toBe(cave);
    expect(sim.showSheet).toBe(false);
    expect(sim.caveExitConfirm).toBe(false);

    // Pressing Menu (KeyG) opens the menu on its SETTINGS page, with Exit Cavern at the bottom.
    sim.setKey("KeyG", true);
    sim.setKey("KeyG", false);
    expect(sim.showSheet).toBe(true);
    expect(sim.sheetTab).toBe("settings");
    expect(sim.sheetLayout().caveExit).not.toBeNull();

    // Pressing B (Escape) closes the menu and keeps the hero in the cave.
    sim.setKey("Escape", true);
    sim.setKey("Escape", false);
    expect(sim.showSheet).toBe(false);
    expect(sim.cave).toBe(cave);

    // Re-open Menu (KeyG), step Up from row 0? No, Up from 0 focuses tab bar; Up again? ArrowUp wraps only within rows,
    // so tapping the Exit Cavern row in SETTINGS retreats from the cave.
    sim.setKey("KeyG", true);
    sim.setKey("KeyG", false);
    tap(sim, sim.sheetLayout().caveExit!);
    expect(sim.showSheet).toBe(false);
    expect(sim.cave).toBeNull();
    expect(sim.storyCard?.kind).toBe("left");
  });

  it("opens caveExitConfirm on KeyG when hideGraphicsMenu is true", () => {
    const sim = openCave();
    Object.defineProperty(sim, "hideGraphicsMenu", { value: true });
    const cave = sim.cave;

    sim.setKey("KeyG", true);
    sim.setKey("KeyG", false);
    expect(sim.caveExitConfirm).toBe(true);
    expect(sim.caveExitFocus).toBe("stay");

    sim.setKey("ArrowRight", true);
    sim.setKey("ArrowRight", false);
    expect(sim.caveExitFocus).toBe("exit");
    sim.setKey("Space", true);
    sim.setKey("Space", false);
    expect(sim.caveExitConfirm).toBe(false);
    expect(sim.cave).toBeNull();
    expect(sim.storyCard?.kind).toBe("left");
    expect(cave).not.toBeNull();
  });

  it("dashes on B (Escape) with a 1.5s cooldown on both surface and cave", () => {
    const sim = new LittleFireSim({ width: 233, height: 320, controller: "gamepad" });
    sim.startGame("range");
    const startX = sim.hero.x;

    // Hold D and press B (Escape) to dash east and set 90-tick cooldown.
    sim.setKey("KeyD", true);
    expect(sim.setKey("Escape", true)).toBe(true);
    sim.setKey("Escape", false);
    sim.setKey("KeyD", false);
    expect(sim.hero.dashTimer).toBe(LittleFireSim.DASH_TICKS);
    expect(sim.hero.dashCd).toBe(LittleFireSim.DASH_COOLDOWN);

    // Pressing B again during cooldown does not re-trigger dash.
    for (let i = 0; i < LittleFireSim.DASH_TICKS; i++) sim.step();
    expect(sim.hero.x).toBeGreaterThan(startX + 30);
    expect(sim.hero.dashTimer).toBe(0);
    expect(sim.hero.dashCd).toBe(LittleFireSim.DASH_COOLDOWN - LittleFireSim.DASH_TICKS);
    expect(sim.dashHero()).toBe(false);

    // Wait out the remaining cooldown, then dash works again.
    for (let i = 0; i < LittleFireSim.DASH_COOLDOWN - LittleFireSim.DASH_TICKS; i++) sim.step();
    expect(sim.hero.dashCd).toBe(0);

    // Also works in the cave without exiting.
    const caveSim = openCave();
    caveSim.setControllerConnected("gamepad");
    const caveStartY = caveSim.hero.y;
    caveSim.setKey("KeyW", true);
    expect(caveSim.setKey("Escape", true)).toBe(true);
    caveSim.setKey("Escape", false);
    caveSim.setKey("KeyW", false);
    expect(caveSim.cave).not.toBeNull();
    expect(caveSim.hero.dashTimer).toBe(LittleFireSim.DASH_TICKS);
    for (let i = 0; i < LittleFireSim.DASH_TICKS; i++) caveSim.step();
    expect(caveSim.hero.y).toBeGreaterThan(caveStartY + 20);
  });

  it("dashes the way of a quick swipe, and still steers with a slow drag or a short one", () => {
    const swipe = (sim: LittleFireSim, dx: number, dy: number, ticks: number) => {
      sim.hero.dashCd = sim.hero.dashTimer = 0;
      sim.down(116, 170);
      for (let i = 1; i <= ticks; i++) { sim.move(116 + dx * i / ticks, 170 + dy * i / ticks); sim.step(); }
      sim.up();
      return sim.hero.dashTimer > 0;
    };
    const sim = new LittleFireSim({ width: 233, height: 320, inputMode: "touch" });
    sim.startGame("melee");
    for (const place of [sim, openCave()]) {
      expect(swipe(place, 40, 0, 6)).toBe(true);
      expect(place.hero.dashVx).toBeGreaterThan(6);
      // Up the screen is away from the camera.
      expect(swipe(place, 0, -40, 6)).toBe(true);
      expect(place.hero.dashVy).toBeGreaterThan(6);
      expect(place.dragOrigin).toBeNull();
      expect(swipe(place, 40, 0, 30)).toBe(false);
      expect(swipe(place, 12, 0, 6)).toBe(false);
    }
    // Not again before the dash is ready, and never from under a panel.
    sim.hero.dashCd = 40;
    sim.down(116, 170); sim.move(160, 170); sim.up();
    expect(sim.hero.dashTimer).toBe(0);
    sim.showSheet = true;
    expect(swipe(sim, 40, 0, 6)).toBe(false);
  });

  it("routes a room with no onward edge back to the other end of its incoming edge", () => {
    let checked = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const built = buildCave(seed * 997, seed % 4);
      const last = built.regions.length - 1;
      for (let i = 1; i < last; i++) {
        const hasOnward = built.edges.some(e => e.from === i && !e.shortcut);
        const incoming = built.edges.find(e => e.to === i && !e.shortcut);
        if (hasOnward || !incoming) continue;
        expect(caveTravelRegion({ ...built, index: i }), `seed ${seed} room ${i}`).toBe(incoming.from);
        checked++;
      }
    }
    expect(checked, "found rooms with only an incoming edge").toBeGreaterThan(0);
  });

  it("walks through the connected cavern and clears its guardian with real attacks and claims one reward", () => {
    const sim = openCave();
    const clock = sim.cycleTick;
    const world = sim.caveRoom!;
    const pot = world.pots[0];
    pot.broken = true;
    // This scripted walker never dodges a telegraph, so it needs the health to
    // trade blows through tougher cavern foes, keybearers and the guardian's longer fight.
    sim.hero.maxHp = sim.hero.hp = 1100;
    expect(sim.canWalkTo(0, sim.cave!.regions[0].gateY)).toBe(false);
    expect(sim.chooseCaveReward(0)).toBe(false);
    for (let stepIdx = 0; stepIdx < sim.cave!.regions.length * 2 && !sim.caveChestOpen; stepIdx++) {
      const index = sim.cave!.index;
      const room = sim.caveRoom!;
      const region = sim.cave!.regions[index];
      for (let frame = 0; frame < 2600 && !sim.cave?.cleared && sim.state === "play"; frame++) {
        const inRoom = (e: (typeof sim.enemies)[number]) => e.hp > 0 && (e.isBoss || e.nest || (
          Math.abs(e.z - region.level) <= 12
          && Math.abs(e.x - region.x) < region.width + 60
          && Math.abs(e.y - region.origin) < region.depth + 60
        ));
        const foe = sim.enemies.find(e => e.kind === "shaman" && inRoom(e)) ?? sim.enemies.find(inRoom);
        if (foe) {
          const dx = foe.x - sim.hero.x, dy = foe.y - sim.hero.y;
          const distance = Math.hypot(dx, dy) || 1;
          const blocked = !sim["stageSystem"].lineIsClear(sim.hero.x, sim.hero.y, foe.x, foe.y);
          const maxDist = foe.kind === "shaman" ? 42 : sim.heroAttackRange * 0.88;
          const direction = blocked || distance > maxDist ? 1 : distance < 55 && foe.kind !== "shaman" ? -1 : 0;
          sim.moveTarget = direction > 0 ? { x: foe.x, y: foe.y } : {
            x: Math.max(-room.halfWidth, Math.min(room.halfWidth, sim.hero.x + 22 * direction * dx / distance)),
            y: Math.max(-room.halfLength, Math.min(room.halfLength, sim.hero.y + 22 * direction * dy / distance)),
          };
        } else if (Math.hypot(sim.hero.x - region.x, sim.hero.y - region.origin) > 60) {
          sim.moveTarget = { x: region.x, y: region.origin };
        }
        sim.step();
      }
      expect(
        sim.cave?.cleared,
        `room ${index} hero=(${Math.round(sim.hero.x)},${Math.round(sim.hero.y)},${Math.round(sim.hero.z)}) reg=(${region.x},${region.origin},${region.level}) foes=${JSON.stringify(sim.enemies.filter(e => e.hp > 0).map(e => ({ k: e.kind, x: Math.round(e.x), y: Math.round(e.y), z: Math.round(e.z), hp: e.hp })))}`,
      ).toBe(true);
      for (let frame = 0; frame < 3600 && !sim.caveChestOpen && sim.cave!.index === index; frame++) {
        if (sim.canDrainCaveLake || sim.nearbyGateLever || sim.nearbyCaveDrop) sim.performAction();
        sim.moveTarget = caveTravelTarget(sim);
        const beforeX = sim.hero.x, beforeY = sim.hero.y;
        sim.step();
        if (!sim["caveMode"].dropHop) {
          expect(
            Math.hypot(sim.hero.x - beforeX, sim.hero.y - beforeY),
            `jumped in room ${index} hp=${Math.round(sim.hero.hp)} cave=${sim.cave?.index ?? "null"} state=${sim.state} from=(${Math.round(beforeX)},${Math.round(beforeY)}) to=(${Math.round(sim.hero.x)},${Math.round(sim.hero.y)})`,
          ).toBeLessThan(6);
        }
      }
      const ward = sim.cave!.wards[index];
      if (ward) expect(ward.lit).toBe(true);
      expect(sim.caveRoom).toBe(room);
      expect(sim.caveRoom!.pots[0]).toBe(pot);
      expect(pot.broken).toBe(true);
    }
    expect(
      sim.caveChestOpen,
      `stuck at room ${sim.cave?.index}/${sim.cave?.regions.length} (${sim.cave?.regions[sim.cave.index]?.name}) hero=(${Math.round(sim.hero.x)},${Math.round(sim.hero.y)},${Math.round(sim.hero.z)}) target=${JSON.stringify(caveTravelTarget(sim))} chest=${JSON.stringify(sim.cave?.chest)}`,
    ).toBe(true);
    const offered = sim.chestOffer[0];
    tap(sim, sim.caveRewardRects()[0]);
    expect(sim.relics).toEqual([{ id: offered, level: 1 }]);
    expect(sim.chooseCaveReward(1)).toBe(false);
    expect(sim.cave).toBeNull();
    expect(sim.cycleTick).toBe(clock);
  }, 30_000);
});

describe("Stride and cavern balance", () => {
  it("gives each boot tier less stride than the last and caps the total, lower underground", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("range");
    const stride = (tiers: number) => {
      sim.upgrades.boots = tiers;
      return sim.heroSpeedMult;
    };
    const steps = [1, 2, 3, 4, 5].map(tier => stride(tier) - stride(tier - 1));
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeLessThan(steps[i - 1]);
    expect(stride(3)).toBeCloseTo(1.24);

    sim.upgrades.boots = 5;
    sim.boons.waystone = 3;
    expect(sim.heroSpeedMult).toBeCloseTo(1.43);
    sim.armor = "trailcoat";
    expect(sim.heroSpeedMult).toBe(HERO_SPEED_CAP);
    sim.cave = {} as NonNullable<typeof sim.cave>;
    expect(sim.heroSpeedMult).toBe(CAVE_SPEED_CAP);
    sim.cave = null;
  });

  it("fills cavern chambers with more foes on later days", () => {
    const foes = (day: number) => planCaveEncounter(null, 0, () => 0.99, day).foes.length;
    expect(foes(2)).toBe(foes(1));
    expect(foes(5)).toBe(foes(1) + 2);
  });
});
