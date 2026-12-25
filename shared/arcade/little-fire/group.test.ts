import { describe, expect, it } from "vitest";
import { NO_HUD } from "../pixel/hud";
import { FALLEN_TICKS, GROUP_PAUSE, LIFT_HP, LIFT_TICKS } from "./group";
import { Autopilot } from "./autopilot";
import type { HeroClass } from "./models";
import { CYCLE_FRAMES } from "./tuning";
import { LittleFireSim, type Enemy } from "./sim";

function group(...friends: HeroClass[]) {
  const sim = new LittleFireSim({ width: 480, height: 270, hud: NO_HUD, standalone: true });
  sim.standaloneSeed = 1;
  sim.startGame("range");
  sim.storyCard = null;
  const joined = friends.map(cls => sim.addPlayer(cls));
  return { sim, joined };
}

function place(sim: LittleFireSim, body: { x: number; y: number; z: number }, x: number, y: number) {
  Object.assign(body, { x, y, z: sim.surfaceZ(x, y) });
}

function foe(sim: LittleFireSim, x: number, y: number): Enemy {
  const e = sim.spawnWaveEnemy("imp");
  Object.assign(e, { x, y, z: sim.surfaceZ(x, y), hp: 9000 });
  return e;
}

const steps = (sim: LittleFireSim, n: number) => { for (let i = 0; i < n; i++) sim.step(); };
const strike = (sim: LittleFireSim, who: LittleFireSim["local"]) => sim.asPlayer(who, () => { sim.hero.hp = 1; sim.strikeTree({ ...sim.trees[0], x: sim.hero.x, y: sim.hero.y }); });

