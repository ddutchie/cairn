import { describe, expect, it } from "vitest";
import { NO_HUD } from "../pixel/hud";
import { Autopilot, TripBot } from "./autopilot";
import { ASK_AGAIN_TICKS, ASK_TICKS, ELBOW_ROOM, FALLEN_TICKS, GATHER_TICKS, LIFT_TICKS, MIND_TICKS } from "./group";
import { equipFor } from "./loadout";
import type { HeroClass } from "./models";
import { enterRealm, type RoomRealmId } from "./realm-start";
import { LittleFireSim } from "./sim";

/** A group on `day` with the first hero at the cavern's mouth. Friends hold still unless `minds`. */
function atMouth(day: number, friends: HeroClass[], minds = false) {
  const sim = new LittleFireSim({ width: 480, height: 270, hud: NO_HUD, standalone: true });
  sim.standaloneSeed = 1;
  sim.startGame("range");
  sim.day = day;
  const joined = friends.map(cls => sim.addPlayer(cls, minds ? new Autopilot() : undefined));
  sim["eachPlayer"](() => equipFor(sim, day, "par"));
  sim.storyCard = null;
  sim.fire.fuel = 90;
  sim.discoverCave();
  Object.assign(sim.hero, sim.caveEntrance!);
  sim.enemies.length = 0;
  return { sim, joined };
}

const steps = (sim: LittleFireSim, n: number) => { for (let i = 0; i < n; i++) sim.step(); };
const press = (sim: LittleFireSim, code: string) => { sim.setKey(code, true); sim.setKey(code, false); };
/** Everything a trip must put back. */
const valley = (sim: LittleFireSim) => JSON.stringify([sim.day, sim.phase, sim.cycleTick, sim.weather, sim.trees, sim.enemies, sim.drops, sim.torches, sim.npcs.map(n => [n.x, n.y])]);

describe("heroes side by side", () => {
  it("ease apart when they stand in one spot, in the valley, a cavern and the camp, and never into rock", () => {
    for (const where of ["valley", "cave", "camp"] as const) {
      const { sim, joined: [friend] } = atMouth(13, ["melee"]);
      sim.trips.together = (_plan, _holds, go) => go();
      if (where === "cave") sim.enterCave(); else if (where === "camp") enterRealm(sim, "camp"); else Object.assign(sim.hero, { x: 0, y: 40 });
      sim.enemies.length = 0;
      const { hero } = sim;
      Object.assign(friend.body, { x: hero.x, y: hero.y, z: hero.z });
      steps(sim, 60);
      expect(Math.hypot(hero.x - friend.body.x, hero.y - friend.body.y), where).toBeGreaterThan(ELBOW_ROOM - 1.5);
      if (where !== "camp") for (const { body } of sim.players) expect(sim.canWalkTo(body.x, body.y, false, body.z), where).toBe(true);
    }
  });

  it("lets one walk past another who stands in the way", () => {
    const { sim, joined: [friend] } = atMouth(3, ["melee"]);
    sim.enemies.length = 0;
    Object.assign(sim.hero, { x: -40, y: 40 }); Object.assign(friend.body, { x: 0, y: 40 });
    sim.setKey("KeyD", true);
    steps(sim, 120);
    expect(sim.hero.x).toBeGreaterThan(friend.body.x);
  });
});

