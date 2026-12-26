import { drawEnemyHealthBars, type OverlaysFrame } from "./passes/hud/overlays";
import { expect, it } from "vitest";
import { DEMO_DATA } from "../pixel/arcade-data";
import { PixelPainter } from "../pixel/painter";
import type { Cam3D } from "../pixel/raster3d";
import { drawBossBar, drawCompass, type HudFrame } from "./passes/hud/hud";
import { LittleFireSim } from "./sim";

function run(day: number) {
  const sim = new LittleFireSim({ width: 480, height: 270, projects: DEMO_DATA.projects });
  sim.startGame("range");
  Object.assign(sim, { day, phase: "night", calm: true });
  return sim;
}

// Exercise the actual compass projection without a graphics backend.
function compass(sim: LittleFireSim, right: number) {
  const labels: string[] = [];
  const painter = Object.assign(Object.create(PixelPainter.prototype), {
    sim, rect() {}, px() {},
    toScreen2D: (_: Cam3D, x: number, y: number) => ({ x: 240 + (x - sim.hero.x) * right, y: 135 - (y - sim.hero.y) }),
    text(label: string) { labels.push(label); },
    textC(label: string) { labels.push(label); },
  }) as HudFrame;
  drawCompass(painter, {} as Cam3D, { l: 10, t: 40, r: 470, b: 220 });
  return labels;
}

it.each([6, 9])("keeps one camera-relative hearth warning on night %i", day => {
  const sim = run(day);
  Object.assign(sim.hero, { x: -8, y: 10 });
  const hit = () => sim["fireSystem"].strikeFire(2);
  hit();
  sim.fire.hitNotice = 1;
  hit();
  expect(sim.fire.hitNotice).toBe(60);
  for (const side of [1, -1]) expect(compass(sim, side).filter(label => label.includes("HIT!"))).toEqual(["FIRE HIT!"]);
  sim.fire.hitNotice = 1;
  sim["clockSystem"].stepClock();
  expect(compass(sim, 1).join()).not.toContain("FIRE HIT!");
});

it("guides low fuel recovery without repeating alerts or overriding hits", () => {
  const sim = run(6);
  Object.assign(sim.fire, { fuel: 24, lit: true });
  Object.assign(sim.hero, { x: 120, y: 0, wood: 0 });
  sim["clockSystem"].stepClock();
  expect(compass(sim, 1).at(-1)).toBe("LOW · GET WOOD");
  sim.fire.fuel = 26;
  sim["clockSystem"].stepClock();
  sim.hero.wood = 2;
  expect(compass(sim, 1).at(-1)).toBe("LOW · RETURN");
  sim.hero.x = 0;
  expect(compass(sim, 1).at(-1)).toBe("LOW · FEED FIRE");
  sim.oaths.push("cold-hearth");
  sim.phase = "night";
  expect(compass(sim, 1).at(-1)).toBe("LOW · LOCKED");
  sim.oaths.pop();
  sim["fireSystem"].strikeFire(2);
  expect(compass(sim, 1).at(-1)).toBe("FIRE HIT!");
  sim.feedFire();
  expect(sim.fire.lowFuel).toBe(false);
});

it("shows both attacks and retains the named guardian warning when the twin falls", () => {
  const sim = run(9);
  const guardian = sim.spawnBoss();
  guardian.title = "GUARDIAN";
  const twin = sim.spawnBoss({ allowGuardian: false });
  Object.assign(guardian.brain!, { slamWindup: 10 });
  Object.assign(twin.brain!, { chargeTimer: 12 });
  const labels: string[] = [];
  const f = { sim, rect() {}, text(label: string) { labels.push(label); } } as unknown as HudFrame;
  const hud = { content: { lx: 8, rx: 225, cx: 116 } } as Parameters<typeof drawBossBar>[1];
  drawBossBar(f, hud, 40, "TITAN");
  expect(labels.join(" ")).toMatch(/SLAM!.*CHARGE!/);
  twin.hp = 0;
  labels.length = 0;
  drawBossBar(f, hud, 40, "TITAN");
  expect(labels[0]).toBe("GUARDIAN · SLAM!");
});

