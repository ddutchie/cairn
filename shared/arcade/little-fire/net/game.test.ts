import { describe, expect, it } from "vitest";
import { Autopilot, TripBot } from "../autopilot";
import { equipFor } from "../loadout";
import type { HeroClass } from "../models";
import { enterRealm } from "../realm-start";
import { LittleFireSim } from "../sim";
import { NO_HUD } from "../../pixel/hud";
import { ORDERS } from "./orders";
import { differences, netGame, picture } from "./test-game";

const THREE: HeroClass[] = ["range", "magic", "melee"];
type Game = ReturnType<typeof netGame>;

/** Every guest's world against the host's, once nothing is on its way. */
const same = (game: Game): void => {
  game.settle();
  for (const { sim } of game.guests) expect(differences(picture(game.hostSim), picture(sim))).toEqual([]);
};
const bots = (game: Game): (() => void) => {
  const valley = game.guests.map(() => new Autopilot()), mine = new Autopilot();
  game.guests.forEach((guest, i) => { guest.before = sim => valley[i].tick(sim); });
  return () => mine.tick(game.hostSim);
};
const still = (game: Game): void => { game.hostSim.storyCard = null; game.hostSim.enemies.length = 0; };
/** Set a guest's hero down somewhere, as if they had walked there. */
const stand = (game: Game, i: number, at: { x: number; y: number }): void => {
  Object.assign(game.hostSim.players[i].body, { x: at.x, y: at.y });
  game.run(90);
};

