import { describe, expect, it } from "vitest";
import { DEMO_DATA } from "../pixel/arcade-data";
import { actCard, ACTS } from "./acts";
import type { HeroClass } from "./models";
import { LittleFireSim, type Enemy } from "./sim";
import { BLINK_COOLDOWN, CLASS_SKILLS, skillsFor, skillTier } from "./skills";

const SIZE = { width: 233, height: 320 };

type Internals = {
  fireSystem: { damageToFire(damage: number): number };
  foeSystem: { strikeHero(damage: number): boolean; stepEnemies(): void };
  projectileSystem: { stepProjectiles(): void };
};
const inner = (sim: LittleFireSim) => sim as unknown as Internals;

/** A daytime run of `cls` on `day`, the hero sturdy and standing south of the fire. */
function runOn(cls: HeroClass, day: number) {
  const sim = new LittleFireSim({ ...SIZE, projects: DEMO_DATA.projects });
  sim.startGame(cls);
  Object.assign(sim, { day, nightsSurvived: day - 1 });
  Object.assign(sim.hero, { x: 0, y: 60, hp: 5000, maxHp: 5000 });
  sim.hero.z = sim.surfaceZ(0, 60);
  sim.enemies.length = 0;
  return sim;
}

/** A tough imp standing still at (x, y). */
function foeAt(sim: LittleFireSim, x: number, y: number, hp = 400): Enemy {
  const e = sim.spawnWaveEnemy("imp");
  Object.assign(e, { x, y, z: sim.surfaceZ(x, y), hp, maxHp: hp, speed: 0, attackCd: 999 });
  return e;
}

/** Flies the hero's shots until none are left (or `ticks` run out). */
function fly(sim: LittleFireSim, ticks = 80) {
  for (let i = 0; i < ticks && sim.projectiles.length; i++) inner(sim).projectileSystem.stepProjectiles();
}