it.each([["remote", "Space"], ["gamepad", "KeyE"]] as const)(
  "%s spends one log for the feed prompt and none at capacity", (mode, key) => {
    const sim = run(6);
    sim.setControllerConnected(mode);
    Object.assign(sim.hero, { x: 0, y: 0, wood: 2 });
    sim.fire.fuel = sim.fire.maxFuel - 10;
    sim.storyCard = null;
    expect(sim.canFeedFire).toBe(true);
    sim.setKey(key, true);
    sim.setKey(key, false);
    expect(sim.fire.fuel).toBe(sim.fire.maxFuel);
    expect(sim.canFeedFire).toBe(false);
    sim.setKey(key, true);
    expect(sim.hero.wood).toBe(1);
  },
);

it("keeps a small attack visible behind the giant and clears it on recovery", () => {
  const sim = run(6);
  const imp = sim.spawnWaveEnemy("imp");
  imp.windup = 5;
  const giant = sim.spawnBoss();
  giant.giant = true;
  const labels: string[] = [];
  const f = {
    sim, rect() {}, textC(label: string) { labels.push(label); },
    toScreen2D: () => ({ x: 90, y: 110 }),
  } as unknown as OverlaysFrame;
  drawEnemyHealthBars(f, {} as Cam3D);
  expect(labels.at(-1)).toBe("!");
  imp.windup = 0;
  Object.assign(giant.brain!, { chargeTimer: 10 });
  labels.length = 0;
  drawEnemyHealthBars(f, {} as Cam3D);
  expect(labels).not.toContain("!");
  expect(labels.at(-1)).toBe("CHARGE!");
});

it.each([["remote", "Space"], ["gamepad", "KeyE"]] as const)(
  "%s feeds a critical fire before buying a windbreak", (mode, key) => {
    const sim = run(6);
    sim.setControllerConnected(mode);
    sim.storyCard = null;
    sim.weather = "storm";
    Object.assign(sim.hero, { x: 0, y: 0, wood: 4 });
    Object.assign(sim.fire, { fuel: 18, lowFuel: true });
    expect(sim.canBuildWindbreak).toBe(true);
    expect(sim.promptWindbreak).toBe(false);
    expect(compass(sim, 1).at(-1)).toBe("LOW · FEED FIRE");
    sim.setKey(key, true);
    sim.setKey(key, false);
    expect(sim.hero.wood).toBe(3);
    expect(sim.promptWindbreak).toBe(true);
    sim.setKey(key, true);
    expect(sim.windbreak).toBeTruthy();
  },
);

it("keeps vibration and the final settings row above the footer in landscape", () => {
  const sim = run(6);
  sim.resize(418, 240);
  const { rows, footerY } = sim.settingsLayout();
  expect(rows.some(r => r.def.id === "vibration")).toBe(true);
  expect(rows.every(r => r.y + r.h < footerY)).toBe(true);
});

it("names what is near, happening or tapped on the compass, and leaves the rest as pictures", () => {
  const sim = run(2);
  sim.phase = "day";
  Object.assign(sim.fire, { fuel: 100, lowFuel: false });
  sim.firstSteps.goal = null;
  sim.edgeEvent = null;
  sim.rimNomad = null;
  const [near, far, event] = sim.npcs;
  Object.assign(sim.hero, { x: near.fireX + 240, y: near.fireY });
  sim.npcs = [near, far];
  Object.assign(far, { fireX: sim.hero.x + 600, fireY: sim.hero.y });
  const names = () => compass(sim, 1).join();
  expect(names()).toContain(near.name);
  expect(names()).not.toContain(far.name);
  const spot = sim.compassSpots.find(it => it.id === far.id)!;
  const before = { x: sim.hero.x, y: sim.hero.y };
  sim.down(spot.x, spot.y);
  sim.up();
  expect(sim.moveTarget).toBeNull();
  expect(sim.hero).toMatchObject(before);
  expect(names()).toContain(far.name);
  sim.t += 300;
  expect(names()).not.toContain(far.name);
  sim.edgeEvent = { id: 1, kind: "shrine", title: "OLD SHRINE", rewardLabel: "", dirLabel: "N", x: event.fireX + 900, y: event.fireY + 900, z: 0, accent: "#ffffff", claimed: false } as never;
  expect(names()).toContain("SHRINE");
});
