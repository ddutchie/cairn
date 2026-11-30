import { describe, expect, it } from "vitest";
import { getMountainRanges } from "@cairn/shared/arcade/little-fire/models";

describe("mountain ranges", () => {
  it("builds three deterministic ridgelines that read as ranges, not pyramids", () => {
    const a = getMountainRanges();
    const b = getMountainRanges();
    expect(a).toHaveLength(3);
    expect(a).toBe(b); // cached
    for (const m of a) {
      expect(m.tris.length).toBeGreaterThan(60);
      expect(m.tris.length).toBeLessThan(1200);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const t of m.tris) {
        for (const [x, y, z] of [
          [t.ax, t.ay, t.az],
          [t.bx, t.by, t.bz],
          [t.cx, t.cy, t.cz],
        ] as const) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
          if (z < z0) z0 = z;
          if (z > z1) z1 = z;
        }
      }
      // Ridgeline along X: much wider than deep, with real elevation.
      expect(x1 - x0).toBeGreaterThan(600);
      expect(y1 - y0).toBeLessThan(320);
      expect(z0).toBeLessThanOrEqual(0);
      expect(z1).toBeGreaterThanOrEqual(180);
      // Snow caps: some high, near-white facets.
      expect(m.tris.some((t) => t.r > 200 && t.g > 215 && t.b > 225 && (t.az + t.bz + t.cz) / 3 > 120)).toBe(true);
    }
    // Variants differ from each other.
    expect(a[0].tris.length === a[1].tris.length && a[0].tris.every((t, i) => t.ax === a[1].tris[i].ax)).toBe(false);
  });
});
