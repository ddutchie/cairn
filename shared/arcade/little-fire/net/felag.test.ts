import { describe, expect, it } from "vitest";
import type { LittleFireSim } from "../sim";
import { BUBBLE_TICKS, CALLS, LONG_WAIT } from "./felag";
import { WAIT_FOR_AGAIN, WAIT_FOR_THIRD } from "./session";
import { devices } from "./test-devices";

const tap = (sim: LittleFireSim, code: string) => { sim.setKey(code, true); sim.setKey(code, false); };
/** Touch a button of the screens by its name. */
const touch = (sim: LittleFireSim, id: string) => {
  const button = sim.felag!.buttons.find(b => b.id === id);
  if (!button) throw new Error(`no ${id} on ${sim.felag!.screen}`);
  sim.down(button.x + button.w / 2, button.y + button.h / 2);
  sim.up();
};
const flick = (sim: LittleFireSim, x: number, y: number) => { sim.setStick(x, y); sim.setStick(0, 0); };
const click = (sim: LittleFireSim) => tap(sim, "RemoteClick");

/** Two devices in a run together: the first hosts. */
function together() {
  const group = devices([2, 1]), { all: [host, guest], pass } = group;
  for (const { fellowship } of [host, guest]) fellowship.seek();
  pass(2);
  host.fellowship.choose("range"); pass(0.5); guest.fellowship.choose("melee"); pass(1);
  for (const { fellowship } of [host, guest]) fellowship.setReady(true);
  pass(2);
  for (const { sim } of [host, guest]) { sim.storyCard = null; }
  pass(0.5);
  return { ...group, host, guest };
}

