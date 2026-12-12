import { describe, expect, it } from "vitest";
import { layoutSlabs, slabFaces, slabStackHeight, SLAB_DEFAULTS } from "./slabs";

describe("layoutSlabs", () => {
  it("lays out only the slabs reached, newest on top", () => {
    const { slabs } = layoutSlabs(3, 6);
    expect(slabs).toHaveLength(3);
    expect(slabs.map((s) => s.top)).toEqual([false, false, true]);
  });

  it("keeps the bottom slab in place as the pile grows", () => {
    const one = layoutSlabs(1, 6).slabs[0];
    const six = layoutSlabs(6, 6).slabs[0];
    expect(six.cy).toBe(one.cy);
    expect(layoutSlabs(1, 6).height).toBe(layoutSlabs(6, 6).height);
  });

  it("stacks each slab one thickness higher and narrower than the one below", () => {
    const { slabs } = layoutSlabs(6, 6);
    for (let i = 1; i < slabs.length; i += 1) {
      expect(slabs[i - 1].cy - slabs[i].cy).toBe(SLAB_DEFAULTS.depth);
      expect(slabs[i].w).toBeLessThan(slabs[i - 1].w);
    }
  });

  it("fits the whole pile inside its box", () => {
    const { slabs, height } = layoutSlabs(6, 6);
    const faces = slabs.map(slabFaces);
    const ys = faces.flatMap((f) => f.outline.map((p) => p.y));
    const xs = faces.flatMap((f) => f.outline.map((p) => p.x));
    expect(Math.min(...ys)).toBeCloseTo(0, 5);
    expect(Math.max(...ys)).toBeCloseTo(height, 5);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...xs)).toBeLessThanOrEqual(SLAB_DEFAULTS.width);
  });

  it("never draws a slab narrower than the minimum", () => {
    const { slabs } = layoutSlabs(20, 20);
    expect(Math.min(...slabs.map((s) => s.w))).toBeGreaterThanOrEqual(44);
  });

  it("is empty for no slabs", () => {
    expect(layoutSlabs(0, 6).slabs).toEqual([]);
    expect(slabStackHeight(0)).toBe(0);
  });
});
