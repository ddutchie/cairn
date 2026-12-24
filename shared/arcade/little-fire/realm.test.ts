import { playRealm } from "./realm-playthrough";
import { describe, expect, it } from "vitest";
import type { LittleFireSave, ValhallaRecord } from "./save";
import { DEMO_DATA } from "../pixel/arcade-data";
import type { FrameCtx } from "./passes/frame";
import { drawCampHud } from "./passes/realm/dream-camp";
import { enterRealm, hearOut, startOnDay } from "./realm-start";
import { LittleFireSim } from "./sim";
import { branchSpot, DREAM, DREAM_DOOR, inDreamCamp, inDreamWay, REALM_BRANCHES, REALM_X } from "./dream-camp";
import { OATH_BY_ID } from "./oaths";
import { emberLight } from "./tuning";
import {
  compass, EMBER_DRAIN, EMBER_MAX, EMBER_STEP, giftTier, HEARTH_KEEP, HELHEIM_DAY, MUSPELHEIM_DAY, ROOT_DAY, SHARD_FUEL, SVARTALFHEIM_DAY,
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

/** Stand the hero at the rainbow window. */
function toPortal(sim: LittleFireSim) {
  const { x, y } = branchSpot(REALM_BRANCHES.find(b => b.id === "bifrost")!);
  Object.assign(sim.hero, { x, y, z: 0 });
}

/** Out on the bridge with two embers (20 fuel) in the lantern: the first step has been taken. */
function climbed(fuel = 90) {
  const sim = inCamp(fuel);
  takeEmbers(sim, 2);
  toPortal(sim);
  expect(sim.realmSystem.interact()).toBe(true);
  expect(sim.realm!.crossed).toBe(true);
  return sim;
}

/** Stand the hero at Heimdall's gate with every room behind them. */
function toKeeper(sim: LittleFireSim) {
  const rooms = sim.realm!.rooms!;
  rooms.won.fill(true);
  rooms.reached = rooms.rooms.length - 1;
  sim.enemies.length = 0;
  Object.assign(sim.hero, rooms.at("K")[0]);
}

describe("The World Tree's root", () => {
  /** Act II's first morning, its card on screen. */
  function actTwo(calm = false) {
    const sim = new LittleFireSim(SIZE);
    sim.calm = calm;
    sim.startGame("melee");
    while (sim.storyCard) { sim.step(); sim.dismissStoryCard(); }
    sim.day = ROOT_DAY;
    (sim as unknown as { openActCard(): void }).openActCard();
    expect(sim.storyCard).toBeTruthy();
    return sim;
  }
  const closeCard = (sim: LittleFireSim) => { for (let i = 0; i < 90 && sim.storyCard; i++) { sim.step(); sim.dismissStoryCard(); } };

  it("breaks the ground in its own cutaway once Act II's card closes, and only then", () => {
    const sim = actTwo();
    expect(sim.treeRisen).toBe(0);
    expect(sim.realmSystem.rootCalls).toBe(false);
    closeCard(sim);
    for (let i = 0; i < 3; i++) sim.step();
    expect(sim.cutaway?.kind).toBe("tree");
    expect(sim.cutaway).toMatchObject({ x: sim.realmSystem.root!.x });
    expect(sim.bannerText).toContain("WORLD TREE");
    const t = sim.t;
    for (let i = 0; i < 400 && sim.cutaway; i++) sim.step();
    expect(sim.cutaway).toBeNull();
    // The world waited for it.
    expect(sim.t - t).toBeLessThanOrEqual(400);
    expect(sim.treeRisen).toBe(1);
    expect(sim.realmSystem.rootNew).toBe(true);
    for (let i = 0; i < 60; i++) sim.step();
    expect(sim.cutaway).toBeNull();
  });

  it("only names the way under Reduce Motion", () => {
    const sim = actTwo(true);
    closeCard(sim);
    for (let i = 0; i < 3; i++) sim.step();
    expect(sim.cutaway).toBeNull();
    expect(sim.bannerText).toContain("WORLD TREE");
    expect(sim.treeRisen).toBe(1);
  });

  it("calls from the map until the hero first goes in", () => {
    const sim = atRoot();
    expect(sim.realmSystem.rootNew).toBe(true);
    sim.climbWorldTree();
    Object.assign(sim.hero, { x: DREAM_DOOR.x + 10, y: DREAM_DOOR.y, z: 0 });
    sim.realmSystem.interact();
    expect(sim.realmSystem.rootCalls).toBe(true);
    expect(sim.realmSystem.rootNew).toBe(false);
  });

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
    sim.step();
    for (const e of sim.enemies) e.hp = 0;
    Object.assign(sim.hero, sim.realm!.rooms!.at("R")[0]);
    sim.step();
    sim.realm!.rooms!.prompt!.act();
    sim.step();
    expect(sim.realm).toBeNull();
    expect(sim.canClimb).toBe(false);
    expect(sim.realmSystem.climbBlocked).toBe("used");
    expect(sim.canEnterCave).toBe(false);
  });
});

