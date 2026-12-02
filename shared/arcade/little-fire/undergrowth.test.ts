import { describe, expect, it } from "vitest";
import { LittleFireSim, WORLD_R } from "./sim";
import { placeUndergrowth, type UndergrowthSource } from "./undergrowth";

function source(sim: LittleFireSim): UndergrowthSource {
  return {
    seed: sim.seed, fire: sim.fire, tent: sim.tent,
    trees: sim.trees, rocks: sim.rocks, npcs: sim.npcs, decor: sim.decor, fences: sim.fences, roads: sim.roads,
    zoneAt: (x, y) => sim.zoneAt(x, y),
    isWater: (x, y) => sim.isWater(x, y),
    isDirtPath: (x, y) => sim.isDirtPath(x, y),
    groundHeight: (x, y) => sim.groundHeight(x, y),
  };
}

describe("placeUndergrowth", () => {
  const sim = new LittleFireSim({ width: 233, height: 320 });
  const list = placeUndergrowth(source(sim), WORLD_R);

  it("is the same every time for a world", () => {
    expect(placeUndergrowth(source(sim), WORLD_R)).toEqual(list);
  });

  it("fills the ground with every kind, and lines the roads with fences", () => {
    const kinds = new Set(list.map((d) => d.kind));
    for (const k of ["bush", "fern", "berry", "mossrock", "brokenfence"]) expect(kinds.has(k as never)).toBe(true);
    expect(list.filter((d) => d.kind === "brokenfence").length).toBeGreaterThan(8);
  });

  it("keeps off water, paths and the camp", () => {
    for (const d of list) {
      expect(sim.isWater(d.x, d.y)).toBe(false);
      expect(sim.isDirtPath(d.x, d.y)).toBe(false);
      expect(Math.hypot(d.x - sim.fire.x, d.y - sim.fire.y)).toBeGreaterThan(40);
    }
  });

  it("stands each fence just past a road's edge", () => {
    for (const d of list.filter((p) => p.kind === "brokenfence")) {
      let best = Infinity;
      for (const [ax, ay, bx, by] of sim.roads) {
        const sx = bx - ax, sy = by - ay, l2 = sx * sx + sy * sy || 1;
        const u = Math.max(0, Math.min(1, ((d.x - ax) * sx + (d.y - ay) * sy) / l2));
        best = Math.min(best, Math.hypot(d.x - ax - sx * u, d.y - ay - sy * u));
      }
      expect(best).toBeGreaterThan(20);
      expect(best).toBeLessThan(30);
    }
  });
});
