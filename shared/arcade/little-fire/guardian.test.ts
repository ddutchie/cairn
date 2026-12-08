import { describe, expect, it } from "vitest";
import { actCard, ACTS, nightBanner } from "./acts";
import { LittleFireSim, type Enemy } from "./sim";
import type { LittleFireSave } from "./save";
import { GUARDIAN_HP, GUARDIAN_SCORE, GUARDIAN_VISIT_SHARE } from "./tuning";

const SIZE = { width: 233, height: 320 };
type Internals = { damageEnemy(e: Enemy, dmg: number, kx: number, ky: number): void; startCaveEncounter(): void };

/** A run on `day`, by day, with a sturdy hero. */
function runOn(day: number) {
  const sim = new LittleFireSim(SIZE);
  sim.startGame("melee");
  Object.assign(sim, { day, nightsSurvived: day - 1 });
  Object.assign(sim.hero, { hp: 5000, maxHp: 5000 });
  return sim;
}

/** Enters the day's cavern and goes straight to its last chamber. */
function toSanctum(sim: LittleFireSim): Enemy {
  sim.discoverCave(false);
  Object.assign(sim.hero, sim.caveEntrance);
  expect(sim.enterCave()).toBe(true);
  const cave = sim.cave!;
  cave.index = cave.regions.length - 1;
  sim.enemies.length = 0;
  (sim as unknown as Internals).startCaveEncounter();
  sim.skipCutaway();
  const boss = sim.enemies.find(e => e.isBoss)!;
  boss.speed = 0;
  return boss;
}

function hit(sim: LittleFireSim, e: Enemy, dmg: number) {
  (sim as unknown as Internals).damageEnemy(e, dmg, 0, 1);
  sim.step();
}