describe("a group", () => {
  it("has foes hunt the nearest hero, and hold to them until another is clearly nearer", () => {
    const { sim, joined: [friend] } = group("melee");
    sim.setPhase("night");
    sim.enemies.length = 0;
    place(sim, sim.hero, -60, 40);
    place(sim, friend.body, 60, 40);
    const e = foe(sim, 90, 60);
    sim.step();
    expect(e.prey).toBe(friend.id);
    place(sim, sim.hero, e.x - 28, e.y);
    place(sim, friend.body, e.x + 32, e.y);
    sim.step();
    expect(e.prey).toBe(friend.id);
    place(sim, sim.hero, e.x - 12, e.y);
    sim.step();
    expect(e.prey).toBe(sim.local.id);
  });

  it("lets a fallen hero be lifted by a friend who stands close", () => {
    const { sim, joined: [friend] } = group("melee");
    place(sim, friend.body, sim.hero.x + 150, sim.hero.y);
    strike(sim, sim.local);
    expect([sim.state, sim.hero.hp, sim.heroDown]).toEqual(["play", 0, true]);
    expect(sim.performAction()).toBe(false);
    steps(sim, 60);
    expect(sim.local.lift).toBe(0);
    place(sim, friend.body, sim.hero.x + 10, sim.hero.y);
    steps(sim, LIFT_TICKS + 1);
    expect([sim.heroDown, sim.hero.hp]).toEqual([false, Math.round(sim.hero.maxHp * LIFT_HP)]);
  });

  it("leaves a hero nobody reached in time to wake by the fire at dawn", () => {
    const { sim, joined: [friend] } = group("melee");
    strike(sim, friend);
    friend.body.wood = 5;
    friend.fallen = FALLEN_TICKS;
    place(sim, friend.body, sim.hero.x + 10, sim.hero.y);
    steps(sim, LIFT_TICKS + 10);
    expect([friend.fallen, friend.body.hp]).toEqual([FALLEN_TICKS, 0]);
    sim.cycleTick = CYCLE_FRAMES - 1;
    steps(sim, 2);
    expect(sim.day).toBe(2);
    expect(friend.fallen).toBe(0);
    expect(friend.body.hp).toBeGreaterThan(0);
    expect(friend.body.wood).toBe(0);
    expect(Math.hypot(friend.body.x, friend.body.y)).toBeLessThan(60);
  });

  it("is lost once everyone is down, and a lone hero's fall still ends the run", () => {
    const { sim, joined: [friend] } = group("melee");
    strike(sim, friend);
    expect(sim.state).toBe("play");
    strike(sim, sim.local);
    expect(sim.state).toBe("over");
    const solo = group().sim;
    strike(solo, solo.local);
    expect(solo.state).toBe("over");
  });

  it("goes on behind one player's panels, with their hero standing still", () => {
    const { sim, joined: [friend] } = group("melee");
    for (const open of ["showMap", "showSheet", "showSettings"] as const) {
      sim[open] = true;
      sim.moveTarget = { x: sim.hero.x + 80, y: sim.hero.y };
      friend.steer.x = 1;
      const at = sim.hero.x, them = friend.body.x, tick = sim.cycleTick;
      steps(sim, 5);
      expect(sim.hero.x).toBe(at);
      expect(friend.body.x).not.toBe(them);
      expect(sim.cycleTick).not.toBe(tick);
      sim[open] = false;
      friend.steer.x = 0;
      sim.moveTarget = null;
    }
    const solo = group().sim, tick = solo.cycleTick;
    solo.showMap = true;
    steps(solo, 5);
    expect(solo.cycleTick).toBe(tick);
  });

  it("waits on a dawn card only so long", () => {
    const { sim } = group("melee");
    sim.storyCard = { kind: "act", title: "ACT", accent: "#ffffff", lines: ["A"] } as NonNullable<LittleFireSim["storyCard"]>;
    sim.storyCardAt = sim.t;
    const tick = sim.cycleTick;
    steps(sim, GROUP_PAUSE - 5);
    expect([!!sim.storyCard, sim.cycleTick]).toEqual([true, tick]);
    steps(sim, 10);
    expect(sim.storyCard).toBeNull();
    expect(sim.cycleTick).not.toBe(tick);
  });

  it("flies each arrow as whoever loosed it", () => {
    const { sim, joined: [friend] } = group("magic");
    sim.asPlayer(friend, () => sim.performAction(friend.body.x + 80, friend.body.y));
    const shot = sim.projectiles.at(-1)!;
    expect([shot.cls, shot.by]).toEqual(["magic", friend.id]);
    sim.performAction(sim.hero.x + 80, sim.hero.y);
    expect([sim.projectiles.at(-1)!.cls, sim.projectiles.at(-1)!.by]).toEqual(["range", undefined]);
  });

  it("gives a friend's drop of wood to them, and never saves over a solo run", () => {
    const { sim, joined: [friend] } = group("melee");
    place(sim, friend.body, 70, 50);
    const mine = sim.hero.wood;
    sim.drops.push({ x: 70, y: 50, z: friend.body.z, vx: 0, vy: 0, vz: 0, amount: 1, life: 600 } as unknown as LittleFireSim["drops"][number]);
    steps(sim, 40);
    expect(sim.hero.wood).toBe(mine);
    expect(friend.body.wood).toBeGreaterThan(0);
    sim.suspend();
    expect((sim as unknown as { pendingSave: unknown }).pendingSave).toBeUndefined();
  });

  it("has more raiders, a tougher boss and a hungrier fire the more there are", () => {
    const night = (...friends: HeroClass[]) => {
      const { sim } = group(...friends);
      const from = sim.fire.fuel;
      sim.step();
      const burnt = from - sim.fire.fuel;
      sim.setPhase("night");
      const wave = (sim as unknown as { waveBudget: number }).waveBudget;
      return { wave, boss: sim.spawnBoss().maxHp, burnt };
    };
    const one = night(), two = night("melee"), three = night("melee", "magic");
    expect([two.wave, three.wave]).toEqual([Math.round(one.wave * 1.5), Math.round(one.wave * 1.9)]);
    expect(two.boss / one.boss).toBeCloseTo(1.7, 1);
    expect(three.boss / one.boss).toBeCloseTo(2.3, 1);
    expect(two.burnt / one.burnt).toBeCloseTo(1.15, 3);
    expect(three.burnt / one.burnt).toBeCloseTo(1.3, 3);
  });

  it("hears what a friend does from where they stand, not as the player's own", () => {
    const { sim, joined: [friend] } = group("magic");
    sim.events.length = sim.soundCues.length = 0;
    sim.asPlayer(friend, () => sim.performAction(friend.body.x + 80, friend.body.y));
    expect(sim.events).toEqual([]);
    expect(sim.soundCues.map(c => c.event)).toContain("fire-magic");
  });

  it("reaches dawn of day 4 with autopilots at both heroes, one of them knocked down on the way", () => {
    const { sim } = group();
    const friend = sim.addPlayer("melee", new Autopilot()), bot = new Autopilot();
    let lifted = false;
    for (let i = 0; i < CYCLE_FRAMES * 4 && sim.state === "play" && sim.day < 4; i++) {
      if (i === 2000) strike(sim, friend);
      bot.tick(sim);
      sim.step();
      if (i > 2000 && i < 2000 + FALLEN_TICKS) lifted ||= !friend.fallen;
      sim.events.length = sim.soundCues.length = 0;
    }
    expect([sim.state, sim.day, lifted]).toEqual(["play", 4, true]);
    expect(sim.players.every(p => p.body.hp > 0)).toBe(true);
  });
});
