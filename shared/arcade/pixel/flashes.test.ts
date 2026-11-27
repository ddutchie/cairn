import { describe, expect, it } from "vitest";
import { LightFlashPool } from "./flashes";
import type { RigPointLight } from "./raster3d";

describe("LightFlashPool (slice 30)", () => {
  it("decays quadratically and expires after duration", () => {
    const pool = new LightFlashPool(3);
    pool.add(10, 20, 30, 1, 0.5, 0.2, 2, 10, 100);
    expect(pool.activeCount).toBe(1);

    const pts0: RigPointLight[] = [];
    pool.appendTo(pts0, 8);
    expect(pts0).toHaveLength(1);
    expect(pts0[0].intensity).toBeCloseTo(2, 5);

    pool.step(5);
    const pts5: RigPointLight[] = [];
    pool.appendTo(pts5, 8);
    expect(pts5[0].intensity).toBeCloseTo(2 * 0.25, 5);

    pool.step(5);
    expect(pool.activeCount).toBe(0);
    const ptsEnd: RigPointLight[] = [];
    pool.appendTo(ptsEnd, 8);
    expect(ptsEnd).toHaveLength(0);
  });

  it("evicts the dimmest slot at capacity and preserves index 0 when appending", () => {
    const pool = new LightFlashPool(2);
    pool.add(0, 0, 0, 1, 0, 0, 1.5, 10, 80);
    pool.add(1, 0, 0, 0, 1, 0, 0.5, 10, 80);
    pool.add(2, 0, 0, 0, 0, 1, 1.2, 10, 80);
    expect(pool.activeCount).toBe(2);

    const pts: RigPointLight[] = Array.from({ length: 8 }, (_, i) => ({
      x: i, y: 0, z: 0, r: 1, g: 1, b: 1, intensity: 1, range: 90,
    }));
    pts[0].intensity = 9.9;
    pool.appendTo(pts, 8);
    expect(pts).toHaveLength(8);
    expect(pts[0].intensity).toBe(9.9);
    // The bright blue and red flashes replaced the last 2 auxiliary slots.
    expect(pts.slice(-2).map((p) => p.x).sort()).toEqual([0, 2]);
  });
});