describe("class skills", () => {
  it("come one per act, three from Act III on", () => {
    expect([1, 3, 4, 6, 7, 9, 10, 13].map(skillTier)).toEqual([1, 1, 2, 2, 3, 3, 3, 3]);
    expect(skillsFor("range", 1).map(k => k.id)).toEqual(["fire-arrows"]);
    expect(skillsFor("melee", 5).map(k => k.id)).toEqual(["throwing-axe", "shield-bash"]);
    expect(skillsFor("magic", 8).map(k => k.id)).toEqual(["chain-burst", "frost-ward", "ember-blink"]);
    for (const cls of ["range", "melee", "magic"] as const) {
      for (const k of CLASS_SKILLS[cls]) expect(`NEW SKILL · ${k.name}`.length + k.line.length).toBeLessThan(70);
    }
  });

  it("are named on each act card", () => {
    const card = actCard(ACTS[1], { skill: CLASS_SKILLS.range[1] });
    expect(card!.skill).toEqual({ name: "EXPLOSIVE TIPS", line: CLASS_SKILLS.range[1].line });
    const sim = new LittleFireSim({ ...SIZE, projects: DEMO_DATA.projects });
    sim.requestNewRun("melee");
    expect(sim.storyCard?.skill?.name).toBe("THROWING AXE");
  });

  it("mark a skill new with a dot on HERO until the sheet shows it, tagged NEW", () => {
    const sim = runOn("melee", 1);
    expect(sim.newSkill).toBe(false);
    Object.assign(sim, { day: 4 });
    expect(sim.newSkill).toBe(true);
    sim.sheetTab = "camp";
    sim.setKey("KeyC", true);
    expect(sim.showSheet).toBe(true);
    // The sheet opens on the hero, the new skill (II) tagged.
    expect(sim.sheetTab).toBe("hero");
    expect(sim.sheetFresh).toBe(2);
    expect(sim.newSkill).toBe(false);
    sim.setKey("KeyC", false);
    sim.setKey("KeyC", true);
    sim.setKey("KeyC", false);
    sim.setKey("KeyC", true);
    expect(sim.sheetFresh).toBe(0);
    // A resumed run has already seen its skills on the act card.
    const resumed = runOn("range", 1);
    Object.assign(resumed, { day: 7, nightsSurvived: 6 });
    resumed.suspend();
    let save: unknown;
    resumed.persist(s => { save = JSON.parse(JSON.stringify(s)); return true; });
    const next = new LittleFireSim({ ...SIZE, save });
    next.continueRun();
    expect(next.newSkill).toBe(false);
  });

  it("moves through the sheet's HERO, GEAR, CAMP, MAP and GFX tabs with Tab", () => {
    const sim = runOn("magic", 1);
    sim.setKey("KeyC", true);
    sim.setKey("KeyC", false);
    const seen: string[] = [];
    for (let i = 0; i < 5; i++) {
      seen.push(sim.sheetTab);
      sim.setKey("Tab", true);
      sim.setKey("Tab", false);
    }
    expect(seen).toEqual(["hero", "equipment", "camp", "map", "graphics"]);
    expect(sim.sheetTab).toBe("hero");
  });

  describe("Ranger", () => {
    it("sets a foe burning with a fire arrow", () => {
      const sim = runOn("range", 1);
      const e = foeAt(sim, 0, 110);
      expect(sim.performAction(e.x, e.y)).toBe(true);
      expect(sim.projectiles[0].burn).toBe(true);
      fly(sim);
      expect(e.burn).toBeTruthy();
      const hp = e.hp;
      for (let i = 0; i < 60; i++) inner(sim).foeSystem.stepEnemies();
      expect(e.hp).toBeLessThan(hp);
    });

    it("bursts on a hit with explosive tips, from Act II", () => {
      const early = runOn("range", 1);
      foeAt(early, 0, 110);
      const besideEarly = foeAt(early, 18, 112);
      early.performAction(0, 110);
      fly(early);
      expect(besideEarly.hp).toBe(400);

      const sim = runOn("range", 4);
      foeAt(sim, 0, 110);
      const beside = foeAt(sim, 18, 112);
      sim.performAction(0, 110);
      fly(sim);
      expect(beside.hp).toBeLessThan(400);
    });

    it("pins a ground foe with every fourth arrow, from Act III", () => {
      const sim = runOn("range", 7);
      const e = foeAt(sim, 0, 110, 5000);
      const ropes: boolean[] = [];
      for (let i = 0; i < 4; i++) {
        sim.hero.attackCd = 0;
        sim.performAction(e.x, e.y);
        ropes.push(!!sim.projectiles.at(-1)?.rope);
        fly(sim);
      }
      expect(ropes).toEqual([false, false, false, true]);
      expect(e.pinned).toBeGreaterThan(0);
      // A pinned foe holds its ground.
      Object.assign(e, { speed: 1, attackCd: 999 });
      const { x, y } = e;
      for (let i = 0; i < 20; i++) inner(sim).foeSystem.stepEnemies();
      expect(Math.hypot(e.x - x, e.y - y)).toBeLessThan(0.5);
    });
  });

  describe("Warden", () => {
    it("throws an axe at a foe out of reach, and it comes back", () => {
      const sim = runOn("melee", 1);
      const e = foeAt(sim, 0, 150);
      expect(sim.performAction()).toBe(true);
      const axe = sim.projectiles.find(p => p.axe);
      expect(axe).toBeTruthy();
      // One axe: no second throw while it is out.
      sim.hero.attackCd = 0;
      sim.performAction();
      expect(sim.projectiles.filter(p => p.axe)).toHaveLength(1);
      for (let i = 0; i < 40 && !axe!.returning; i++) inner(sim).projectileSystem.stepProjectiles();
      expect(e.hp).toBeLessThan(400);
      expect(axe!.returning).toBe(true);
      fly(sim, 200);
      expect(sim.projectiles).toHaveLength(0);
    });

    it("swings rather than throws at a foe in the blade's reach", () => {
      const sim = runOn("melee", 1);
      const e = foeAt(sim, 0, 75);
      sim.performAction();
      expect(sim.projectiles).toHaveLength(0);
      expect(e.hp).toBeLessThan(400);
    });

    it("breaks a wind-up with a shield bash, from Act II", () => {
      for (const [day, broken] of [[1, false], [4, true]] as const) {
        const sim = runOn("melee", day);
        const e = foeAt(sim, 0, 72);
        Object.assign(e, { windup: 20, windupMax: 24, attackCd: 0 });
        sim.performAction(e.x, e.y);
        expect(!e.windup).toBe(broken);
      }
      const sim = runOn("melee", 4);
      const titan = sim.spawnBoss();
      Object.assign(titan, { x: 0, y: 76, z: sim.surfaceZ(0, 76) });
      const brain = titan.brain as { slamWindup: number; slamRecover: number };
      brain.slamWindup = 30;
      sim.performAction(titan.x, titan.y);
      expect(brain.slamWindup).toBe(0);
      expect(brain.slamRecover).toBeGreaterThan(0);
    });

    it("shields the fire while standing by it, from Act III", () => {
      const sim = runOn("melee", 7);
      const away = inner(sim).fireSystem.damageToFire(20);
      Object.assign(sim.hero, { x: 0, y: 30 });
      expect(sim.hearthShieldUp).toBe(true);
      expect(inner(sim).fireSystem.damageToFire(20)).toBeLessThan(away);
      const early = runOn("melee", 4);
      Object.assign(early.hero, { x: 0, y: 30 });
      expect(early.hearthShieldUp).toBe(false);
    });
  });

  describe("Mystic", () => {
    it("chains a burst on to a foe beyond its splash", () => {
      const sim = runOn("magic", 1);
      const first = foeAt(sim, 0, 120);
      const second = foeAt(sim, 60, 120);
      sim.performAction(first.x, first.y);
      fly(sim);
      expect(first.hp).toBeLessThan(400);
      expect(second.hp).toBeLessThan(400);
    });

    it("slows foes inside its frost ward, from Act II", () => {
      const moved = (day: number) => {
        const sim = runOn("magic", day);
        Object.assign(sim.hero, { x: 120, y: 120 });
        sim.hero.z = sim.surfaceZ(120, 120);
        const e = foeAt(sim, 150, 120);
        Object.assign(e, { speed: 0.6, aggroTimer: 999 });
        const x0 = e.x, y0 = e.y;
        for (let i = 0; i < 6; i++) inner(sim).foeSystem.stepEnemies();
        return Math.hypot(e.x - x0, e.y - y0);
      };
      expect(moved(4)).toBeLessThan(moved(1) * 0.7);
    });

    it("blinks clear of a blow, then not again until the blink is ready, from Act III", () => {
      const sim = runOn("magic", 7);
      foeAt(sim, 0, 75);
      const { x, y } = sim.hero;
      inner(sim).foeSystem.strikeHero(30);
      expect(sim.hero.hp).toBe(5000);
      expect(Math.hypot(sim.hero.x - x, sim.hero.y - y)).toBeGreaterThan(20);
      expect(sim.hero.blinkCd).toBe(BLINK_COOLDOWN);
      inner(sim).foeSystem.strikeHero(30);
      expect(sim.hero.hp).toBeLessThan(5000);
    });
  });
});
