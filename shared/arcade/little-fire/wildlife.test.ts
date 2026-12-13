import { describe, expect, it } from "vitest";
import { WATER_Z, Wildlife, type WildlifeEnv } from "./wildlife";

/** Flat valley with a river along y = 100 (half-width 20); ground dips to the water near it. */
function env(over: Partial<WildlifeEnv> = {}): WildlifeEnv {
  return {
    x: 0, y: 0, daylight: 1, fair: 1,
    isWater: (_x, y) => Math.abs(y - 100) < 20,
    isBare: () => true,
    groundAt: (_x, y) => (Math.abs(y - 100) < 30 ? WATER_Z + 1 : 4),
    riverCenterY: () => 100,
    riverHalfWidth: () => 20,
    flowers: [{ x: 40, y: 0 }],
    fires: [],
    threats: [],
    wind: -0.7,
    trees: [],
    ruins: [],
    ...over,
  };
}

describe("Wildlife", () => {
  it("brings out birds, butterflies and frogs on a fair day", () => {
    const w = new Wildlife(1);
    for (let i = 0; i < 1200; i++) w.step(env());
    expect(w.flocks.length).toBeGreaterThan(0);
    expect(w.flutterers.some((f) => !f.moth)).toBe(true);
    expect(w.frogs.length + w.ripples.length).toBeGreaterThan(0);
  });

  it("keeps everything in in a storm", () => {
    const w = new Wildlife(1);
    for (let i = 0; i < 1200; i++) w.step(env({ fair: 0 }));
    expect(w.flocks.length + w.flutterers.length + w.frogs.length + w.jumps.length).toBe(0);
  });

  it("flushes a flock away from the hero when they come close", () => {
    const w = new Wildlife(2);
    const e = env();
    for (let i = 0; i < 600 && !w.flocks.some((f) => !f.flushed); i++) w.step(e);
    const flock = w.flocks.find((f) => !f.flushed)!;
    expect(flock).toBeDefined();
    const b = flock.birds[0];
    const near = env({ x: b.x - 10, y: b.y });
    w.step(near);
    expect(flock.flushed).toBe(true);
    for (let i = 0; i < 40; i++) w.step(near);
    expect(b.x).toBeGreaterThan(near.x + 10);
    expect(b.z).toBeGreaterThan(10);
  });

  it("keeps a delayed flock visible until lift-off and carries it downwind", () => {
    function flight(wind: number) {
      const w = new Wildlife(2);
      const bird = { x: 20, y: 0, z: 4, vx: 0, vy: 2, vz: 1, yaw: 0, flying: false,
        timer: -3, hop: 0, phase: 0, dark: false };
      const flock = { x: 20, y: 0, birds: [bird], flushed: true };
      w.flocks.push(flock);
      const e = env({ wind, fair: 0 });
      for (let i = 0; i < 3; i++) w.step(e);
      expect(w.flocks).toContain(flock);
      expect(bird.flying).toBe(false);
      expect(bird.z).toBe(4);
      for (let i = 0; i < 30; i++) w.step(e);
      expect(bird.flying).toBe(true);
      expect(bird.z).toBeGreaterThan(4);
      const x = bird.x;
      for (let i = 0; i < 240; i++) w.step(e);
      expect(w.flocks).not.toContain(flock);
      return x;
    }
    expect(flight(-4)).toBeLessThan(flight(0));
  });

  it("sends a scared frog into the river with a ripple", () => {
    const w = new Wildlife(3);
    const frog = { x: 0, y: 76, z: WATER_Z + 1, hopT: 0, fromX: 0, fromY: 76, fromZ: 0, toX: 0, toY: 76, toZ: 0, yaw: 0, fleeing: false, idle: 999, gone: false };
    w.frogs.push(frog);
    const e = env({ x: 0, y: 60 });
    for (let i = 0; i < 80 && w.frogs.includes(frog); i++) w.step(e);
    expect(w.frogs.includes(frog)).toBe(false);
    expect(w.ripples.length).toBeGreaterThan(0);
  });

  it("puts moths round the fires at night", () => {
    const w = new Wildlife(4);
    for (let i = 0; i < 60; i++) w.step(env({ daylight: 0.1, fires: [{ x: 10, y: 10, z: 8 }] }));
    expect(w.flutterers.filter((f) => f.moth).length).toBe(3);
  });

  it("brings crows down on the burned village's ruins", () => {
    const w = new Wildlife(5);
    for (let i = 0; i < 1500 && !w.flocks.some((f) => f.birds[0]?.crow); i++) w.step(env({ ruins: [{ x: 100, y: -60 }] }));
    const crows = w.flocks.find((f) => f.birds[0]?.crow)!;
    expect(crows).toBeDefined();
    for (const b of crows.birds) expect(Math.hypot(b.x - 100, b.y + 60)).toBeLessThan(30);
  });

  it("brushes leaves to either side of a stride and lets them settle and expire", () => {
    const w = new Wildlife(1);
    for (const y of [-2, 2]) w.leaves.push({ x: 3, y, z: 4.2, phase: 0, vx: 0, vy: 0,
      state: "ground", life: 90, color: [217, 130, 59] });
    w.step(env());
    expect(w.leaves.map(l => l.x)).toEqual([3, 3]);
    w.step(env({ strideX: 1 }));
    expect(w.leaves[0].y).toBeLessThan(-2);
    expect(w.leaves[1].y).toBeGreaterThan(2);
    for (let i = 0; i < 30; i++) w.step(env());
    expect(w.leaves[0].vx).toBe(0);
    for (let i = 0; i < 60; i++) w.step(env());
    expect(w.leaves).toHaveLength(0);
  });

  it("drops leaves from the trees, more in a wind, to lie on the ground or float", () => {
    const calm = new Wildlife(6), windy = new Wildlife(6);
    const trees = [{ x: 0, y: 84, top: 30 }, { x: 30, y: -20, top: 30 }];
    let calmN = 0, windyN = 0;
    for (let i = 0; i < 600; i++) {
      calm.step(env({ trees }));
      windy.step(env({ trees, wind: -3 }));
      calmN = Math.max(calmN, calm.leaves.length);
      windyN = Math.max(windyN, windy.leaves.length);
    }
    expect(windyN).toBeGreaterThan(calmN);
    expect(windy.leaves.some((l) => l.state === "ground")).toBe(true);
    expect(windy.leaves.some((l) => l.state === "water")).toBe(true);
  });

  it("puts dragonflies over the water only at midday", () => {
    const noon = new Wildlife(7), dusk = new Wildlife(7);
    for (let i = 0; i < 800; i++) { noon.step(env({ y: 80 })); dusk.step(env({ y: 80, daylight: 0.4 })); }
    expect(noon.dragonflies.length).toBeGreaterThan(0);
    expect(dusk.dragonflies.length).toBe(0);
  });
});
