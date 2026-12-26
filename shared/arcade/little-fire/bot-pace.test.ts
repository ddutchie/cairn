import { expect, it } from "vitest";
import { Autopilot } from "./autopilot";
import { BotPace, nearestFoe } from "./bot-pace";
import { LittleFireSim } from "./sim";

function field(): LittleFireSim {
  const sim = new LittleFireSim({ width: 480, height: 270 });
  sim.startGame("range");
  sim.storyCard = null;
  Object.assign(sim.hero, { x: 0, y: -40 });
  return sim;
}

/** What the feet are told, tick by tick, when the mind wants `wish(t)`. */
function walk(ticks: number, wish: (t: number) => { x: number; y: number } | null): (number | null)[] {
  const sim = field(), pace = new BotPace();
  return Array.from({ length: ticks }, (_, t) => {
    pace.begin(sim);
    sim.moveTarget = wish(t);
    pace.end(sim);
    return sim.moveTarget?.x ?? null;
  });
}

it("sets off a moment after it decides to", () => {
  const at = walk(30, () => ({ x: 50, y: -40 })).findIndex(x => x !== null);
  expect(at).toBeGreaterThanOrEqual(5);
  expect(at).toBeLessThan(20);
});

it("walks one way while its mind flickers between two", () => {
  const steps = walk(120, t => ({ x: t > 30 && t % 2 ? -50 : 50, y: -40 }));
  const turns = steps.filter((x, t) => t > 30 && x !== steps[t - 1]).length;
  expect(turns).toBeLessThan(8);
});

it("follows a moving mark without a pause", () => {
  const steps = walk(60, t => ({ x: 50 + t, y: -40 }));
  expect(steps[59]).toBe(109);
  expect(steps[40]).toBe(90);
});

it("keeps to a foe until another is clearly nearer", () => {
  const sim = field(), a = sim.spawnWaveEnemy("imp"), b = sim.spawnWaveEnemy("imp");
  Object.assign(a, { x: 40, y: -40 });
  Object.assign(b, { x: -36, y: -40 });
  const foes = [a, b];
  expect(nearestFoe(foes, sim.hero, null)).toBe(b);
  expect(nearestFoe(foes, sim.hero, a)).toBe(a);
  b.x = -20;
  expect(nearestFoe(foes, sim.hero, a)).toBe(b);
  b.hp = 0;
  expect(nearestFoe(foes, sim.hero, b)).toBe(a);
});

it("sizes up a new foe before the first blow, and takes a breath after each", () => {
  const sim = field(), bot = new Autopilot();
  sim.phase = "night";
  const foe = sim.spawnWaveEnemy("brute");
  Object.assign(foe, { x: 30, y: -40, hp: 9999 });
  const blows: number[] = [];
  let swing = 0;
  for (let t = 0; t < 400; t++) {
    foe.x = sim.hero.x + 30; foe.y = sim.hero.y;
    bot.tick(sim);
    if (sim.hero.swingTimer > swing) blows.push(t);
    swing = sim.hero.swingTimer;
    if (sim.hero.attackCd > 0) sim.hero.attackCd--;
    if (sim.hero.swingTimer > 0) sim.hero.swingTimer--;
    swing = Math.min(swing, sim.hero.swingTimer);
  }
  expect(blows[0]).toBeGreaterThanOrEqual(7);
  const gaps = blows.slice(1).map((t, i) => t - blows[i]);
  expect(gaps.length).toBeGreaterThan(5);
  // Not a metronome.
  expect(new Set(gaps).size).toBeGreaterThan(2);
});
