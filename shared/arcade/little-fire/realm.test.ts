import { playRealm } from "./realm-playthrough";
import { describe, expect, it } from "vitest";
import type { LittleFireSave, ValhallaRecord } from "./save";
import { LittleFireSim } from "./sim";
import {
  branchSpot, BRIDGE_LEN, bridgePoint, deckZ, DREAM, DREAM_DOOR, HEIMDALL_Y, HOLES, inDreamCamp, bTrail, onBridge, POSTS,
  postSpot, RATATOSKR, REALM_BRANCHES, REALM_X, SPANS,
} from "./bifrost";
import {
  HOT_SPRINGS, HVERGELMIR_Y, hvergelmirSpot, inSpring, nCenterX, nFloorZ, NIFLHEIM_X, nTrail, onNiflheim, springSpot,
} from "./niflheim";
import { GIANTS, giantSpot, HALL_Y, hallSpot, jCenterX, jFloorZ, JOTUNHEIM_X, jTrail, onJotunheim } from "./jotunheim";
import { FORGES, forgeSpot, GATES_Y, sTrail, onSvartalfheim, sCenterX, SMITH_Y, smithSpot, SVARTALFHEIM_X } from "./svartalfheim";
import { LAVA_VENTS, mCenterX, MUSPELHEIM_X, nearVent, mTrail, onMuspelheim, SURTR_Y, surtrSpot, ventSpot } from "./muspelheim";
import { hCenterX, HEL_Y, HELHEIM_X, helSpot, hTrail, onHelheim } from "./helheim";
import { OATH_BY_ID } from "./oaths";
import {
  CATCH_COST, compass, EMBER_DRAIN, EMBER_MAX, EMBER_STEP, emberLight, GIANT_SLAM_COST, GIANT_SLAM_WARN,
  giftTier, HEARTH_KEEP, HEARTHSTONE_MAX_FUEL, HELHEIM_DAY, JOTUNHEIM_DAY, MUSPEL_GAIN, MUSPELHEIM_DAY, NIFLHEIM_DAY,
  NIFLHEIM_DRAIN, POST_COST, ROOT_DAY, SHARD_FUEL, SHUTTER_DRAIN_MULT, SHUTTER_LIGHT, SVARTALFHEIM_DAY,
  VENT_SPARK_COST,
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

/** Into the tree: the dream camp, with an empty lantern. */
function inCamp(fuel = 90) {
  const sim = atRoot();
  sim.fire.fuel = fuel;
  expect(sim.climbWorldTree()).toBe(true);
  return sim;
}

/** Take `takes` embers at the reflected hearth. */
function takeEmbers(sim: LittleFireSim, takes: number) {
  Object.assign(sim.hero, { x: DREAM.x - 20, y: DREAM.y, z: 0 });
  for (let i = 0; i < takes; i++) expect(sim.realmSystem.interact()).toBe(true);
}

/** Out on the bridge with two embers (20 fuel) in the lantern: the first step has been taken. */
function climbed(fuel = 90) {
  const sim = inCamp(fuel);
  takeEmbers(sim, 2);
  const p = bridgePoint(30);
  Object.assign(sim.hero, { x: p.x, y: p.y, z: p.z });
  sim.step();
  expect(sim.realm!.crossed).toBe(true);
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

  it("lets the hero in for free, whatever the hearth holds", () => {
    const sim = atRoot();
    sim.fire.fuel = 12;
    expect(sim.canClimb).toBe(true);
    expect(sim.climbWorldTree()).toBe(true);
    expect(sim.fire.fuel).toBe(12);
    expect(sim.realm!.ember).toBe(0);
    expect(sim.realmSystem.inCamp).toBe(true);
    expect(inDreamCamp(sim.hero.x, sim.hero.y)).toBe(true);
    expect(sim.hasAttemptedCave).toBe(false);
  });

  it("is closed at night", () => {
    const sim = atRoot();
    sim.phase = "night";
    expect(sim.nearRoot).toBe(false);
  });

  it("shares the day's one expedition with the cavern, spent on the first step onto the bridge", () => {
    const sim = climbed();
    expect(sim.hasAttemptedCave).toBe(true);
    Object.assign(sim.hero, { x: DREAM_DOOR.x + 10, y: DREAM_DOOR.y, z: 0 });
    expect(sim.realmSystem.atDoor).toBe(true);
    expect(sim.realmSystem.interact()).toBe(true);
    expect(sim.realm).toBeNull();
    expect(sim.canClimb).toBe(false);
    expect(sim.realmSystem.climbBlocked).toBe("used");
    expect(sim.canEnterCave).toBe(false);
  });
});