describe("the way into a fellowship", () => {
  it("takes three strangers from the title to day 1 by touch, controller and Siri Remote", () => {
    const { all: [phone, pad, remote], pass } = devices([1, 2, 3]);
    pad.sim.setControllerConnected("gamepad");
    remote.sim.setControllerConnected("remote");

    const way = phone.sim.felagButtonRect()!;
    phone.sim.down(way.x + 5, way.y + 5); phone.sim.up();
    touch(phone.sim, "find");
    pass(1);
    expect(phone.sim.felag!.screen).toBe("wait");

    flick(pad.sim, 0, -1);
    expect(pad.sim.titleFocus).toBe("felag");
    tap(pad.sim, "Space"); tap(pad.sim, "Space");
    flick(remote.sim, 0, -1); click(remote.sim); click(remote.sim);
    pass(2);
    expect([phone, pad, remote].map(d => d.sim.felag!.screen)).toEqual(["heroes", "heroes", "heroes"]);

    // Each takes one, whatever was left; a hero that is taken is passed over.
    const taken = phone.fellowship.friends.find(f => !f.me && f.hero)?.hero;
    if (taken) touch(phone.sim, `hero:${taken}`);
    pass(0.5);
    for (const { sim, fellowship } of [pad, remote]) {
      if (!fellowship.pick) flick(sim, 1, 0);
      pass(1);
    }
    if (!phone.fellowship.pick) touch(phone.sim, `hero:${["range", "magic", "melee"].find(h => phone.fellowship.free(h as never))}`);
    pass(1);
    touch(phone.sim, "ready"); tap(pad.sim, "Space"); click(remote.sim);
    pass(1.5);
    expect([phone, pad, remote].map(d => [d.fellowship.stage, d.sim.state, d.sim.day, d.sim.felag!.screen])).toEqual(Array(3).fill(["playing", "play", 1, "closed"]));
    expect(new Set(phone.sim.players.map(p => p.heroClass)).size).toBe(3);
  }, 20_000);

  it("is left with one press, and offers a run alone after a long wait", () => {
    const { all: [a], pass } = devices([1]);
    a.sim.setControllerConnected("remote");
    a.sim.felag!.show();
    click(a.sim);
    pass(1);
    tap(a.sim, "Escape");
    expect([a.fellowship.stage, a.sim.felag!.screen]).toEqual(["off", "menu"]);
    click(a.sim);
    pass(LONG_WAIT / 60 + 2);
    expect(a.sim.felag!.buttons.map(b => b.id)).toEqual(["wait", "alone"]);
    click(a.sim);
    pass(1);
    expect(a.sim.felag!.longWait).toBe(false);
    pass(LONG_WAIT / 60 + 1);
    flick(a.sim, 1, 0); click(a.sim);
    pass(0.5);
    expect([a.fellowship.stage, a.sim.state, a.sim.players.length, a.sim.felag!.screen]).toEqual(["off", "play", 1, "closed"]);
  }, 20_000);

  it("sets a solo run aside for an accepted invitation, and gives it back", () => {
    const { all: [a, b], pass } = devices([1, 2]);
    a.sim.startGame("range");
    pass(1);
    a.in = true;
    a.fellowship.hear({ type: "link", is: "found", me: "p0" });
    pass(0.2);
    expect([a.sim.state, a.sim.felag!.open]).toEqual(["title", true]);
    expect(a.sim.savedRun?.heroClass).toBe("range");
    tap(a.sim, "Escape");
    expect([a.sim.felag!.open, b.fellowship.stage]).toEqual([false, "off"]);
    expect(a.sim.continueRun()).toBe(true);
  });

  it("says why it ended, and stays out of the solo game", () => {
    const { all: [a], pass } = devices([1]);
    a.refuse = 9;
    a.sim.felag!.show();
    touch(a.sim, "find");
    pass(12);
    expect([a.sim.felag!.screen, a.fellowship.note]).toEqual(["menu", "NOT SIGNED IN"]);
    tap(a.sim, "Escape");
    a.sim.startGame("range");
    a.sim.storyCard = null;
    tap(a.sim, "KeyV");
    expect(a.sim.felag!.calling).toBe(false);
    expect(a.sim.felag!.callable).toBe(false);
  }, 20_000);

  it("keeps every button on the screen and apart, whatever its shape", () => {
    for (const [w, h] of [[480, 270], [390, 180], [180, 390], [320, 240]]) {
      const { all: [a, b], pass } = devices([1, 2]);
      const check = () => {
        const { buttons } = a.sim.felag!;
        for (const r of buttons) expect(r.x >= 0 && r.y >= 0 && r.x + r.w <= w && r.y + r.h <= h, `${r.id} at ${w}x${h}`).toBe(true);
        for (const r of buttons) for (const q of buttons) if (r !== q) expect(r.x + r.w <= q.x || q.x + q.w <= r.x || r.y + r.h <= q.y || q.y + q.h <= r.y, `${r.id} and ${q.id} at ${w}x${h}`).toBe(true);
      };
      a.sim.resize(w, h);
      const way = a.sim.felagButtonRect()!, start = a.sim.startButtonRect();
      expect(way.x + way.w <= w && way.y + way.h <= h).toBe(true);
      expect(way.x >= start.x + start.w || way.y >= start.y + start.h).toBe(true);
      // The row ends where the cards above it do.
      const cards = a.sim.classCardRects(), end = cards.at(-1)!.x + cards.at(-1)!.w;
      if (way.y === start.y) expect([start.x, way.x + way.w], `row at ${w}x${h}`).toEqual([cards[0].x, end]);
      // With every hero won and a run waiting, the row is at its longest.
      a.sim.masteredClasses = new Set(["range", "magic", "melee"]);
      a.sim.savedRun = { day: 12, heroClass: "range" } as never;
      const full = a.sim.felagButtonRect()!, cont = a.sim.continueButtonRect()!;
      expect(full.w >= 40 && full.x + full.w <= w && (full.x >= cont.x + cont.w || full.y >= cont.y + cont.h) && cont.w >= 80, `title at ${w}x${h}`).toBe(true);
      a.sim.savedRun = null;
      a.sim.felag!.show(); check();
      a.fellowship.seek(); pass(1); check();
      b.fellowship.seek(); pass(1); check();
      a.fellowship.choose("magic"); pass(0.5); b.fellowship.choose("range"); pass(0.5);
      a.fellowship.setReady(true); b.fellowship.setReady(true); pass(1.5);
      a.sim.storyCard = null;
      a.sim.felag!.callOut(); check();
      a.sim.state = "over"; pass(0.1); check();
    }
  }, 20_000);
});

