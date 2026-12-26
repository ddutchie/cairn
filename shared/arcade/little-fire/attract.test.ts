import { expect, it } from "vitest";
import { AttractMode, IDLE_TICKS, SCENES, SCENE_TICKS } from "./attract";
import { LittleFireSim } from "./sim";

function title() {
  const sim = new LittleFireSim({ width: 640, height: 360, best: 123 });
  sim.attract = new AttractMode();
  return sim;
}

function advance(sim: LittleFireSim, n: number) {
  for (let i = 0; i < n; i++) sim.step();
}

it("starts a separate live run after 20 seconds of uninterrupted class selection", () => {
  const sim = title();
  sim.showSettings = true;
  advance(sim, IDLE_TICKS);
  sim.showSettings = false;
  advance(sim, IDLE_TICKS - 1);
  expect(sim.attract?.guest).toBeUndefined();
  advance(sim, 120);
  expect(sim.attract?.guest?.t).toBeGreaterThan(30);
  expect(sim.state).toBe("title");
  expect(sim.best).toBe(123);
  sim.persist(() => { throw Error("guest save leaked"); });
  expect(sim.events).toEqual([]);
  sim.setKey("Enter", true);
  expect(sim.attract?.guest).toBeUndefined();
  expect(sim.state).toBe("title");
});

it("rotates unlocked heroes through distinct worlds, storms, waves and a Titan, with trips between", () => {
  const sim = title();
  advance(sim, IDLE_TICKS);
  const worlds = new Set<number>();
  const heroes = new Set<string>();
  for (const { day, trip } of SCENES) {
    const guest = sim.attract!.guest!;
    expect(guest.day).toBe(day);
    worlds.add(guest.seed);
    heroes.add(guest.heroClass);
    let combat = false, titan = false;
    expect([!!guest.cave, guest.realm?.kind]).toEqual(trip === "cave" ? [true, undefined] : [false, trip]);
    const start = { x: guest.hero.x, y: guest.hero.y };
    let away = 0;
    for (let i = 0; i < SCENE_TICKS; i++) {
      combat ||= guest.enemies.length > 0;
      titan ||= guest.enemies.some(e => e.kind === "titan");
      sim.step();
      away = Math.max(away, Math.hypot(guest.hero.x - start.x, guest.hero.y - start.y));
    }
    // Something to see: a way travelled, and foes met on it.
    if (trip) expect([away > 250, combat]).toEqual([true, true]);
    if (day === 8) expect(guest.weather).toBe("storm");
    if (day === 2) expect(combat).toBe(true);
    if (day === 6) expect(titan).toBe(true);
  }
  expect(worlds.size).toBe(SCENES.length);
  expect(heroes).toEqual(new Set(["magic", "range", "melee"]));
}, 20_000);

it("only features the Hearth Keeper after the title has unlocked the class", () => {
  const sim = title();
  sim.heroClass = "keeper"; // A stale selection cannot bypass the roster.
  advance(sim, IDLE_TICKS);
  expect(sim.attract?.guest?.heroClass).not.toBe("keeper");
  sim.valhallaReached = true;
  const heroes = new Set<string>();
  for (let i = 0; i < 4; i++) {
    advance(sim, SCENE_TICKS);
    heroes.add(sim.attract!.guest!.heroClass);
  }
  expect(heroes).toEqual(new Set(["magic", "range", "melee", "keeper"]));
});

it("consumes a complete wake gesture including stick diagonals and touch drags", () => {
  const sim = title();
  const selected = sim.heroClass;
  advance(sim, IDLE_TICKS);
  sim.setStick(0.05, 0);
  expect(sim.attract?.guest).toBeDefined();
  sim.setStick(1, 1);
  sim.setStick(1, 0);
  sim.setStick(0, 0);
  expect(sim.attract?.guest).toBeUndefined();
  expect(sim.heroClass).toBe(selected);
  advance(sim, IDLE_TICKS);
  const card = sim.classCardRects().find(c => c.id !== selected)!;
  sim.down(card.x, card.y);
  sim.move(card.x + 1, card.y + 1);
  sim.up();
  expect(sim.attract?.guest).toBeUndefined();
  expect(sim.heroClass).toBe(selected);
  expect(sim.state).toBe("title");
});

it("keeps the saved run intact until a second deliberate press plays it", () => {
  const played = title();
  played.startGame("range");
  played.suspend();
  let save: unknown;
  played.persist(value => { save = value; return true; });
  const sim = new LittleFireSim({ width: 640, height: 360, save, controller: "gamepad" });
  sim.attract = new AttractMode();
  expect(sim.savedRun).toBeTruthy();
  advance(sim, IDLE_TICKS + SCENE_TICKS);
  sim.setKey("Space", true);
  sim.setKey("Space", true);
  sim.setKey("Space", false);
  expect(sim.state).toBe("title");
  expect(sim.savedRun).toEqual(save);
  sim.setKey("Space", true);
  expect(sim.state).toBe("play");
  advance(sim, IDLE_TICKS);
  expect(sim.attract.guest).toBeUndefined();
});

it("starts whichever button of the title was last chosen", () => {
  for (const focus of ["felag", "gfx", "new-run"] as const) {
    const sim = title();
    sim.titleFocus = focus;
    advance(sim, IDLE_TICKS);
    expect(sim.attract?.guest, focus).toBeDefined();
  }
});