describe("The dream camp at the roots", () => {
  it("takes the ember from the reflected hearth, a share at a time", () => {
    const sim = inCamp(90);
    takeEmbers(sim, 3);
    expect(sim.realm!.ember).toBe(EMBER_MAX);
    expect(sim.fire.fuel).toBe(90 - EMBER_MAX);
    expect(sim.realmSystem.takeBlocked).toBe("full");
    expect(sim.realmSystem.interact()).toBe(false);
  });

  it("never leaves the real hearth under its keep", () => {
    const sim = inCamp(HEARTH_KEEP + EMBER_STEP + 4);
    takeEmbers(sim, 1);
    expect(sim.realmSystem.takeBlocked).toBe("hearth");
    expect(sim.realmSystem.canTakeEmber).toBe(false);
    expect(sim.fire.fuel).toBe(HEARTH_KEEP + 4);
  });

  it("holds the hero back at the branch's end until the lantern is lit", () => {
    const sim = inCamp();
    const p = bridgePoint(-14);
    Object.assign(sim.hero, { x: p.x, y: p.y, z: 0 });
    expect(sim.realmSystem.needsEmber).toBe(true);
    sim.setKey("KeyW", true);
    for (let i = 0; i < 60; i++) sim.step();
    expect(sim.hero.y).toBeLessThan(0);
    expect(sim.realm!.crossed).toBe(false);
    sim.setKey("KeyW", false);
    takeEmbers(sim, 1);
    Object.assign(sim.hero, { x: p.x, y: p.y, z: 0 });
    sim.setKey("KeyW", true);
    for (let i = 0; i < 60; i++) sim.step();
    expect(sim.hero.y).toBeGreaterThan(0);
    expect(sim.realm!.crossed).toBe(true);
    expect(sim.hasAttemptedCave).toBe(true);
  });

  it("walks back out the doorway with the ember returned and the day's expedition unspent", () => {
    const sim = inCamp(90);
    takeEmbers(sim, 2);
    for (let i = 0; i < 300; i++) sim.step();
    // Nothing burns in the camp.
    expect(sim.realm!.ember).toBe(2 * EMBER_STEP);
    Object.assign(sim.hero, { x: DREAM_DOOR.x + 10, y: DREAM_DOOR.y, z: 0 });
    expect(sim.realmSystem.interact()).toBe(true);
    expect(sim.realm).toBeNull();
    expect(sim.fire.fuel).toBe(90);
    const root = sim.realmSystem.root!;
    expect(Math.hypot(sim.hero.x - root.x, sim.hero.y - root.y)).toBeLessThan(40);
    expect(sim.canClimb).toBe(true);
  });
});

