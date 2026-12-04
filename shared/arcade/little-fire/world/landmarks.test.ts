import { describe, expect, it } from "vitest";
import { DEMO_DATA } from "../../pixel/arcade-data";
import { WORLD_SCALE as WS } from "../ground";
import { LittleFireSim } from "../sim";

/** Distance from (x, y) to the segment a–b. */
function segDist(x: number, y: number, [ax, ay, bx, by]: readonly number[]): number {
  const sx = bx - ax, sy = by - ay, l2 = sx * sx + sy * sy || 1;
  const u = Math.max(0, Math.min(1, ((x - ax) * sx + (y - ay) * sy) / l2));
  return Math.hypot(x - ax - sx * u, y - ay - sy * u);
}

describe("the Amber Crags ring", () => {
  it("opens toward its road in every quadrant, so no cliff stands on the way in", () => {
    const quads = new Set<string>();
    for (let i = 0; i < 24; i++) {
      const projects = DEMO_DATA.projects.map((p) => ({ ...p, id: `${p.id}-${i}` }));
      const sim = new LittleFireSim({ width: 233, height: 320, projects });
      const zc = (sim as unknown as { terrain: { zoneCenters: Record<string, { x: number; y: number }>; biomeQuadrants: Record<string, string> } }).terrain;
      const c = zc.zoneCenters.crags;
      quads.add(zc.biomeQuadrants.crags);
      const ring = sim.rocks.filter((r) => r.kind === "crag" && Math.hypot(r.x - c.x, r.y - c.y) < 80 * WS);
      expect(ring.length).toBe(7);
      for (const road of sim.roads) {
        if (segDist(c.x, c.y, road) > 30) continue;
        for (const rk of ring) expect(segDist(rk.x, rk.y, road)).toBeGreaterThan(24);
      }
      for (const t of sim.trees) for (const rk of ring) expect(Math.hypot(t.x - rk.x, t.y - rk.y)).toBeGreaterThanOrEqual(26);
    }
    expect(quads.size).toBeGreaterThan(2);
  });

  it("keeps every camp's landmark stones off the road into it", () => {
    for (let i = 0; i < 24; i++) {
      const projects = DEMO_DATA.projects.map((p) => ({ ...p, id: `${p.id}-${i}` }));
      const sim = new LittleFireSim({ width: 233, height: 320, projects });
      for (const n of sim.npcs) {
        const road = sim.roads.find((r) => Math.hypot(r[2] - n.fireX, r[3] - n.fireY) < 30)!;
        expect(road).toBeDefined();
        // The last stretch of road before the fire.
        const len = Math.hypot(road[2] - road[0], road[3] - road[1]);
        const u = Math.max(0, 1 - 140 / len);
        const tail = [road[0] + (road[2] - road[0]) * u, road[1] + (road[3] - road[1]) * u, road[2], road[3]];
        for (const rk of sim.rocks) {
          if (rk.kind === "rock" || rk.kind === "flower") continue;
          expect(segDist(rk.x, rk.y, tail), `${n.zone} ${rk.kind} in world ${i}`).toBeGreaterThan(24);
        }
      }
    }
  });
});