describe("The dream camp at the roots", () => {
  it("lies far off the valley's map", () => {
    expect(DREAM.x).toBeGreaterThan(REALM_X - 100);
    expect(inDreamCamp(DREAM.x, DREAM.y + DREAM.r + 5)).toBe(false);
  });

  it("stands everything where the valley's camp has it, runestone and all", () => {
    const worlds = new Set<number>();
    for (let n = 1; n <= 16; n++) {
      const sim = new LittleFireSim({ ...SIZE, projects: DEMO_DATA.projects.map(p => ({ ...p, id: `${p.id}-${n}`, name: `${p.name} ${n}` })) });
      worlds.add(sim.seed);
      sim.startGame("melee");
      sim.day = ROOT_DAY;
      const near = sim.trees.filter(t => t.respawnTimer <= 0 && Math.hypot(t.x, t.y) < DREAM.r - 8 && !inDreamWay(DREAM.x + t.x, DREAM.y + t.y)).map(t => t.id);
      const root = sim.realmSystem.root!;
      Object.assign(sim.hero, { x: root.x, y: root.y - 20 });
      expect(sim.climbWorldTree()).toBe(true);
      const rs = sim.realmSystem, { trees, rocks } = rs.reflection;
      // Only the arches' and the doorway's own spots are cleared.
      expect(trees.map(t => t.id)).toEqual(near);
      const stone = rocks.filter(r => r.kind === "runestone");
      expect(stone).toHaveLength(1);
      expect(Math.sign(stone[0].y)).toBe(sim.riverSide);
      expect(rs.ratatoskr).toEqual({ x: DREAM.x + stone[0].x, y: DREAM.y + stone[0].y });
      // What stands there stops the hero, as at home.
      expect(rs.walkable(DREAM.x + sim.tent.x, DREAM.y + sim.tent.y)).toBe(false);
      expect(rs.walkable(DREAM.x, DREAM.y)).toBe(false);
      for (const t of trees) expect(rs.walkable(DREAM.x + t.x, DREAM.y + t.y)).toBe(false);
      for (const b of REALM_BRANCHES) { const p = branchSpot(b); expect(rs.walkable(p.x, p.y)).toBe(true); }
      expect(rs.walkable(DREAM_DOOR.x, DREAM_DOOR.y)).toBe(true);
      // However thick the trees, there is a way from where the hero wakes to the hearth and to every arch.
      const step = 5, seen = new Set<string>(), queue: [number, number][] = [[0, 0]];
      while (queue.length) {
        const [i, j] = queue.pop()!, key = `${i}:${j}`;
        if (seen.has(key) || !rs.walkable(sim.hero.x + i * step, sim.hero.y + j * step)) continue;
        seen.add(key);
        queue.push([i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]);
      }
      const reached = (x: number, y: number, by: number) => [...seen].some(k => {
        const [i, j] = k.split(":").map(Number);
        return Math.hypot(sim.hero.x + i * step - x, sim.hero.y + j * step - y) < by;
      });
      expect(reached(DREAM.x, DREAM.y, 30), `hearth, world ${n}`).toBe(true);
      expect(reached(rs.ratatoskr.x, rs.ratatoskr.y, 24), `runestone, world ${n}`).toBe(true);
      for (const b of REALM_BRANCHES) { const p = branchSpot(b); expect(reached(p.x, p.y, 10), `${b.id}, world ${n}`).toBe(true); }
    }
    expect(worlds.size).toBe(16);
  });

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

  it("keeps the rainbow window shut until the lantern is lit", () => {
    const sim = inCamp();
    toPortal(sim);
    expect(sim.realmSystem.needsEmber).toBe(true);
    expect(sim.realmSystem.interact()).toBe(false);
    expect(sim.realm!.crossed).toBe(false);
    takeEmbers(sim, 1);
    toPortal(sim);
    expect(sim.realmSystem.needsEmber).toBe(false);
    expect(sim.realmSystem.interact()).toBe(true);
    expect(sim.realm!.rooms).toBeDefined();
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
    for (let i = 0; i < 300; i++) {
      sim.realm!.rooms!.cinders.length = 0;
      sim.step();
    }
    expect(sim.cycleTick).toBe(tick);
    expect(sim.fire.fuel).toBe(fuel);
    expect(sim.realm!.ember).toBeLessThan(ember - 280 * EMBER_DRAIN); // A landed blow holds everything for a few ticks.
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

  it("brings the rest of the ember home from Heimdall, with his gifts", () => {
    const sim = climbed(56);
    const hearth = sim.fire.fuel;
    const r = sim.realm!;
    r.ember = 14;
    toKeeper(sim);
    expect(hearOut(sim)).toBe(true);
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
    const spot = [...sim.realm!.rooms!.at("L")].sort((a, b) => a.y - b.y)[1];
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
    const sim = inCamp();
    takeEmbers(sim, 2);
    Object.assign(sim.hero, { x: sim.realmSystem.ratatoskr.x, y: sim.realmSystem.ratatoskr.y - 10 });
    expect(sim.realmSystem.talkToRatatoskr()).toBe(true);
    for (let i = 0; i < 35; i++) sim.step();
    expect(sim.dismissStoryCard()).toBe(true);
    // Complete a crossing with 3 ember left.
    toPortal(sim);
    expect(sim.realmSystem.interact()).toBe(true);
    sim.realm!.ember = 3;
    toKeeper(sim);
    expect(hearOut(sim)).toBe(true);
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
    Object.assign(sim.hero, { x: sim.realmSystem.ratatoskr.x, y: sim.realmSystem.ratatoskr.y - 10 });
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

  it("hops for a hero back from a realm, and has each camp speak of the trip once", () => {
    const sim = atRoot(ROOT_DAY);
    const rs = sim.realmSystem;
    const hops = () => { let top = 0; for (let i = 0; i < 120; i++) { sim.step(); top = Math.max(top, rs.welcomeHop); } return top; };
    rs.climb();
    expect(hops()).toBe(0);
    rs.lastTrip = { destination: "niflheim", outcome: "heimdall", emberLeft: 9, day: ROOT_DAY };
    rs.realm!.t = 0;
    expect(hops()).toBeGreaterThan(5);

    const camp = new LittleFireSim(SIZE);
    startOnDay(camp, 5);
    const npc = camp.npcs[0];
    npc.level = 0;
    npc.discovered = true;
    camp.npcs = [npc];
    Object.assign(camp.hero, { x: npc.fireX + 30, y: npc.fireY });
    camp.realmSystem.lastTrip = { destination: "niflheim", outcome: "heimdall", emberLeft: 9, day: 5 };
    camp.step();
    expect(npc.say).toContain("NIFLHEIM");
    npc.sayTimer = 0;
    camp.step();
    expect(npc.sayTimer).toBe(0);
    // Old news is let lie, and every realm has something said of it.
    expect(camp.realmSystem.campTalk(0)).not.toBeNull();
    camp.realmSystem.lastTrip = { destination: "helheim", outcome: "fell", emberLeft: 0, day: 3 };
    expect(camp.realmSystem.campTalk(0)).toBeNull();
  });

  it("puts Ratatoskr's card on screen in the camp, and takes it off again", () => {
    const sim = new LittleFireSim(SIZE);
    startOnDay(sim, 10);
    expect(enterRealm(sim, "camp")).toBe(true);
    const at = sim.realmSystem.ratatoskr;
    Object.assign(sim.hero, { x: at.x, y: at.y - 20, z: 0 });
    const shown = () => {
      const drawn: string[] = [];
      const write = (text: string) => { drawn.push(text); };
      const clip = (_x: number, _y: number, _w: number, _h: number, draw: () => void) => draw();
      const frame = { sim, W: SIZE.width, H: SIZE.height, text: write, textC: write, clip };
      // Shapes are not looked at: every other draw call does nothing.
      drawCampHud(new Proxy(frame, { get: (f, key) => Reflect.get(f, key) ?? (() => {}) }) as unknown as FrameCtx);
      return drawn;
    };
    expect(shown()).not.toContain("RATATOSKR");
    expect(sim.realmSystem.interact()).toBe(true);
    expect(shown()).toContain("RATATOSKR");
    for (let i = 0; i < 120 && !sim.storyCardReady; i++) sim.step();
    expect(shown()).toContain("TAP TO CONTINUE");
    expect(sim.dismissStoryCard()).toBe(true);
    expect(shown()).not.toContain("RATATOSKR");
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

/** Stand the hero at Hel's table with every room behind them. */
function toHel(sim: LittleFireSim) {
  const rooms = sim.realm!.rooms!;
  rooms.won.fill(true);
  rooms.reached = rooms.rooms.length - 1;
  sim.enemies.length = 0;
  Object.assign(sim.hero, rooms.at("K")[0]);
}

describe("Helheim, Valhalla gate, and Bound Ember oath", () => {
  it("opens Helheim below the roots and bargains ember for lost fire", () => {
    const sim = atRoot(HELHEIM_DAY);
    sim.fire.fuel = 80;
    expect(sim.realmSystem.enterHelheim(20)).toBe(true);
    expect(sim.realm?.kind).toBe("helheim");
    const hearthBefore = sim.fire.fuel;
    sim.realm!.ember = 14;
    toHel(sim);
    expect(hearOut(sim)).toBe(true);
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
    toHel(sim);
    expect(hearOut(sim)).toBe(true);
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
    sim.realmSystem.grateLevel = 1;
    const withGrate = fire.damageToFire(20);
    expect(withGrate).toBe(Math.round(withoutGrate * 0.7));
    sim.realmSystem.grateLevel = 2;
    expect(fire.damageToFire(20)).toBe(Math.round(withoutGrate * 0.6));

    // Storm gust fuel loss is also reduced by 30% with the grate.
    const simA = atRoot(SVARTALFHEIM_DAY);
    const simB = atRoot(SVARTALFHEIM_DAY);
    simB.realmSystem.grateLevel = 1;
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
    toPortal(sim);
    expect(sim.realmSystem.interact()).toBe(true);
    toKeeper(sim);
    expect(hearOut(sim)).toBe(true);
    expect(sim.storyCard?.title).toBe("VALHALLA GATE");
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

it("previews a capped bargain and never invents a lost pack", () => {
  const s = atRoot(HELHEIM_DAY);
  s.realmSystem.enterHelheim();
  expect(s.realmSystem.chooseHelBargain("keep")).toBe(false);
  toHel(s);
  expect(hearOut(s)).toBe(true);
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

  it("slides a hero knocked down, but never off the clearing", () => {
    const sim = inCamp();
    Object.assign(sim.hero, { x: DREAM.x + DREAM.r - 4, y: DREAM.y, z: 0 });
    blows(sim).knockHeroDown(sim.hero.x - 10, sim.hero.y);
    for (let i = 0; i < 20; i++) {
      sim.step();
      expect(inDreamCamp(sim.hero.x, sim.hero.y)).toBe(true);
    }
  });
});