describe("The fire rule on the bridge", () => {
  it("burns the ember on the bridge and holds the valley still while the hero is in the tree", () => {
    const sim = climbed(90);
    expect(sim.fire.fuel).toBe(90 - 2 * EMBER_STEP);
    const tick = sim.cycleTick, fuel = sim.fire.fuel, ember = sim.realm!.ember;
    for (let i = 0; i < 300; i++) sim.step();
    expect(sim.cycleTick).toBe(tick);
    expect(sim.fire.fuel).toBe(fuel);
    expect(sim.realm!.ember).toBeCloseTo(ember - 300 * EMBER_DRAIN, 5);
  });

  it("walks the bridge with the movement keys", () => {
    const sim = climbed();
    const y = sim.hero.y;
    sim.setKey("KeyW", true);
    for (let i = 0; i < 60; i++) sim.step();
    expect(sim.hero.y).toBeGreaterThan(y + 30);
    expect(sim.hero.z).toBeCloseTo(deckZ(sim.hero.y));
  });

  it("sends the hero home to a hearth that only lost the ember taken when it dies", () => {
    const sim = climbed();
    const hearth = sim.fire.fuel;
    sim.realm!.ember = EMBER_DRAIN / 2;
    sim.step();
    expect(sim.realm).toBeNull();
    expect(sim.state).toBe("play");
    expect(sim.fire.fuel).toBe(hearth);
    expect(sim.storyCard?.title).toBe("THE EMBER WENT OUT");
    expect(sim.storyCard?.costs?.[0]).toBe(`THE HEARTH GAVE ${2 * EMBER_STEP} TO THE LANTERN`);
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
    const sim = climbed(56);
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

  it("persists Ratatoskr talk count and last trip outcome", () => {
    let saved: LittleFireSave | null = null;
    const write = (s: LittleFireSave | ValhallaRecord | null) => {
      saved = s && "kind" in s && s.kind !== "record" ? JSON.parse(JSON.stringify(s)) as LittleFireSave : saved;
      return true;
    };
    const sim = climbed();
    Object.assign(sim.hero, { x: RATATOSKR.x, y: RATATOSKR.y - 10 });
    expect(sim.realmSystem.talkToRatatoskr()).toBe(true);
    for (let i = 0; i < 35; i++) sim.step();
    expect(sim.dismissStoryCard()).toBe(true);
    // Complete a crossing with 3 ember left.
    sim.realm!.ember = 3;
    const p = bridgePoint(HEIMDALL_Y - 20);
    Object.assign(sim.hero, { x: p.x, y: p.y, z: p.z });
    sim.step();
    for (let i = 0; i < 40; i++) sim.step();
    expect(sim.dismissStoryCard()).toBe(true);
    sim.suspend();
    sim.persist(write);
    expect(saved!.realm?.ratatoskrTalked).toBe(1);
    expect(saved!.realm?.lastTrip).toMatchObject({ outcome: "heimdall", day: ROOT_DAY });
    const back = new LittleFireSim({ ...SIZE, save: saved! });
    expect(back.continueRun()).toBe(true);
    expect(back.realmSystem.ratatoskrTalked).toBe(1);
    expect(back.realmSystem.lastTrip?.outcome).toBe("heimdall");
  });
});

describe("The dream camp hub and Ratatoskr", () => {
  it("lists five distinct branches along the northern rim", () => {
    expect(REALM_BRANCHES.map(b => b.id)).toEqual(["muspelheim", "niflheim", "bifrost", "jotunheim", "svartalfheim"]);
    expect(REALM_BRANCHES.filter(b => b.built).map(b => b.id)).toEqual(["muspelheim", "niflheim", "bifrost", "jotunheim", "svartalfheim"]);
    for (const b of REALM_BRANCHES) {
      const p = branchSpot(b);
      expect(inDreamCamp(p.x, p.y)).toBe(true);
    }
  });

  it("opens Ratatoskr's card naming open branches and reacting to the last trip", () => {
    const sim = atRoot(ROOT_DAY);
    sim.realmSystem.climb();
    Object.assign(sim.hero, { x: RATATOSKR.x, y: RATATOSKR.y - 10 });
    expect(sim.realmSystem.atRatatoskr).toBe(true);
    expect(sim.realmSystem.interact()).toBe(true);
    expect(sim.storyCard?.title).toBe("RATATOSKR");
    expect(sim.storyCard?.costs.some(c => c.includes("BIFROST · OPEN TODAY"))).toBe(true);
    expect(sim.storyCard?.costs.some(c => c.includes("NIFLHEIM · OPENS IN ACT II"))).toBe(true);
    sim.dismissStoryCard();

    sim.realmSystem.lastTrip = { outcome: "fell", emberLeft: 0, day: ROOT_DAY };
    expect(sim.realmSystem.ratatoskrCard().lines[0]).toContain("SPARK");
    sim.realmSystem.lastTrip = { outcome: "heimdall", emberLeft: 3, day: ROOT_DAY };
    expect(sim.realmSystem.ratatoskrCard().lines[0]).toContain("3 FIRE");
  });

  it("detects when standing at a northern realm branch", () => {
    const sim = atRoot(ROOT_DAY);
    sim.realmSystem.climb();
    const musp = REALM_BRANCHES.find(b => b.id === "muspelheim")!;
    const p = branchSpot(musp);
    Object.assign(sim.hero, { x: p.x, y: p.y });
    expect(sim.realmSystem.atMuspelheimBranch).toBe(true);
  });

  it("emits Ratatoskr gossip on the dawn ticker from day 4 onward", () => {
    const sim = atRoot(ROOT_DAY - 1);
    expect(sim.realmSystem.dawnGossip()).toBeNull();
    sim.day = ROOT_DAY;
    expect(sim.realmSystem.dawnGossip()).toBeTruthy();
    sim.realmSystem.lastTrip = { outcome: "heimdall", emberLeft: 3, day: ROOT_DAY };
    sim.day = ROOT_DAY + 1;
    expect(sim.realmSystem.dawnGossip()).toContain("3 FIRE");
  });
});

describe("Niflheim, the frost mists", () => {
  it("sits far off the valley and marks hot springs as warm", () => {
    expect(NIFLHEIM_X).toBeGreaterThan(50000);
    expect(onNiflheim(nCenterX(100), 100)).toBe(true);
    expect(onNiflheim(nCenterX(100) + 200, 100)).toBe(false);
    const sp = springSpot(HOT_SPRINGS[0]);
    expect(inSpring(sp.x, sp.y)).toBe(true);
    const hv = hvergelmirSpot();
    expect(inSpring(hv.x, hv.y)).toBe(true);
  });

  it("opens on day 5, drains the ember twice as fast in the cold, and warms in hot springs", () => {
    const sim = atRoot(NIFLHEIM_DAY - 1);
    sim.fire.fuel = 80;
    sim.realmSystem.climb();
    Object.assign(sim.hero, { x: DREAM.x, y: DREAM.y });
    sim.realmSystem.takeEmber();
    sim.realmSystem.takeEmber();
    expect(sim.realmSystem.niflheimBlocked).toBe("locked");

    sim.day = NIFLHEIM_DAY;
    const branch = branchSpot(REALM_BRANCHES.find(b => b.id === "niflheim")!);
    Object.assign(sim.hero, { x: branch.x, y: branch.y });
    expect(sim.realmSystem.atNiflheimBranch).toBe(true);
    expect(sim.realmSystem.enterNiflheim()).toBe(true);
    expect(sim.realm?.kind).toBe("niflheim");
    expect(sim.hasAttemptedCave).toBe(true);

    const before = sim.realm!.ember;
    for (let i = 0; i < 60; i++) sim.step();
    expect(before - sim.realm!.ember).toBeCloseTo(NIFLHEIM_DRAIN * 60, 1);

    // Standing inside a hot spring stops cold drain.
    const sp = springSpot(HOT_SPRINGS[0]);
    Object.assign(sim.hero, { x: sp.x, y: sp.y, z: sp.z });
    const warmStart = sim.realm!.ember;
    for (let i = 0; i < 30; i++) sim.step();
    expect(sim.realm!.ember).toBeCloseTo(warmStart, 3);
  });

  it("grants Rime Resin and returns remaining ember when reaching Hvergelmir", () => {
    const sim = atRoot(NIFLHEIM_DAY);
    sim.fire.fuel = 80;
    sim.realmSystem.climb();
    Object.assign(sim.hero, { x: DREAM.x, y: DREAM.y });
    sim.realmSystem.takeEmber();
    sim.realmSystem.takeEmber();
    expect(sim.realmSystem.enterNiflheim()).toBe(true);
    const hearth = sim.fire.fuel;
    sim.realm!.ember = 11;
    Object.assign(sim.hero, { x: nCenterX(HVERGELMIR_Y), y: HVERGELMIR_Y - 12, z: nFloorZ(HVERGELMIR_Y) });
    sim.step();
    expect(sim.realm).toBeNull();
    expect(sim.storyCard?.title).toBe("HVERGELMIR");
    expect(sim.realmSystem.rimeResinTonight).toBe(true);
    expect(sim.realmSystem.niflheimCleared).toBe(true);
    expect(sim.fire.fuel).toBeCloseTo(hearth + 11, 1);
  });
});

describe("Jötunheim, the giants' hills", () => {
  it("sits far off the valley with seven giants along the ridge", () => {
    expect(JOTUNHEIM_X).toBeGreaterThan(70000);
    expect(GIANTS.length).toBe(7);
    expect(onJotunheim(jCenterX(100), 100)).toBe(true);
    expect(onJotunheim(jCenterX(100) + 200, 100)).toBe(false);
    const hall = hallSpot();
    expect(onJotunheim(hall.x, hall.y)).toBe(true);
  });

  it("opens in Act III, supports lantern shutter stealth, and wakes giants on open light", () => {
    const sim = atRoot(JOTUNHEIM_DAY - 1);
    sim.fire.fuel = 80;
    sim.realmSystem.climb();
    Object.assign(sim.hero, { x: DREAM.x, y: DREAM.y });
    sim.realmSystem.takeEmber();
    sim.realmSystem.takeEmber();
    expect(sim.realmSystem.jotunheimBlocked).toBe("locked");

    sim.day = JOTUNHEIM_DAY;
    expect(sim.realmSystem.enterJotunheim()).toBe(true);
    expect(sim.realm?.kind).toBe("jotunheim");
    expect(sim.hasAttemptedCave).toBe(true);

    // Shutter dims light and halves drain.
    expect(sim.realmSystem.toggleShutter()).toBe(true);
    expect(sim.realmSystem.light).toBe(SHUTTER_LIGHT);
    const beforeShut = sim.realm!.ember;
    for (let i = 0; i < 60; i++) sim.step();
    expect(beforeShut - sim.realm!.ember).toBeCloseTo(EMBER_DRAIN * SHUTTER_DRAIN_MULT * 60, 2);

    // Stand near a giant while shuttered: stays asleep.
    const g = giantSpot(GIANTS[0]);
    Object.assign(sim.hero, { x: g.x + 36, y: g.y, z: g.z });
    sim.step();
    expect(sim.realm!.giantSlams?.[GIANTS[0].id]).toBeUndefined();

    // Open the lantern: giant wakes and slams for ember cost.
    sim.realmSystem.toggleShutter();
    sim.step();
    expect(sim.realm!.giantSlams?.[GIANTS[0].id]).toBe(GIANT_SLAM_WARN);
    const beforeSlam = sim.realm!.ember;
    for (let i = 0; i < GIANT_SLAM_WARN; i++) sim.step();
    expect(beforeSlam - sim.realm!.ember).toBeGreaterThanOrEqual(GIANT_SLAM_COST);
  });

  it("grants the Giant's Hearthstone raising maxFuel to 115", () => {
    const sim = atRoot(JOTUNHEIM_DAY);
    sim.fire.fuel = 80;
    sim.realmSystem.climb();
    Object.assign(sim.hero, { x: DREAM.x, y: DREAM.y });
    sim.realmSystem.takeEmber();
    sim.realmSystem.takeEmber();
    expect(sim.realmSystem.enterJotunheim()).toBe(true);
    sim.realm!.ember = 12;
    Object.assign(sim.hero, { x: jCenterX(HALL_Y), y: HALL_Y - 12, z: jFloorZ(HALL_Y) });
    sim.step();
    expect(sim.realm).toBeNull();
    expect(sim.storyCard?.title).toBe("THE GIANT'S HALL");
    expect(sim.realmSystem.hasHearthstone).toBe(true);
    expect(sim.fire.maxFuel).toBe(HEARTHSTONE_MAX_FUEL);
  });
});

describe("Svartalfheim, the dwarf forges", () => {
  it("sits far off the valley with closed gates blocking each hall until lit", () => {
    expect(SVARTALFHEIM_X).toBeGreaterThan(90000);
    expect(onSvartalfheim(sCenterX(GATES_Y[0]), GATES_Y[0], [false, false, false])).toBe(false);
    expect(onSvartalfheim(sCenterX(GATES_Y[0]), GATES_Y[0], [true, false, false])).toBe(true);
    expect(onSvartalfheim(smithSpot().x, smithSpot().y, [true, true, true])).toBe(true);
  });

  it("spends ember to light forges, opens gates, and grants the Dwarf-forged Grate", () => {
    const sim = atRoot(SVARTALFHEIM_DAY);
    sim.fire.fuel = 80;
    sim.realmSystem.climb();
    Object.assign(sim.hero, { x: DREAM.x, y: DREAM.y });
    sim.realmSystem.takeEmber();
    sim.realmSystem.takeEmber();
    expect(sim.realmSystem.enterSvartalfheim()).toBe(true);
    expect(sim.realm?.kind).toBe("svartalfheim");

    const f0 = FORGES[0];
    const p = forgeSpot(f0);
    Object.assign(sim.hero, { x: p.x, y: p.y - 16, z: 0 });
    const before = sim.realm!.ember;
    expect(sim.realmSystem.forgeToLight).toBe(f0.id);
    expect(sim.realmSystem.lightForge(f0.id)).toBe(true);
    expect(sim.realm!.ember).toBeCloseTo(before - f0.cost, 1);
    expect(sim.realm!.openGates?.[0]).toBe(true);

    Object.assign(sim.hero, { x: sCenterX(SMITH_Y), y: SMITH_Y - 12, z: 0 });
    sim.step();
    expect(sim.realm).toBeNull();
    expect(sim.storyCard?.title).toBe("THE MASTER SMITH");
    expect(sim.realmSystem.hasGrate).toBe(true);
    expect(sim.realmSystem.svartalfheimCleared).toBe(true);
  });
});

describe("Muspelheim, the realm of fire", () => {
  it("sits far off the valley with six lava vents", () => {
    expect(MUSPELHEIM_X).toBeGreaterThan(110000);
    expect(LAVA_VENTS.length).toBe(6);
    expect(onMuspelheim(mCenterX(100), 100)).toBe(true);
    const v = ventSpot(LAVA_VENTS[0]);
    expect(nearVent(v.x, v.y)).toBe(true);
    expect(onMuspelheim(surtrSpot().x, surtrSpot().y)).toBe(true);
  });

  it("gains heat instead of losing it, vents sparks, and awards Muspel Coal", () => {
    const sim = atRoot(MUSPELHEIM_DAY);
    sim.fire.fuel = 55;
    sim.realmSystem.climb();
    Object.assign(sim.hero, { x: DREAM.x, y: DREAM.y });
    sim.realmSystem.takeEmber();
    expect(sim.realmSystem.enterMuspelheim()).toBe(true);
    expect(sim.realm?.kind).toBe("muspelheim");

    const before = sim.realm!.ember;
    for (let i = 0; i < 60; i++) sim.step();
    expect(sim.realm!.ember).toBeGreaterThan(before + MUSPEL_GAIN * 50);

    sim.realm!.ember = 26;
    expect(sim.realmSystem.ventSpark()).toBe(true);
    expect(sim.realm!.ember).toBeCloseTo(26 - VENT_SPARK_COST, 1);

    Object.assign(sim.hero, { x: mCenterX(SURTR_Y), y: SURTR_Y - 12, z: 0 });
    sim.step();
    expect(sim.realm).toBeNull();
    expect(sim.storyCard?.title).toBe("SURTR'S GATE");
    expect(sim.realmSystem.muspelCoalUsed).toBe(true);
    expect(sim.fire.fuel).toBe(sim.fire.maxFuel);
  });
});

describe("Helheim, Valhalla gate, and Bound Ember oath", () => {
  it("opens Helheim below the roots and bargains ember for lost fire", () => {
    expect(HELHEIM_X).toBeGreaterThan(130000);
    expect(onHelheim(hCenterX(100), 100)).toBe(true);
    expect(onHelheim(helSpot().x, helSpot().y)).toBe(true);

    const sim = atRoot(HELHEIM_DAY);
    sim.fire.fuel = 80;
    expect(sim.realmSystem.enterHelheim(20)).toBe(true);
    expect(sim.realm?.kind).toBe("helheim");
    const hearthBefore = sim.fire.fuel;
    sim.realm!.ember = 14;
    Object.assign(sim.hero, { x: hCenterX(HEL_Y), y: HEL_Y - 12, z: 0 });
    sim.step();
    expect(sim.realmSystem.helBargainOpen).toBe(true);
    expect(sim.realmSystem.chooseHelBargain("fire")).toBe(true);
    expect(sim.realm).toBeNull();
    expect(sim.storyCard?.title).toBe("HEL'S HALL");
    expect(sim.realmSystem.helheimCleared).toBe(true);
    expect(sim.fire.fuel).toBeGreaterThan(hearthBefore + 20);
  });

  it("lets Hel restore fallen cavern wood or keep all ember", () => {
    const sim = atRoot(HELHEIM_DAY);
    sim.fire.fuel = 80;
    sim.realmSystem.recordCaveFall(9);
    expect(sim.realmSystem.enterHelheim(20)).toBe(true);
    sim.realm!.ember = 12;
    Object.assign(sim.hero, { x: hCenterX(HEL_Y), y: HEL_Y - 12, z: 0 });
    sim.step();
    expect(sim.realmSystem.helBargainOpen).toBe(true);
    const woodBefore = sim.hero.wood;
    expect(sim.realmSystem.chooseHelBargain("wood")).toBe(true);
    expect(sim.hero.wood).toBe(woodBefore + 9);
    expect(sim.realmSystem.lastFallWood).toBe(0);
  });

  it("reduces fire-bite and storm-gust fuel loss by 30% with the Dwarf-forged Grate", () => {
    const sim = atRoot(SVARTALFHEIM_DAY);
    const fire = (sim as unknown as { fireSystem: { damageToFire(d: number): number } }).fireSystem;
    const withoutGrate = fire.damageToFire(20);
    sim.realmSystem.hasGrate = true;
    const withGrate = fire.damageToFire(20);
    expect(withGrate).toBe(Math.round(withoutGrate * 0.7));

    // Storm gust fuel loss is also reduced by 30% when hasGrate is true.
    const simA = atRoot(SVARTALFHEIM_DAY);
    const simB = atRoot(SVARTALFHEIM_DAY);
    simB.realmSystem.hasGrate = true;
    simA.phase = "night"; simA.weather = "storm"; simA.fire.fuel = 80;
    simB.phase = "night"; simB.weather = "storm"; simB.fire.fuel = 80;
    const stormA = (simA as unknown as { stormSystem: { load(w: null, cd: number, warn: number): void; step(): void } }).stormSystem;
    const stormB = (simB as unknown as { stormSystem: { load(w: null, cd: number, warn: number): void; step(): void } }).stormSystem;
    stormA.load(null, 1, 1);
    stormB.load(null, 1, 1);
    stormA.step();
    stormB.step();
    const lossA = 80 - simA.fire.fuel;
    const lossB = 80 - simB.fire.fuel;
    expect(lossA).toBeGreaterThan(0);
    expect(lossB).toBe(Math.max(1, Math.round(lossA * 0.7)));
  });

  it("opens Heimdall's gate onto Valhalla after night 12 and exposes the Bound Ember oath", () => {
    expect(OATH_BY_ID["bound-ember"].name).toBe("BOUND EMBER");
    const sim = atRoot(13);
    sim.fire.fuel = 80;
    sim.realmSystem.climb();
    Object.assign(sim.hero, { x: DREAM.x, y: DREAM.y });
    sim.realmSystem.takeEmber();
    const p = bridgePoint(HEIMDALL_Y - 20);
    Object.assign(sim.hero, { x: p.x, y: p.y, z: p.z });
    sim.step();
    expect(sim.storyCard?.title).toBe("VALHALLA GATE");
  });
});

describe("Realm return accounting and heat", () => {
  function hotRun() {
    const sim = atRoot(MUSPELHEIM_DAY);
    sim.climbWorldTree();
    takeEmbers(sim, 3);
    sim.realmSystem.enterMuspelheim();
    return sim;
  }

  it("requires the full blast cost even when repeated", () => {
    const s = hotRun();
    s.realm!.ember = 9;
    expect(s.realmSystem.canInteract).toBe(false);
    expect(s.realmSystem.interact()).toBe(false);
    expect(s.realm!.ember).toBe(9);
    s.realm!.ember = 10;
    expect(s.realmSystem.interact()).toBe(true);
    expect(s.realm!.ember).toBe(4);
    expect(s.realmSystem.interact()).toBe(false);
  });

  it("reports the burst and carries the cause through a save", () => {
    const s = hotRun();
    for (let i = 0; i < 90; i++) s.realmSystem.step();
    expect(s.storyCard?.title).toBe("THE LANTERN BURST");
    const back = atRoot(MUSPELHEIM_DAY + 1);
    back.realmSystem.load(s.realmSystem.save());
    expect(back.realmSystem.dawnGossip()).toContain("MUSPELHEIM");
    expect(back.realmSystem.lastTrip).toMatchObject({ cause: "flare", gained: 0 });
  });

  it("records the capped gain after recovery", () => {
    const s = hotRun();
    s.step();
    s.realmSystem.interact();
    s.fire.fuel = s.fire.maxFuel - 2;
    Object.assign(s.hero, surtrSpot());
    s.step();
    expect(s.realmSystem.lastTrip).toMatchObject({ destination: "muspelheim", gained: 2, gift: "coal" });
  });
});

it("refunds shares at the hot arch without spending the attempt or duplicating fuel", () => {
  const s = atRoot(MUSPELHEIM_DAY);
  s.climbWorldTree();
  takeEmbers(s, 3);
  Object.assign(s.hero, branchSpot(REALM_BRANCHES.find(b => b.id === "muspelheim")!));
  expect(s.realmSystem.returnShare()).toBe(true);
  expect(s.realmSystem.returnShare()).toBe(true);
  expect(s.realmSystem.returnShare()).toBe(false);
  expect(s.realm).toMatchObject({ ember: 10, taken: 10 });
  expect(s.fire.fuel).toBe(80);
  expect(s.realmSystem.muspelheimBlocked).toBeNull();
});

it("moves the vent sound to the listener's side and drops it on return", () => {
  const s = atRoot(MUSPELHEIM_DAY);
  s.climbWorldTree();
  takeEmbers(s, 1);
  s.realmSystem.enterMuspelheim();
  const p = ventSpot(LAVA_VENTS[0]);
  Object.assign(s.hero, { x: p.x + 12, y: p.y });
  expect(s.ambience.firePan).toBeLessThan(0);
  s.hero.x -= 24;
  expect(s.ambience.firePan).toBeGreaterThan(0);
  Object.assign(s.hero, surtrSpot());
  s.step();
  expect(s.ambience.ash ?? 0).toBe(0);
});

it("stops the slide and clears lingering chill in a warm spring", () => {
  const s = atRoot(NIFLHEIM_DAY);
  s.climbWorldTree();
  takeEmbers(s, 2);
  s.realmSystem.enterNiflheim();
  Object.assign(s.hero, springSpot(HOT_SPRINGS[0]));
  Object.assign(s.realm!, { chillTimer: 16, iceVy: 1 });
  s.step();
  expect(s.realm).toMatchObject({ chillTimer: 0, iceVy: 0, ember: 20 });
});

it("selects the nearer twin forge, commits the choice and waits for the bars", () => {
  const s = atRoot(SVARTALFHEIM_DAY);
  s.climbWorldTree();
  takeEmbers(s, 2);
  s.realmSystem.enterSvartalfheim();
  Object.assign(s.hero, forgeSpot(FORGES[3]));
  s.hero.x -= 16;
  expect(s.realmSystem.forgeToLight).toBe(3);
  expect(s.realmSystem.interact()).toBe(true);
  expect(s.realmSystem.forgeToLight).toBe(-1);
  const y = GATES_Y[2];
  expect(s.realmSystem.walkable(sCenterX(y), y)).toBe(false);
  for (let t = 0; t < 32; t++) s.realmSystem.step();
  expect(s.realmSystem.walkable(sCenterX(y), y)).toBe(true);
});

it("previews a capped bargain and never invents a lost pack", () => {
  const s = atRoot(HELHEIM_DAY);
  s.realmSystem.enterHelheim();
  expect(s.realmSystem.chooseHelBargain("keep")).toBe(false);
  Object.assign(s.hero, helSpot());
  s.step();
  expect(s.realmSystem.chooseHelBargain("wood")).toBe(false);
  expect(s.realmSystem.helBargainOpen).toBe(true);
  const offer = s.realmSystem.helOffer("fire");
  const before = s.fire.fuel;
  expect(s.realmSystem.chooseHelBargain("fire")).toBe(true);
  expect(s.fire.fuel).toBe(before + offer.gain);
  expect(s.fire.fuel).toBe(s.fire.maxFuel);
});

describe("Playable realm routes", () => {
  for (const id of [...REALM_BRANCHES.map(b => b.id), "helheim" as const]) {
    it(`walks the alternate ${id} trail`, () => {
      const s = new LittleFireSim(SIZE);
      for (const _stage of playRealm(s, id, "melee", 1)) s.step();
      expect(s.realmSystem.lastTrip).toMatchObject({ destination: id, outcome: "heimdall" });
    });
    const classes = id === "helheim" ? ["melee"] as const : ["melee", "range", "magic", "keeper"] as const;
    it.each(classes)(`walks to ${id} and back as %s`, hero => {
      const s = new LittleFireSim(SIZE);
      for (const _stage of playRealm(s, id, hero)) s.step();
      expect(s.realm, `stopped at ${s.hero.x}, ${s.hero.y}`).toBeNull();
      expect(s.realmSystem.lastTrip).toMatchObject({ destination: id, outcome: "heimdall" });
      expect(s.hasAttemptedCave).toBe(true);
    });
  }
});

describe("split terrain", () => {
  for (const [trail, walkable] of [
    [bTrail, onBridge], [mTrail, onMuspelheim], [nTrail, onNiflheim],
    [jTrail, onJotunheim], [sTrail, onSvartalfheim], [hTrail, onHelheim],
  ] as const) {
    it(`keeps both routes through ${trail.labels.join(" / ")} open and the gap impassable`, () => {
      for (let y = trail.start; y <= trail.end; y += trail.step / 2) {
        expect(walkable(trail.mid(y, -1), y)).toBe(true);
        expect(walkable(trail.mid(y, 1), y)).toBe(true);
        if (y > trail.start && y < trail.end) expect(walkable(trail.center(y), y)).toBe(false);
      }
    });
  }
});

describe("blows in a realm", () => {
  /** What a foe's blow reaches; none deals damage in a realm yet. */
  const blows = (sim: LittleFireSim) => sim as unknown as {
    strikeHero(damage: number): boolean; knockHeroDown(x: number, y: number): void;
  };

  it.each([false, true])("brings a hero struck down home and keeps the run (Reduce Motion %s)", calm => {
    const sim = climbed();
    sim.calm = calm;
    const wood = sim.hero.wood, fuel = sim.fire.fuel;
    blows(sim).strikeHero(9999);
    expect(sim.hero.hp).toBe(0);
    let blackest = 0;
    for (let i = 0; i < 400 && !sim.storyCard; i++) {
      sim.step();
      blackest = Math.max(blackest, sim.fallFade);
    }
    expect(blackest).toBe(calm ? 0 : 1);
    expect(sim.state).toBe("play");
    expect(sim.realm).toBeNull();
    expect(sim.storyCard).toMatchObject({ kind: "fell", title: "YOU AWAKE BY YOUR FIRE" });
    expect(sim.hero.hp).toBe(Math.ceil(sim.hero.maxHp * 0.35));
    expect(sim.hero.wood).toBe(wood);
    expect(sim.fire.lit).toBe(true);
    // The hearth pays only what the lantern took.
    expect(sim.fire.fuel).toBe(fuel);
    expect(Math.hypot(sim.hero.x - sim.fire.x, sim.hero.y - sim.fire.y)).toBeLessThanOrEqual(30);
    expect(sim.realmSystem.lastTrip).toMatchObject({ destination: "bifrost", cause: "blow", outcome: "fell" });
  });

  it("slides a hero knocked down, but never off the deck", () => {
    const sim = climbed();
    const { x, y } = sim.hero;
    blows(sim).knockHeroDown(x, y - 10);
    for (let i = 0; i < 20; i++) sim.step();
    expect(sim.hero.y - y).toBeGreaterThan(10);
    expect(sim.hero.z).toBe(deckZ(sim.hero.y));

    const edge = climbed();
    blows(edge).knockHeroDown(edge.hero.x - 10, edge.hero.y);
    for (let i = 0; i < 20; i++) {
      edge.step();
      expect(onBridge(edge.hero.x, edge.hero.y)).toBe(true);
    }
  });
});