describe("quick calls", () => {
  it("reach the others, fade, and are said by flick, key or touch", () => {
    const { host, guest, pass } = together();
    host.sim.setControllerConnected("gamepad");
    tap(host.sim, "KeyV");
    expect(host.sim.felag!.calling).toBe(true);
    flick(host.sim, 0, 1);
    pass(0.5);
    const from = host.sim.local.id;
    expect(guest.sim.felag!.bubbles.get(from)?.text).toBe("HELP");
    expect(host.sim.felag!.bubbles.get(from)?.text).toBe("HELP");
    pass(BUBBLE_TICKS / 60 + 1);
    expect(guest.sim.felag!.bubbles.size + host.sim.felag!.bubbles.size).toBe(0);

    guest.sim.setControllerConnected("remote");
    tap(guest.sim, "Escape"); click(guest.sim);
    pass(0.5);
    expect(host.sim.felag!.bubbles.get(guest.sim.local.id)?.text).toBe("THANKS");
    pass(1);
    guest.sim.setControllerConnected(false);
    const { callButton } = guest.sim.felag!;
    guest.sim.down(callButton.x + 3, callButton.y + 3); guest.sim.up();
    touch(guest.sim, "call:3");
    pass(0.5);
    expect(host.sim.felag!.bubbles.get(guest.sim.local.id)?.text).toBe(CALLS[3]);
  }, 20_000);

  it("say nothing by a stick or key already held, and never stop the world", () => {
    const { host, pass } = together(), { sim } = host;
    sim.setControllerConnected("gamepad");
    sim.setStick(1, 0);
    tap(sim, "KeyV");
    sim.setStick(0.9, 0.1);
    const at = sim.cycleTick;
    pass(0.5);
    expect([sim.felag!.calling, sim.felag!.bubbles.size]).toEqual([true, 0]);
    expect(sim.cycleTick).toBeGreaterThan(at + 20);
    sim.setStick(0, 0); sim.setStick(-1, 0);
    expect(sim.felag!.bubbles.get(sim.local.id)?.text).toBe("COME HERE");
    sim.setStick(0, 0);
    sim.setKey("KeyD", true);
    tap(sim, "KeyV"); sim.setKey("KeyD", true);
    expect(sim.felag!.calling).toBe(true);
    sim.setKey("KeyD", false);
    tap(sim, "Escape");
    expect(sim.felag!.calling).toBe(false);
  }, 20_000);

  it("hold the way out, asked twice", () => {
    const { host, guest, pass } = together(), { sim } = guest;
    sim.setControllerConnected("remote");
    tap(sim, "Escape"); tap(sim, "KeyC");
    expect([sim.felag!.sure, guest.fellowship.stage]).toEqual([true, "playing"]);
    tap(sim, "KeyC");
    pass(1);
    expect([guest.fellowship.stage, sim.state, sim.felag!.screen]).toEqual(["off", "title", "closed"]);
    expect([host.fellowship.stage, host.sim.players.filter(p => p.mind).length]).toEqual(["playing", 1]);
  }, 20_000);

  it("are ignored when they make no sense", () => {
    const { host, guest, pass } = together();
    for (const text of ["C9", "C-1", "Cx", "C"]) guest.fellowship["send"]("p0", text, true);
    pass(0.5);
    expect([...host.sim.felag!.bubbles.values()].filter(b => b.text !== "HELP")).toEqual([]);
  }, 20_000);
});

