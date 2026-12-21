import { describe, expect, it } from "vitest";
import type { LittleFireSave, ValhallaRecord } from "./save";
import { LittleFireSim } from "./sim";
import { BRIDGE_LEN, bridgePoint, deckZ, HEIMDALL_Y, HOLES, onBridge, POSTS, postSpot, REALM_X, SPANS } from "./bifrost";
import {
  CATCH_COST, compass, EMBER_DRAIN, EMBER_TITHE, emberLight, giftTier, HEARTH_KEEP, POST_COST, ROOT_DAY, SHARD_FUEL,
} from "./systems/realm";

const SIZE = { width: 233, height: 320 };

/** A run on the morning the root opens, with the hero at it and a full hearth. */
function atRoot(day = ROOT_DAY) {
  const sim = new LittleFireSim(SIZE);
  sim.startGame("melee");
  sim.day = day;
  const root = sim.realmSystem.root!;
  expect(root).toBeTruthy();
  Object.assign(sim.hero, { x: root.x, y: root.y - 20 });
  sim.fire.fuel = 90;
  return sim;
}

function climbed() {
  const sim = atRoot();
  expect(sim.climbWorldTree()).toBe(true);
  return sim;
}

describe("The Bifröst layout", () => {
  it("runs from the branch to Heimdall far off the valley's map", () => {
    expect(bridgePoint(0).x).toBeGreaterThan(REALM_X - 100);
    expect(HEIMDALL_Y).toBeLessThan(BRIDGE_LEN);
    expect(SPANS.map(s => s.index)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(POSTS).toHaveLength(5);
  });

  it("leaves a strip to walk past every hole", () => {
    for (const hole of HOLES) {
      const y = (hole.y0 + hole.y1) / 2;
      const free = [-14, -10, -6, 0, 6, 10, 14].some(lat => lat < hole.lo || lat > hole.hi);
      expect(free, `hole at ${y}`).toBe(true);
    }
  });

  it("walls off the sides but not the holes", () => {
    const p = bridgePoint(410);
    expect(onBridge(p.x, p.y)).toBe(true);
    expect(onBridge(p.x + 60, p.y)).toBe(false);
    expect(deckZ(1000)).toBeGreaterThan(deckZ(100));
  });
});

describe("The World Tree's root", () => {
  it("is placed with every world and opens at dawn of Act II", () => {
    const sim = atRoot(ROOT_DAY - 1);
    expect(sim.nearRoot).toBe(false);
    sim.day = ROOT_DAY;
    expect(sim.nearRoot).toBe(true);
    expect(sim.canClimb).toBe(true);
  });

  it("asks the hearth for an ember only when it can keep its share", () => {
    const sim = atRoot();
    sim.fire.fuel = EMBER_TITHE + HEARTH_KEEP - 1;
    expect(sim.canClimb).toBe(false);
    expect(sim.realmSystem.climbBlocked).toBe("hearth");
    expect(sim.climbWorldTree()).toBe(false);
  });

  it("is closed at night", () => {
    const sim = atRoot();
    sim.phase = "night";
    expect(sim.nearRoot).toBe(false);
  });

  it("shares the day's one expedition with the cavern", () => {
    const sim = climbed();
    expect(sim.realmSystem.interact()).toBe(true);
    expect(sim.realm).toBeNull();
    expect(sim.canClimb).toBe(false);
    expect(sim.realmSystem.climbBlocked).toBe("used");
    expect(sim.canEnterCave).toBe(false);
  });
});

describe("The fire rule on the bridge", () => {
  it("takes the tithe and holds the valley still while the hero is up the tree", () => {
    const sim = atRoot();
    const before = sim.fire.fuel;
    expect(sim.climbWorldTree()).toBe(true);
    expect(sim.fire.fuel).toBe(before - EMBER_TITHE);
    expect(sim.realm!.ember).toBe(EMBER_TITHE);
    const tick = sim.cycleTick, fuel = sim.fire.fuel;
    for (let i = 0; i < 300; i++) sim.step();
    expect(sim.cycleTick).toBe(tick);
    expect(sim.fire.fuel).toBe(fuel);
    expect(sim.realm!.ember).toBeCloseTo(EMBER_TITHE - 300 * EMBER_DRAIN, 5);
  });

  it("walks the bridge with the movement keys", () => {
    const sim = climbed();
    const y = sim.hero.y;
    sim.setKey("KeyW", true);
    for (let i = 0; i < 60; i++) sim.step();
    expect(sim.hero.y).toBeGreaterThan(y + 30);
    expect(sim.hero.z).toBeCloseTo(deckZ(sim.hero.y));
  });

  it("sends the hero home to a hearth that only lost the tithe when the ember dies", () => {
    const sim = climbed();
    const hearth = sim.fire.fuel;
    sim.realm!.ember = EMBER_DRAIN / 2;
    sim.step();
    expect(sim.realm).toBeNull();
    expect(sim.state).toBe("play");
    expect(sim.fire.fuel).toBe(hearth);
    expect(sim.storyCard?.title).toBe("THE EMBER WENT OUT");
    expect(Math.hypot(sim.hero.x - sim.fire.x, sim.hero.y - sim.fire.y)).toBeLessThan(40);
  });

  it("catches a step into a hole at the last post, for some of the ember", () => {
    const sim = climbed();
    const r = sim.realm!;
    r.safeY = POSTS[0];
    const hole = HOLES[0];
    const y = (hole.y0 + hole.y1) / 2;
    const p = bridgePoint(y);
    Object.assign(sim.hero, { x: p.x - 8, y, z: p.z });
    const ember = r.ember;
    sim.step();
    expect(r.catchT).toBeGreaterThan(0);
    expect(r.ember).toBeLessThan(ember - CATCH_COST + 0.01);
    for (let i = 0; i < 60; i++) sim.step();
    expect(r.catchT).toBe(0);
    expect(Math.abs(sim.hero.y - POSTS[0])).toBeLessThan(20);
  });

  it("lights a rune post for part of the ember, and its warmth holds the ember", () => {
    const sim = climbed();
    const r = sim.realm!;
    const spot = postSpot(0);
    Object.assign(sim.hero, { x: spot.x + 14, y: spot.y, z: spot.z });
    expect(sim.realmSystem.canLightPost).toBe(true);
    const ember = r.ember;
    expect(sim.realmSystem.interact()).toBe(true);
    expect(r.ember).toBeCloseTo(ember - POST_COST);
    expect(sim.realmSystem.litPosts[0]).toBe(true);
    const held = r.ember;
    for (let i = 0; i < 120; i++) sim.step();
    expect(r.ember).toBeCloseTo(held);
  });

  it("raises snuffers that drink the ember until they are struck down", () => {
    const sim = climbed();
    const r = sim.realm!;
    const p = bridgePoint(SPANS[3].from + 10);
    Object.assign(sim.hero, { x: p.x, y: p.y, z: p.z });
    sim.step();
    expect(sim.enemies.length).toBe(SPANS[3].snuffers);
    const e = sim.enemies[0];
    Object.assign(e, { x: sim.hero.x + 3, y: sim.hero.y + 3 });
    // Keep the hero's blows out of it, to watch it drink.
    sim.hero.attackCd = 9999;
    const ember = r.ember;
    for (let i = 0; i < 60; i++) sim.step();
    expect(r.ember).toBeLessThan(ember - 0.9);
    sim.hero.attackCd = 0;
    for (let i = 0; i < 400 && sim.enemies.some(o => o.hp > 0 && Math.hypot(o.x - sim.hero.x, o.y - sim.hero.y) < 30); i++) sim.step();
    expect(sim.enemies.filter(o => Math.hypot(o.x - sim.hero.x, o.y - sim.hero.y) < 30)).toHaveLength(0);
  });

  it("brings the rest of the ember home from Heimdall, with his gifts", () => {
    const sim = atRoot();
    sim.fire.fuel = 56;
    expect(sim.climbWorldTree()).toBe(true);
    const hearth = sim.fire.fuel;
    const r = sim.realm!;
    r.ember = 14;
    const p = bridgePoint(HEIMDALL_Y - 20);
    Object.assign(sim.hero, { x: p.x, y: p.y, z: p.z });
    sim.step();
    expect(sim.realm).toBeNull();
    expect(sim.storyCard?.title).toBe("HEIMDALL'S GATE");
    expect(sim.realmSystem.gift).toMatchObject({ day: ROOT_DAY, tier: 3 });
    expect(sim.fire.fuel).toBeCloseTo(hearth + 14 + SHARD_FUEL);
    expect(sim.realmSystem.hornTonight).toBe(true);
    expect(sim.realmSystem.raidBearing()).not.toBeNull();
  });
});

describe("Heimdall's judgement", () => {
  it("weighs the ember and the posts lit", () => {
    expect(giftTier(2, 0)).toBe(1);
    expect(giftTier(7, 0)).toBe(2);
    expect(giftTier(12, 0)).toBe(3);
    expect(giftTier(2, 3)).toBe(2);
    expect(giftTier(12, 5)).toBe(3);
  });

  it("names the compass point a bearing comes from", () => {
    expect(compass(0)).toBe("E");
    expect(compass(Math.PI / 2)).toBe("N");
    expect(compass(Math.PI)).toBe("W");
    expect(compass(-Math.PI / 4)).toBe("SE");
  });

  it("glows brighter with more fuel", () => {
    expect(emberLight(0)).toBe(0);
    expect(emberLight(20)).toBeGreaterThan(emberLight(5));
  });
});

describe("Saved climbs", () => {
  it("keeps lit posts and tonight's gift across a reload, and never saves mid-climb", () => {
    let saved: LittleFireSave | null = null;
    const write = (s: LittleFireSave | ValhallaRecord | null) => {
      saved = s && "kind" in s && s.kind !== "record" ? JSON.parse(JSON.stringify(s)) as LittleFireSave : saved;
      return true;
    };
    const sim = climbed();
    // Whatever the run saved before the climb goes first; nothing is saved during it.
    sim.persist(write);
    saved = null;
    sim.suspend();
    sim.persist(write);
    expect(saved).toBeNull();
    const spot = postSpot(1);
    Object.assign(sim.hero, { x: spot.x + 14, y: spot.y, z: spot.z });
    expect(sim.realmSystem.interact()).toBe(true);
    sim.realm!.ember = 0;
    sim.step();
    for (let i = 0; i < 40; i++) sim.step();
    expect(sim.dismissStoryCard()).toBe(true);
    sim.suspend();
    sim.persist(write);
    expect(saved!.realm?.litPosts).toEqual([1]);
    const back = new LittleFireSim({ ...SIZE, save: saved! });
    expect(back.continueRun()).toBe(true);
    expect(back.realmSystem.litPosts[1]).toBe(true);
    expect(back.realmSystem.root).toEqual(sim.realmSystem.root);
  });
});
