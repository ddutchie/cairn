import { describe, expect, it } from "vitest";
import { sunVisibility } from "../../pixel/daycycle";
import { LittleFireSim } from "../sim";
import { createGroundCeiling } from "./render-height";

describe("createGroundCeiling", () => {
  it("answers a walker's sunlight as the ground itself does", () => {
    const sim = new LittleFireSim({ width: 320, height: 180 });
    const ground = sim.createGroundSampler(), ceiling = createGroundCeiling(sim.createGroundSampler());
    let shaded = 0, wrong = 0, spared = 0;
    const counted = (x: number, y: number) => { const top = ceiling(x, y); if (top < Infinity) spared++; return top; };
    for (let pass = 0; pass < 30; pass++) {
      for (let k = 0; k < 900; k++) {
        const x = ((k * 7919) % 1700) - 850, y = ((k * 104729) % 1700) - 850, turn = k * 0.7;
        const z = ground(x, y) + 8, args = [Math.cos(turn), Math.sin(turn), 0.1 + (k % 5) * 0.2, x, y, z] as const;
        const bare = sunVisibility(ground, ...args);
        if (bare !== sunVisibility(ground, ...args, counted)) wrong++;
        if (bare < 1) shaded++;
      }
    }
    expect(wrong).toBe(0);
    expect(shaded).toBeGreaterThan(20);
    expect(spared).toBeGreaterThan(1000);
  });
});