describe("a group's game over the network", () => {
  it("is the same on every device after a night of bad connection", () => {
    const game = netGame(THREE, { seed: 3 });
    game.hostSim.day = 6;
    game.run(7200, bots(game));
    expect(game.hostSim.foesSlain).toBeGreaterThan(5);
    same(game);
  }, 30_000);

  it("moves a guest's hero at once, and ends where the host has it", () => {
    const game = netGame(["range", "melee"]), [{ sim }] = game.guests;
    game.run(60);
    still(game);
    const from = { ...sim.local.body };
    sim["keys"].add("KeyD");
    game.run(3);
    expect(sim.local.body.x).toBeGreaterThan(from.x);
    game.run(60);
    sim["keys"].clear();
    game.run(60);
    const theirs = game.hostSim.players[1].body;
    expect(theirs.x).toBeGreaterThan(from.x + 40);
    expect(Math.hypot(sim.local.body.x - theirs.x, sim.local.body.y - theirs.y)).toBeLessThan(1.5);
  });

  it("takes everyone through a realm and home to the valley as it was", () => {
    const game = netGame(THREE, { seed: 1 }), { hostSim } = game;
    hostSim.day = 13;
    hostSim["eachPlayer"](() => equipFor(hostSim, 13, "par"));
    hostSim.fire.fuel = 90;
    still(game);
    game.run(60);
    const ask = hostSim.trips.together;
    hostSim.trips.together = (_plan, _holds, go) => go();
    expect(enterRealm(hostSim, "bifrost")).toBe(true);
    hostSim.trips.together = ask;
    const all = [hostSim, ...game.guests.map(g => g.sim)], trips = all.map(() => new TripBot());
    const clock = hostSim.cycleTick;
    game.run(120);
    expect(all.map(sim => sim.realm?.kind)).toEqual(["bifrost", "bifrost", "bifrost"]);
    for (let i = 0; i < 200 && hostSim.realm; i++) {
      game.run(60, () => all.forEach((sim, k) => {
        if (sim.trips.ask && !sim.trips.ask.yes.has(sim.local)) sim.trips.answer(true);
        if (sim.realm && !sim.storyCard) trips[k].step(sim);
      }));
    }
    game.run(60);
    expect(all.map(sim => sim.realm)).toEqual([null, null, null]);
    expect(hostSim.cycleTick).toBeLessThan(clock + 200);
    same(game);
  }, 30_000);

  it("asks everyone at the door, and goes only when all say yes", () => {
    for (const yes of [true, false]) {
      const game = netGame(THREE, { seed: 2 }), { hostSim } = game, [a, b] = game.guests.map(g => g.sim);
      game.run(60);
      still(game);
      hostSim.day = 3;
      hostSim.discoverCave();
      stand(game, 1, hostSim.caveEntrance!);
      expect(a.enterCave()).toBe(true);
      game.run(60);
      // The guest who asked, seen the same from every device.
      for (const sim of [hostSim, a, b]) expect(sim.trips.ask?.by.id).toBe(1);
      hostSim.trips.answer(true);
      b.trips.answer(yes);
      game.run(500);
      expect([hostSim, a, b].map(sim => !!sim.cave)).toEqual([yes, yes, yes]);
      expect(hostSim.trips.ask).toBeNull();
      // A guest shows its own blow before the host has it: compare with no fight on.
      still(game);
      game.run(30);
      same(game);
    }
  });

  it("refuses what a guest's hero cannot reach or pay for", () => {
    const game = netGame(["range", "melee"], { seed: 4 }), { hostSim } = game, [guest] = game.guests;
    game.run(60);
    still(game);
    const far = hostSim.npcs[0], friend = hostSim.players[1].body, fuel = hostSim.fire.fuel;
    friend.x = 900; friend.y = 900; friend.wood = 0;
    game.run(60);
    const level = far.level;
    // Straight to the host, past the checks on the guest's own device.
    for (const name of Object.keys(ORDERS)) guest.game["ask"](name as keyof typeof ORDERS, "upgrade");
    guest.game["ask"]("constructor" as never);
    game.run(90);
    expect([hostSim.fire.fuel <= fuel, far.level, hostSim.torches.length, !!hostSim.cave, !!hostSim.realm, friend.wood]).toEqual([true, level, 0, false, false, 0]);
  });

  it("feeds the shared fire from a guest's own wood", () => {
    const game = netGame(["range", "melee"], { seed: 4 }), { hostSim } = game, [{ sim }] = game.guests;
    game.run(60);
    still(game);
    hostSim.fire.fuel = 30;
    hostSim.players[1].body.wood = 10;
    stand(game, 1, { x: hostSim.fire.x, y: hostSim.fire.y + 24 });
    expect(sim.canFeedFire).toBe(true);
    const before = hostSim.fire.fuel;
    sim.feedFire();
    game.run(60);
    expect(hostSim.fire.fuel).toBeGreaterThan(before);
    expect(sim.local.body.wood).toBeLessThan(10);
    same(game);
  });

  it("waits for all to read the dawn card", () => {
    const game = netGame(THREE, { seed: 5 }), { hostSim } = game, [a, b] = game.guests.map(g => g.sim);
    game.run(60);
    still(game);
    hostSim["openStoryCard"]({ kind: "act", title: "TEST", accent: "#ffffff", lines: ["A"] } as never);
    game.run(200);
    for (const sim of [hostSim, a, b]) expect(sim.storyCard?.title).toBe("TEST");
    a.dismissStoryCard();
    hostSim.dismissStoryCard();
    game.run(60);
    expect(b.storyCard?.title).toBe("TEST");
    expect(a.awaited).toBe(b.local.name);
    b.dismissStoryCard();
    game.run(60);
    for (const sim of [hostSim, a, b]) expect(sim.storyCard).toBeNull();
  });

  it("swears the oath most of the group wants", () => {
    const game = netGame(THREE, { seed: 5 }), { hostSim } = game, all = [hostSim, ...game.guests.map(g => g.sim)];
    hostSim.day = 5;
    game.run(60);
    still(game);
    hostSim["offerOaths"]();
    game.run(60);
    const offered = [...hostSim.oathChoices!];
    for (const sim of all) expect(sim.oathChoices).toEqual(offered);
    all[0].swearOath(0);
    all[1].swearOath(1);
    game.run(60);
    expect(all[1].awaited).toBe(all[2].local.name);
    all[2].swearOath(1);
    game.run(60);
    for (const sim of all) { expect(sim.oathChoices).toBeNull(); expect(sim.oaths).toEqual([offered[1]]); }
    same(game);
  });

  it("gives the sim back whole when the game ends", () => {
    const own = (sim: LittleFireSim) => [sim, sim.trips, sim["soundSystem"], sim["particleSystem"], sim.realmSystem, sim["rimSystem"], sim["wandererSystem"]]
      .map(part => Object.keys(part).filter(key => typeof (part as unknown as Record<string, unknown>)[key] === "function").sort());
    const fresh = own(new LittleFireSim({ width: 480, height: 270, hud: NO_HUD, standalone: true }));
    const game = netGame(["range", "melee"]);
    game.run(60);
    game.host.end();
    game.guests[0].game.end();
    expect(own(game.hostSim)).toEqual(fresh);
    expect(own(game.guests[0].sim)).toEqual(fresh);
  });
});