describe("a run with bots", () => {
  /** From the title by touch, with `who` as helper. */
  const helped = (who: string) => {
    const group = devices([1, 1]), { all: [a], pass } = group;
    a.sim.heroClass = "range";
    const way = a.sim.felagButtonRect()!;
    a.sim.down(way.x + 5, way.y + 5); a.sim.up();
    touch(a.sim, "helpers");
    touch(a.sim, who);
    pass(1);
    return { ...group, a };
  };

  it("starts at once with nobody looked for, waits behind the player's panels, and ends without a word to the app", () => {
    const { a: { sim, fellowship, wishes }, pass } = helped("with:melee");
    expect([sim.state, sim.day, sim.felag!.screen, sim.players.map(p => p.heroClass)]).toEqual(["play", 1, "closed", ["range", "melee"]]);
    sim.storyCard = null;
    const friend = sim.players[1].body, from = { x: friend.x, y: friend.y };
    pass(6);
    expect(Math.hypot(friend.x - from.x, friend.y - from.y)).toBeGreaterThan(20);
    sim.showMap = true;
    const { cycleTick } = sim;
    pass(2);
    expect(sim.cycleTick).toBe(cycleTick);
    sim.showMap = false;
    pass(1);
    expect(sim.cycleTick).toBeGreaterThan(cycleTick);
    sim.felag!.callOut();
    touch(sim, "quit"); touch(sim, "quit");
    expect([fellowship.stage, sim.state, sim.players.length, wishes]).toEqual(["off", "title", 1, []]);
  });

  it("brings the bot when it is called", () => {
    const { a: { sim }, pass } = helped("with:magic"), friend = sim.players[1].body;
    sim.storyCard = null;
    Object.assign(sim.hero, { x: -60, y: 60 });
    Object.assign(friend, { x: 160, y: -120 });
    sim.felag!.callOut();
    touch(sim, "call:1");
    pass(8);
    expect(Math.hypot(friend.x - sim.hero.x, friend.y - sim.hero.y)).toBeLessThan(60);
  });

  it("gives way to an invitation, and is not on offer to the Hearth Keeper", () => {
    const { a, all: [, b], pass } = helped("both");
    expect(a.sim.players.length).toBe(3);
    b.fellowship.seek();
    pass(0.5);
    a.fellowship.hear({ type: "link", is: "found", me: "p0" });
    pass(0.5);
    expect([a.fellowship.stage, a.fellowship.helped, a.sim.state, a.sim.players.length]).toEqual(["gathering", false, "title", 1]);

    b.fellowship.leave();
    b.sim.heroClass = "keeper";
    b.sim.felag!.show();
    touch(b.sim, "helpers");
    expect([b.sim.felag!.screen, b.fellowship.note]).toEqual(["menu", "THE HEARTH KEEPER WALKS ALONE"]);
  });
});

