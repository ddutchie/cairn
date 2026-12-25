import { describe, expect, it } from "vitest";
import { DEMO_ARCADE_PROJECTS } from "../pixel/arcade-data";
import { NO_HUD } from "../pixel/hud";
import { newHeroBody, Player } from "./player";
import { GATHER_TICKS } from "./group";
import { LittleFireSim } from "./sim";

function run() {
  const sim = new LittleFireSim({ width: 640, height: 360, hud: NO_HUD, inputMode: "touch", projects: DEMO_ARCADE_PROJECTS });
  sim.startGame("range");
  return sim;
}

function join(sim: LittleFireSim, heroClass: Player["heroClass"], x: number, y: number): Player {
  const player = new Player(heroClass, newHeroBody(x, y, sim.surfaceZ(x, y), 100));
  sim.players.push(player);
  return player;
}

describe("players", () => {
  it("starts a solo run with one, and a new run with a fresh one", () => {
    const sim = run(), first = sim.local;
    expect(sim.players).toEqual([first]);
    expect(sim.hero).toBe(first.body);
    sim.weapon = "forge";
    sim.chill = 0.5;
    sim.startGame("melee");
    expect(sim.players).toEqual([sim.local]);
    expect(sim.local).not.toBe(first);
    expect(sim.hero).toBe(sim.local.body);
    expect([sim.heroClass, sim.weapon, sim.chill]).toEqual(["melee", "standard", 0]);
  });

  it("puts the local hero back after working as another, even when the work throws", () => {
    const sim = run(), friend = join(sim, "melee", 30, 38);
    const damage = sim.heroAttackDamage;
    sim.asPlayer(friend, () => {
      expect(sim.hero).toBe(friend.body);
      expect(sim.heroAttackDamage).not.toBe(damage);
      sim.armor = "delver";
    });
    expect(() => sim.asPlayer(friend, () => { throw new Error("no"); })).toThrow("no");
    expect(sim.hero).toBe(sim.local.body);
    expect([sim.armor, friend.armor, sim.heroAttackDamage]).toEqual(["clothes", "delver", damage]);
  });

  it("steers each hero by their own input", () => {
    const sim = run(), friend = join(sim, "melee", 40, 40);
    const me = { ...sim.hero }, them = { ...friend.body };
    friend.steer.x = 1;
    for (let i = 0; i < 20; i++) sim.step();
    expect(friend.body.x).toBeGreaterThan(them.x + 5);
    expect([sim.hero.x, sim.hero.y]).toEqual([me.x, me.y]);
    friend.steer.x = 0;
    const stopped = friend.body.x;
    sim.setKey("ArrowLeft", true);
    for (let i = 0; i < 20; i++) sim.step();
    expect(sim.hero.x).toBeLessThan(me.x - 5);
    expect(friend.body.x).toBe(stopped);
  });

  it("gives every hero the group's upgrades, each on their own class", () => {
    const sim = run(), friend = join(sim, "melee", 30, 38);
    sim.syncUpgradeStats();
    const before = sim.players.map(p => p.body.maxHp);
    sim.npcs.find(n => n.id === "wayfarer")!.level = 2;
    sim.syncUpgradeStats();
    expect(sim.players.map(p => p.body.maxHp)).toEqual(before.map(hp => hp + 50));
    expect(friend.body.maxHp).toBeGreaterThan(sim.hero.maxHp);
  });

  it("puts every hero back at the door after a cave, as hurt as they left it", () => {
    const sim = run();
    sim.discoverCave();
    Object.assign(sim.hero, sim.caveEntrance);
    const door = { x: sim.hero.x, y: sim.hero.y };
    const friend = join(sim, "melee", sim.hero.x + 5, sim.hero.y);
    expect(sim.enterCave()).toBe(true);
    sim.asPlayer(friend, () => sim.trips.answer(true));
    for (let i = 0; i < GATHER_TICKS; i++) sim.step();
    expect(sim.cave).not.toBeNull();
    Object.assign(friend.body, { x: 1, y: 2, hp: 33 });
    sim.startGame("range"); // leaves the cave first
    expect(friend.body.hp).toBe(33);
    expect(Math.hypot(friend.body.x - door.x, friend.body.y - door.y)).toBeLessThan(40);
  });
});
