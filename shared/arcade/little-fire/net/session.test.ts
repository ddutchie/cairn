import { describe, expect, it } from "vitest";
import { GONE_QUIET, WAIT_FOR_LAST, WAIT_FOR_THIRD } from "./session";
import { devices } from "./test-devices";

describe("a fellowship", () => {
  it("goes from the queue to one shared run, hosted by the best device", () => {
    const { all: [phone, tv, mac], pass } = devices([1, 3, 2]);
    phone.fellowship.seek();
    tv.fellowship.seek();
    pass(1);
    mac.fellowship.seek();
    pass(1);
    phone.fellowship.choose("melee");
    pass(1);
    // Two asked for what each last played; the first to have it keeps it.
    expect(new Set(phone.fellowship.friends.map(f => f.hero)).size).toBeGreaterThan(1);
    for (const { fellowship } of [phone, tv, mac]) expect(fellowship.friends.map(f => f.id).sort()).toEqual(["p0", "p1", "p2"]);
    pass(WAIT_FOR_LAST / 1000 + 1);
    expect([phone, tv, mac].map(d => d.fellowship.stage)).toEqual(["playing", "playing", "playing"]);
    expect([phone, tv, mac].map(d => d.fellowship.hosting)).toEqual([false, true, false]);
    expect(phone.sim.local.heroClass).toBe("melee");
    expect(new Set([phone, tv, mac].map(d => d.sim.local.id)).size).toBe(3);
    for (const { sim } of [phone, mac]) {
      expect(sim.players.map(p => p.heroClass)).toEqual(tv.sim.players.map(p => p.heroClass));
      expect(sim.trees.length).toBe(tv.sim.trees.length);
    }
  }, 20_000);

  it("begins as soon as both are ready, and never waits past the countdown", () => {
    const { all: [a, b], pass } = devices([1, 1]);
    a.fellowship.seek(); b.fellowship.seek();
    pass(2);
    expect(a.fellowship.countdown).toBeGreaterThan(WAIT_FOR_THIRD / 1000 - 4);
    a.fellowship.choose("magic"); pass(0.5); b.fellowship.choose("melee"); pass(1);
    a.fellowship.setReady(true); pass(1);
    expect(a.fellowship.stage).toBe("gathering");
    b.fellowship.setReady(true); pass(1);
    expect([a.sim.local.heroClass, b.sim.local.heroClass]).toEqual(["magic", "melee"]);
    expect([a, b].map(d => d.fellowship.stage)).toEqual(["playing", "playing"]);
  });

  it("gives a hero two people want to one of them", () => {
    const { all: [a, b], pass } = devices([1, 2]);
    a.fellowship.seek(); b.fellowship.seek();
    pass(1);
    a.fellowship.choose("magic"); b.fellowship.choose("magic");
    pass(2);
    const heroes = [a, b].map(d => d.fellowship.friends.find(f => f.me)!.hero);
    expect(heroes.filter(h => h === "magic")).toHaveLength(1);
    expect(a.fellowship.friends.map(f => f.hero).sort()).toEqual(b.fellowship.friends.map(f => f.hero).sort());
  });

  it("looks again when refused in passing or matched with nobody, and says why when it gives up", () => {
    const { all: [a, b], pass } = devices([1, 1]);
    a.refuse = 2;
    a.fellowship.seek();
    pass(9);
    expect(a.fellowship.stage).toBe("gathering");
    pass(12);
    expect(a.wishes.filter(w => w.do === "leave")).toHaveLength(1);
    expect(a.wishes.filter(w => w.do === "find").length).toBeGreaterThan(3);
    b.refuse = 9;
    b.fellowship.seek();
    pass(12);
    expect([b.fellowship.stage, b.fellowship.note]).toEqual(["off", "NOT SIGNED IN"]);
  });

  it("waits for friends coming by its code, and goes to theirs", () => {
    const { all: [a, b], pass } = devices([1, 1]);
    a.alone = true;
    a.fellowship.seek("invite");
    a.fellowship.hear({ type: "link", is: "found", me: "p0", code: "ABCDE" });
    pass(60);
    expect([a.fellowship.stage, a.fellowship.byLink, a.sim.felag!.buttons[0].label]).toEqual(["gathering", true, "COPY LINK"]);
    a.sim.felag!.press("share");
    expect(a.wishes).toEqual([{ type: "link", do: "invite", version: 1 }, { type: "link", do: "share", code: "ABCDE" }]);
    a.fellowship.hear({ type: "link", is: "shared" });
    expect(a.sim.felag!.buttons[0].label).toBe("LINK COPIED");
    b.fellowship.join("ABCDE");
    expect(b.wishes).toEqual([{ type: "link", do: "join", version: 1, code: "ABCDE" }]);
    b.fellowship.leave();
    b.fellowship.seek();
    expect(b.wishes.at(-1)).toMatchObject({ do: "find" });
  });

  it("plays on when a friend goes, and ends for all when the host does", () => {
    const { all: [a, b, c], pass } = devices([3, 1, 1]);
    for (const d of [a, b, c]) d.fellowship.seek();
    pass(WAIT_FOR_LAST / 1000 + 2);
    c.fellowship.leave();
    pass(2);
    expect(c.sim.state).toBe("title");
    expect(a.sim.players.filter(p => p.mind)).toHaveLength(1);
    expect([a.fellowship.stage, b.fellowship.stage]).toEqual(["playing", "playing"]);
    const before = b.sim.t;
    pass(2);
    expect(b.sim.t).toBeGreaterThan(before + 60);
    a.fellowship.leave();
    pass(1);
    expect([b.fellowship.stage, b.fellowship.note, b.sim.state, b.sim.players.length]).toEqual(["off", "YOUR HOST HAS GONE", "title", 1]);
  }, 20_000);

  it("plays on without a device that has gone to sleep", () => {
    const { all: [a, b, c], pass } = devices([3, 1, 1]);
    for (const d of [a, b, c]) d.fellowship.seek();
    pass(WAIT_FOR_LAST / 1000 + 2);
    b.asleep = true;
    pass(GONE_QUIET / 1000 - 3);
    expect(a.sim.players.filter(p => p.mind)).toHaveLength(0);
    pass(6);
    expect(a.sim.players.filter(p => p.mind)).toHaveLength(1);
    expect(c.fellowship.stage).toBe("playing");
    a.asleep = true;
    pass(GONE_QUIET / 1000 + 2);
    expect([c.fellowship.stage, c.fellowship.note, c.sim.state]).toEqual(["off", "YOUR HOST HAS GONE", "title"]);
  }, 20_000);

  it("never touches the player's own saved run", () => {
    const { all: [a, b], pass } = devices([1, 2]);
    a.sim.startGame("range");
    let saved: unknown;
    const write = (save: unknown) => { saved = save; return true; };
    a.sim.persist(write);
    const sim = a.sim;
    sim.backToTitle(saved as never);
    expect(sim.savedRun).toBe(saved);
    const mine = JSON.stringify(saved);
    a.fellowship.seek(); b.fellowship.seek();
    pass(WAIT_FOR_THIRD / 1000 + 5);
    expect(a.fellowship.stage).toBe("playing");
    let writes = 0;
    sim.persist(() => { writes++; return true; });
    a.fellowship.leave();
    sim.persist(() => { writes++; return true; });
    expect(writes).toBe(0);
    expect(JSON.stringify(sim.savedRun)).toBe(mine);
    expect(sim.continueRun()).toBe(true);
    expect(sim.players).toHaveLength(1);
  }, 20_000);
});
