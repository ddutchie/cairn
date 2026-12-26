import { describe, expect, it } from "vitest";
import { makeCam3D, worldToScreen } from "../../pixel/raster3d";
import { CAVE_TILE, caveTileKey } from "../cave";
import { PULL_LOWER, STAGE_SHOT, tripPull } from "../trip-camera";
import { middleOf } from "./couch";
import { couch } from "./test-couch";

describe("two players at one screen", () => {
  it("lets a second controller join from the title, with a hero in hand, and starts when both are ready", () => {
    const c = couch();
    c.first.seat.hear({ type: "couch", is: "waiting", button: "A" });
    expect(c.first.sim.couchWaiting).toBe("A");
    c.first.seat.hear({ type: "couch", is: "knock" });
    // Long past when a game online would have given up on meeting anyone, or gone without the slowest.
    c.pass(60);
    const heroes = c.first.fellowship.friends.map(f => f.hero);
    expect(new Set(heroes).size).toBe(2);
    expect(heroes).not.toContain(null);
    expect([c.first, c.second].map(one => one.fellowship.stage)).toEqual(["gathering", "gathering"]);
    expect(c.first.fellowship.countdown).toBeNull();
    c.first.fellowship.setReady(true); c.pass(1);
    expect(c.first.fellowship.stage).toBe("gathering");
    c.second.fellowship.setReady(true); c.pass(2);
    expect([c.first, c.second].map(one => [one.fellowship.stage, one.fellowship.hosting])).toEqual([["playing", true], ["playing", false]]);
    // Nobody else was ever looked for.
    expect(c.wishes).toEqual([]);
  });

  it("shares one camera while they are close, and splits only when they part, without flickering", () => {
    const c = couch();
    c.begin();
    c.put([-60, 60], [60, 60]); c.pass(2);
    expect(c.view).toBe("joined");
    expect([c.first.sim.W, c.second.sim.W]).toEqual([320, 320]);
    c.put([-300, 60], [300, 60]); c.pass(2);
    expect(c.view).toBe("split");
    // Nearer, but not yet clearly together.
    c.put([-230, 60], [230, 60]); c.pass(2);
    expect(c.view).toBe("split");
    c.put([-40, 60], [40, 60]); c.pass(2);
    expect(c.view).toBe("joined");
    const changes = c.views.length;
    for (let i = 0; i < 20; i++) { c.put([i % 2 ? -300 : -40, 60], [i % 2 ? 300 : 40, 60]); c.pass(0.1); }
    expect(c.views.length - changes).toBeLessThanOrEqual(2);
  });

  it("shows a camp's card to the one who traded, and puts it away when they walk off", () => {
    const c = couch();
    c.begin();
    const camp = c.first.sim.npcs[0];
    c.put([-300, 60], [camp.x + 25, camp.y]); c.pass(1);
    const { sim } = c.second;
    expect([c.first.sim.hears(camp), sim.hears(camp)]).toEqual([false, true]);
    sim.npcUnlock = { npc: sim.npcs[0], reward: "" };
    c.pass(1);
    expect(sim.npcUnlock).not.toBeNull();
    expect(c.first.sim.npcUnlock).toBeNull();
    c.put([-300, 60], [camp.x + 200, camp.y]); c.pass(1);
    expect(sim.npcUnlock).toBeNull();
  });

  it("gives the screen back when either leaves", () => {
    for (const who of ["first", "second"] as const) {
      const c = couch();
      c.begin();
      c.put([-60, 60], [60, 60]); c.pass(2);
      c[who].fellowship.leave(); c.pass(1);
      expect([c.second, c.first.sim.couch, c.first.sim.W]).toEqual([null, null, 640]);
      // The one who stays plays on, with the other hero to help.
      expect(c.first.sim.state).toBe(who === "first" ? "title" : "play");
      if (who === "second") expect(c.first.sim.players.filter(p => p.mind)).toHaveLength(1);
    }
  });

  it("goes back to the title when one walks away from choosing heroes", () => {
    const c = couch();
    c.first.seat.hear({ type: "couch", is: "knock" });
    c.pass(1);
    c.second.fellowship.leave(); c.pass(1);
    expect([c.second, c.first.fellowship.stage, c.first.sim.state]).toEqual([null, "off", "title"]);
    // And the second may join again.
    c.first.seat.hear({ type: "couch", is: "knock" }); c.pass(1);
    expect(c.first.fellowship.friends).toHaveLength(2);
  });

  it("shows the end on the whole screen, and then lets both choose again", () => {
    for (const who of ["first", "second"] as const) {
      const c = couch();
      c.begin();
      c.put([-300, 60], [300, 60]); c.pass(2);
      expect(c.view).toBe("split");
      (c.first.sim as unknown as { endRun(reason: string, focus: string): void }).endRun("THE FIRE WENT OUT", "fire");
      c.pass(1);
      expect([c.first.sim.state, c.second.sim.state, c.view]).toEqual(["over", "over", "whole"]);
      c[who].sim.setKey("Space", true); c.pass(1);
      expect([c.first, c.second].map(one => one.fellowship.stage)).toEqual(["gathering", "gathering"]);
      for (const { fellowship } of [c.first, c.second]) fellowship.setReady(true);
      c.pass(2);
      expect([c.first, c.second].map(one => [one.fellowship.stage, one.sim.state])).toEqual([["playing", "play"], ["playing", "play"]]);
    }
  }, 20_000);

  /** Both into a cavern on day 3, by the door and a vote. */
  const intoCave = () => {
    const c = couch();
    c.begin();
    const { sim } = c.first;
    sim.day = 3;
    (sim as unknown as { discoverCave(): void }).discoverCave();
    const door = sim.caveEntrance!;
    c.put([door.x, door.y + 10], [door.x + 12, door.y + 14]); c.pass(1);
    expect(sim.enterCave()).toBe(true);
    c.pass(1);
    c.second.sim.trips.answer(true);
    c.pass(8);
    expect([!!sim.cave, !!c.second.sim.cave]).toEqual([true, true]);
    return c;
  };

  it("shares one camera on a trip too, until they part, one climbs well above the other, or a bridge hides the second", () => {
    const c = intoCave(), { sim } = c.first, [a, b] = sim.players.map(p => p.body);
    expect(c.view).toBe("joined");
    const { x, y, z } = a;
    // Only the camera's rule: the world stands still while they are moved about.
    const look = (ax: number, bx: number, up = 0) => {
      Object.assign(a, { x: x + ax, y, z }); Object.assign(b, { x: x + bx, y, z: z + up });
      for (let i = 0; i < 100; i++) c.first.seat.step(16 / 9);
      c.pass(0.02);
      return c.view;
    };
    expect(look(-80, 80)).toBe("joined");
    expect(look(-260, 260)).toBe("split");
    expect(look(-20, 20)).toBe("joined");
    expect(look(-20, 20, 27)).toBe("split");
    // On the same floor again, but under a bridge.
    expect(look(-20, 20)).toBe("joined");
    const deck = { z: z + 27 };
    sim.stage!.world.decks.set(caveTileKey(x + 20, y - CAVE_TILE), deck as never);
    expect(look(-20, 20)).toBe("split");
  });

  it("keeps both in the picture as far as it pulls back", () => {
    const { first: { sim } } = intoCave(), [a, b] = sim.players.map(p => p.body), aspect = 16 / 9;
    const { x, y, z } = a, { eyeY, eyeZ, lookY, lookZ } = STAGE_SHOT;
    expect(tripPull(sim, aspect)).toBe(1);
    for (const [dx, dy, dz] of [[200, 0, 0], [0, 110, 0], [140, -90, 20], [-180, 60, -20]]) {
      Object.assign(b, { x: x + dx, y: y + dy, z: z + dz });
      const pull = tripPull(sim, aspect), mid = middleOf(sim), lower = PULL_LOWER * pull;
      const cam = makeCam3D({ x: mid.x, y: mid.y - lower + eyeY * pull, z: mid.z + eyeZ * pull },
        { x: mid.x, y: mid.y - lower + lookY * pull, z: mid.z + lookZ * pull }, 640, 360, 50, 8, 900);
      for (const at of [a, b]) for (const tall of [0, 24]) {
        const p = worldToScreen(cam, at.x, at.y, at.z + tall, 640, 360)!;
        expect([p.x > 20, p.x < 620, p.y > 40, p.y < 290]).toEqual([true, true, true, true]);
      }
    }
  });

  it("keeps an open menu to its own half", () => {
    const c = couch();
    c.begin();
    c.put([-60, 60], [60, 60]); c.pass(2);
    c.second.sim.setKey("KeyC", true); c.pass(0.2);
    const { panel, opening, portrait } = c.second.sim.sheetLayout();
    expect([panel.x >= 0, panel.x + panel.w <= 320, portrait]).toEqual([true, true, false]);
    expect(opening).toBeDefined();
    expect(c.first.sim.showSheet).toBe(false);
  });
});