describe("Act III's cavern guardian", () => {
  it("waits at the end of every Act III cavern as the same foe, whatever the day's layout", () => {
    const a = runOn(7), b = runOn(8);
    const ga = toSanctum(a), gb = toSanctum(b);
    expect(ga.guardian && gb.guardian).toBe(true);
    expect(ga.caveBoss?.name).toBe(gb.caveBoss?.name);
    expect(ga.maxHp).toBe(GUARDIAN_HP);
    // Outside Act III the cavern keeps its daily boss.
    expect(toSanctum(runOn(6)).guardian).toBeUndefined();
  });

  it("flees deeper once a visit has taken its share, keeping its wounds for the next day", () => {
    const sim = runOn(7);
    const g = toSanctum(sim);
    const share = Math.ceil(GUARDIAN_HP * GUARDIAN_VISIT_SHARE);
    hit(sim, g, 200);
    expect(sim.guardian!.hp).toBe(GUARDIAN_HP - 200);
    Object.assign(sim.hero, { x: g.x, y: g.y - 30, knockGrace: 0 });
    hit(sim, g, share);
    expect(sim.guardian).toMatchObject({ hp: GUARDIAN_HP - share, defeated: false });

    // It roars, knocks the hero flat, runs and burrows away: untouchable all the while.
    expect(g.fleeing?.phase).toBe("roar");
    const start = { x: g.x, y: g.y };
    let knocked = false;
    for (let i = 0; i < 40; i++) {
      sim.step();
      knocked ||= sim.hero.knockdownTimer > 0;
    }
    expect(knocked).toBe(true);
    hit(sim, g, 500);
    expect(g.hp).toBe(GUARDIAN_HP - share);
    for (let i = 0; i < 200 && sim.enemies.includes(g); i++) sim.step();
    expect(Math.hypot(g.x - start.x, g.y - start.y)).toBeGreaterThan(10);
    expect(sim.enemies).not.toContain(g);
    expect(sim.bannerText).toContain("FLEES DEEPER");

    // The next visit starts it where it was left.
    sim.retreatFromCave();
    sim.dismissStoryCard();
    Object.assign(sim, { day: 8 });
    (sim as unknown as { caveMode: { caveAttempted: boolean } }).caveMode.caveAttempted = false;
    const again = toSanctum(sim);
    expect(again.hp).toBe(GUARDIAN_HP - share);
  });

  it("holds the hero while its escape plays, with the camera on it, then hands control back", () => {
    const sim = runOn(7);
    const g = toSanctum(sim);
    Object.assign(sim.hero, { x: g.x, y: g.y - 30, knockGrace: 0 });
    hit(sim, g, Math.ceil(GUARDIAN_HP * GUARDIAN_VISIT_SHARE));
    expect(sim.guardianEscape).toMatchObject({ x: g.x, y: g.y });
    // Held through the roar, the run and the burrow, even once back on their feet.
    // (The roar's blast slides them back while they are down; once up they stand still.)
    sim.setKey("ArrowLeft", true);
    let walked = 0, stood = 0;
    for (let i = 0; i < 200 && sim.enemies.includes(g); i++) {
      const before = { x: sim.hero.x, y: sim.hero.y, down: sim.hero.knockdownTimer > 0 };
      sim.step();
      if (sim.enemies.includes(g)) expect(sim.guardianEscape).not.toBeNull();
      if (!before.down && sim.hero.knockdownTimer === 0) {
        stood++;
        walked += Math.hypot(sim.hero.x - before.x, sim.hero.y - before.y);
      }
    }
    expect(sim.enemies).not.toContain(g);
    expect(sim.guardianEscape).toBeNull();
    expect(stood).toBeGreaterThan(20);
    expect(walked).toBe(0);
    // A beat for the camera to come back, then the hero moves again.
    const settled = { x: sim.hero.x, y: sim.hero.y };
    for (let i = 0; i < 60; i++) sim.step();
    expect(Math.hypot(sim.hero.x - settled.x, sim.hero.y - settled.y)).toBeGreaterThan(4);
  });

  it("fights to the death once it is low, and winning ends the hunt", () => {
    const sim = runOn(9);
    const g = toSanctum(sim);
    sim.guardian!.hp = g.hp = 300;
    const score = sim.score;
    // Low enough that one visit can finish it: no fleeing.
    (sim as unknown as { caveMode: { guardianFloor: number } }).caveMode.guardianFloor = 0;
    hit(sim, g, 400);
    expect(sim.guardian?.defeated).toBe(true);
    expect(sim.score).toBeGreaterThanOrEqual(score + GUARDIAN_SCORE);
    expect(nightBanner(9, true)).toContain("PROTECT THE LITTLE FIRE");
  });

  it("climbs out on night 9 with the health it has left, and hits harder than a Titan", () => {
    const titan = runOn(8).spawnBoss();
    const sim = runOn(9);
    const wounded = runOn(7);
    toSanctum(wounded);
    wounded.guardian!.hp = 500;
    const save = (() => {
      let out: LittleFireSave | null = null;
      if (wounded.cave) wounded.retreatFromCave();
      wounded.dismissStoryCard();
      for (let i = 0; i < 40; i++) wounded.step();
      wounded.dismissStoryCard();
      wounded.suspend();
      wounded.persist(s => { out = JSON.parse(JSON.stringify(s)); return true; });
      return out!;
    })();
    expect(save.guardian?.hp).toBe(500);
    const resumed = new LittleFireSim({ ...SIZE, save });
    resumed.continueRun();
    Object.assign(resumed, { day: 9 });
    const boss = resumed.spawnBoss();
    expect(boss).toMatchObject({ guardian: true, hp: 500, maxHp: GUARDIAN_HP });
    expect(boss.title).toBeTruthy();
    expect(boss.damage).toBeGreaterThan(titan.damage);
    expect(sim.spawnBoss().hp).toBe(GUARDIAN_HP);

    // Killing it on the surface wins the act too.
    (resumed as unknown as Internals).damageEnemy(boss, 600, 0, 1);
    expect(resumed.guardian?.defeated).toBe(true);
  });

  it("names the guardian on the Act III card", () => {
    const card = actCard(ACTS[2], { guardian: "GLOOM WARDEN" });
    expect(card?.lines[0]).toContain("THE GLOOM WARDEN HAS WOKEN");
    expect(card?.costs.join(" ")).toContain("DAY 9");
  });
});