describe("a trip together", () => {
  it("asks everyone, then takes them all from the door", () => {
    const { sim, joined: [friend] } = atMouth(3, ["melee"]);
    expect(sim.enterCave()).toBe(true);
    expect([sim.cave, sim.trips.ask?.by]).toEqual([null, sim.local]);
    steps(sim, MIND_TICKS + 60);
    // The valley runs on while they think, and nobody answers for a player.
    expect([sim.cave, sim.trips.ask!.going]).toEqual([null, null]);
    sim.asPlayer(friend, () => sim.trips.answer(true));
    steps(sim, GATHER_TICKS);
    expect(sim.cave).not.toBeNull();
    expect(sim.trips.ask).toBeNull();
    const [a, b] = sim.players.map(p => p.body);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(36);
    sim.leaveCave();
    const mouth = sim.caveEntrance!;
    for (const { body } of sim.players) expect(Math.hypot(body.x - mouth.x, body.y - mouth.y)).toBeLessThan(50);
  });

  it("stays for one no, and holds the asker off a while", () => {
    const { sim, joined: [friend] } = atMouth(3, ["melee"]);
    sim.enterCave();
    sim.asPlayer(friend, () => sim.trips.answer(true));
    steps(sim, 60);
    // A yes can be taken back until they go.
    sim.asPlayer(friend, () => sim.trips.answer(false));
    steps(sim, GATHER_TICKS);
    expect([sim.cave, sim.trips.ask]).toEqual([null, null]);
    expect(sim.enterCave()).toBe(false);
    steps(sim, ASK_AGAIN_TICKS);
    expect(sim.enterCave()).toBe(true);
    // Nobody answers: that is a no as well.
    steps(sim, ASK_TICKS + 1);
    expect([sim.cave, sim.trips.ask]).toEqual([null, null]);
  });

  it("is off once the asker walks away, night falls or a friend goes down", () => {
    for (const spoil of [
      (sim: LittleFireSim) => { sim.hero.x += 200; },
      (sim: LittleFireSim) => sim.setPhase("night"),
      (sim: LittleFireSim) => { sim.players[1].fallen = 1; },
    ]) {
      const { sim } = atMouth(3, ["melee"]);
      sim.enterCave();
      spoil(sim);
      sim.step();
      expect([sim.cave, sim.trips.ask]).toEqual([null, null]);
    }
  });

  it("is answered with Y and N, and leaves the clock key alone", () => {
    const { sim, joined: [friend] } = atMouth(3, ["melee"]);
    const mouth = sim.caveEntrance!;
    const ask = () => { Object.assign(friend.body, mouth); return sim.asPlayer(friend, () => sim.enterCave()); };
    expect(ask()).toBe(true);
    press(sim, "KeyN");
    expect([sim.trips.ask, sim.phase]).toEqual([null, "day"]);
    steps(sim, ASK_AGAIN_TICKS);
    expect(ask()).toBe(true);
    press(sim, "KeyY");
    expect(sim.trips.ask!.going).toBe(GATHER_TICKS);
  });

  it("holds one question at a time, and the asker can call it off", () => {
    const { sim, joined: [friend] } = atMouth(3, ["melee"]);
    Object.assign(friend.body, sim.caveEntrance!);
    sim.enterCave();
    sim.asPlayer(friend, () => sim.enterCave());
    expect([sim.trips.ask!.by, sim.trips.ask!.yes.size]).toEqual([sim.local, 1]);
    sim.enterCave();
    expect([sim.trips.ask, sim.cave]).toEqual([null, null]);
    // Calling it off costs no wait.
    sim.enterCave();
    expect(sim.trips.ask).not.toBeNull();
  });

  it("never asks a hero who is alone", () => {
    const { sim } = atMouth(3, []);
    expect(sim.enterCave()).toBe(true);
    expect(sim.cave).not.toBeNull();
  });

  it("lets the fallen be lifted at any time below, and sends everyone home when all are down", () => {
    const { sim, joined: [friend] } = atMouth(3, ["melee"], true);
    sim.enterCave();
    steps(sim, MIND_TICKS + GATHER_TICKS + 1);
    friend.mind = undefined;
    sim.enemies.length = 0;
    friend.fallen = FALLEN_TICKS;
    friend.body.hp = 0;
    Object.assign(friend.body, { x: sim.hero.x + 10, y: sim.hero.y });
    steps(sim, LIFT_TICKS + 1);
    expect(friend.fallen).toBe(0);
    for (const player of sim.players) sim.asPlayer(player, () => { sim.hero.hp = 0; sim["endRun"]("", "hero"); });
    expect([sim.state, sim.heroFalling]).toEqual(["play", true]);
    steps(sim, 400);
    expect(sim.cave).toBeNull();
    for (const { fallen, body } of sim.players) {
      expect([fallen, body.hp > 0, body.knockdownTimer]).toEqual([0, true, 0]);
      expect(Math.hypot(body.x, body.y)).toBeLessThan(60);
    }
  });

  it("clears a cavern, each hero with their own relic, and finds the valley as it was", () => {
    const { sim, joined: [friend] } = atMouth(4, ["melee"], true);
    sim.enterCave();
    let before = "", ticks = 0;
    while (!sim.cave && ticks++ < 600) { before = valley(sim); sim.step(); }
    const relics = sim.players.map(p => p.relics.length), bot = new TripBot();
    for (ticks = 0; ticks < 60 * 240 && sim.cave; ticks++) { bot.step(sim); if (sim.cave) sim.step(); }
    expect(sim.cave).toBeNull();
    expect(sim.heroFalling).toBe(false);
    expect(valley(sim)).toBe(before);
    expect(sim.players.map(p => p.relics.length)).toEqual(relics.map(n => Math.min(3, n + 1)));
    expect(friend.dropHop).toBeNull();
  }, 30000);

  it.each<RoomRealmId>(["bifrost", "svartalfheim", "muspelheim", "niflheim", "jotunheim", "helheim"])("goes through %s and home", id => {
    const { sim } = atMouth(13, ["melee"], true);
    const { together } = sim.trips, before = valley(sim);
    sim.trips.together = (_plan, _holds, go) => go();
    expect(enterRealm(sim, id)).toBe(true);
    sim.trips.together = together;
    const bot = new TripBot();
    let won = false;
    for (let ticks = 0; ticks < 60 * 240 && sim.realm; ticks++) {
      won ||= !!sim.realm.rooms?.met || sim.realmSystem.helBargainOpen;
      if (sim.realmSystem.helBargainOpen) sim.realmSystem.chooseHelBargain("keep");
      else bot.step(sim);
      sim.step();
    }
    expect([sim.realm, won, sim.heroFalling]).toEqual([null, true, false]);
    expect(valley(sim)).toBe(before);
    for (const { body } of sim.players) expect(Math.hypot(body.x, body.y)).toBeLessThan(60);
  }, 30000);
});