describe("trying again together", () => {
  const lose = (sim: LittleFireSim) => (sim as unknown as { endRun(reason: string, focus: string): void }).endRun("THE FIRE WENT OUT", "fire");
  /** A run three play, or two, lost to the night. The first hosts. */
  function lost(ranks = [3, 2, 1]) {
    const group = devices(ranks), { all, pass } = group;
    for (const { fellowship } of all) fellowship.seek();
    pass(1);
    for (const { fellowship } of all) fellowship.setReady(true);
    pass(WAIT_FOR_THIRD / 1000 + 1);
    all[0].sim.day = 4;
    lose(all[0].sim);
    pass(1.5);
    expect(all.map(d => [d.sim.state, d.sim.felag!.screen])).toEqual(all.map(() => ["over", "again"]));
    return group;
  }
  const how = (all: ReturnType<typeof devices>["all"]) => all.map(d => [d.fellowship.stage, d.sim.state, d.sim.day]);

  it("begins a new run with the same heroes once everyone wants it, as often as they like", () => {
    const { all, pass, closed } = lost(), heroes = all[0].sim.players.map(p => p.heroClass);
    const mine = all.map(d => d.sim.local.heroClass);
    for (let round = 0; round < 2; round++) {
      touch(all[1].sim, "again");
      pass(1);
      for (const d of all) expect(d.fellowship.willing).toEqual(all[0].sim.players.map(p => p.heroClass === mine[1]));
      expect(all[2].fellowship.countdown).toBeGreaterThan(WAIT_FOR_AGAIN / 1000 - 4);
      touch(all[0].sim, "again"); tap(all[2].sim, "Space");
      pass(2);
      expect(how(all)).toEqual(Array(3).fill(["playing", "play", 1]));
      expect(all.map(d => d.sim.players.map(p => p.heroClass))).toEqual(Array(3).fill(heroes));
      expect(all.map(d => d.sim.local.heroClass)).toEqual(mine);
      expect(all.every(d => d.sim.players.every(p => !p.mind) && !d.fellowship.again)).toBe(true);
      // The two that follow hear of the new world, and are heard in it.
      for (const d of all) d.sim.storyCard = null;
      pass(1);
      const from = all[2].sim.local.id, before = all[0].sim.players[from].body.x;
      all[2].sim.setKey("ArrowLeft", true); pass(1.5); all[2].sim.setKey("ArrowLeft", false); pass(1);
      const now = all[0].sim.players[from].body;
      expect(now.x).toBeLessThan(before - 10);
      expect(Math.hypot(all[1].sim.players[from].body.x - now.x, all[1].sim.players[from].body.y - now.y)).toBeLessThan(3);
      lose(all[0].sim);
      pass(1.5);
      expect(all.map(d => d.sim.state)).toEqual(["over", "over", "over"]);
    }
    expect(closed.by).toBeTruthy();
  }, 30_000);

  it("takes along whoever is still here when the time is up, and waits when they think better of it", () => {
    const { all, pass } = lost([2, 1]);
    touch(all[1].sim, "again"); pass(1);
    touch(all[1].sim, "again"); pass(WAIT_FOR_AGAIN / 1000 + 2);
    expect(all.map(d => [d.sim.state, d.fellowship.countdown])).toEqual([["over", null], ["over", null]]);
    touch(all[1].sim, "again"); pass(WAIT_FOR_AGAIN / 1000 + 2);
    expect(how(all)).toEqual(Array(2).fill(["playing", "play", 1]));
  }, 30_000);

  it("gives a bot the hero of whoever leaves, and ends for all when the host does", () => {
    const { all: [host, b, c], pass } = lost();
    touch(c.sim, "quit"); expect(c.fellowship.stage).toBe("playing"); touch(c.sim, "quit");
    pass(1);
    expect([c.fellowship.stage, c.sim.state]).toEqual(["off", "title"]);
    touch(host.sim, "again"); touch(b.sim, "again"); pass(2);
    expect(how([host, b])).toEqual(Array(2).fill(["playing", "play", 1]));
    expect(host.sim.players.map(p => !!p.mind)).toEqual([false, false, true]);
    lose(host.sim); pass(1.5);
    touch(host.sim, "quit"); touch(host.sim, "quit"); pass(1);
    expect([b.fellowship.stage, b.fellowship.note, b.sim.state]).toEqual(["off", "YOUR HOST HAS GONE", "title"]);
  }, 30_000);

  it("isn't answered by a press meant for the fight, and starts at once with bots", () => {
    const { all: [a], pass } = devices([1]);
    a.sim.savedRun = { day: 7, heroClass: "range" } as never;
    a.fellowship.playWithHelpers(["magic"]);
    pass(1);
    lose(a.sim);
    pass(0.1);
    tap(a.sim, "Space");
    pass(1);
    expect([a.sim.state, a.fellowship.again]).toEqual(["over", false]);
    flick(a.sim, -1, 0);
    expect(a.sim.felag!.focus).toBe(0);
    flick(a.sim, 1, 0);
    tap(a.sim, "Space");
    pass(0.2);
    expect([a.sim.state, a.sim.players.map(p => !!p.mind)]).toEqual(["play", [false, true]]);
    a.fellowship.leave();
    expect((a.sim.savedRun as { day: number } | null)?.day).toBe(7);
  });
});
