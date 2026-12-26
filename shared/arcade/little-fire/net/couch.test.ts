import { describe, expect, it } from "vitest";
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

  it("splits for a trip", () => {
    const c = couch();
    c.begin();
    c.put([-20, 60], [20, 60]); c.pass(2);
    expect(c.view).toBe("joined");
    const { sim } = c.first;
    sim.day = 3;
    (sim as unknown as { discoverCave(): void }).discoverCave();
    const door = sim.caveEntrance!;
    c.put([door.x, door.y + 10], [door.x + 12, door.y + 14]); c.pass(1);
    expect(sim.enterCave()).toBe(true);
    c.pass(1);
    c.second.sim.trips.answer(true);
    c.pass(8);
    expect([!!sim.cave, !!c.second.sim.cave, c.view]).toEqual([true, true, "split"]);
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
