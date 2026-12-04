import { describe, expect, it } from "vitest";
import { taaJitter } from "./taa";

describe("taaJitter", () => {
  it("gives 8 distinct sub-pixel offsets that repeat and average near the pixel centre", () => {
    const seq = Array.from({ length: 8 }, (_, i) => taaJitter(i));
    for (const [x, y] of seq) {
      expect(Math.abs(x)).toBeLessThan(0.5);
      expect(Math.abs(y)).toBeLessThan(0.5);
    }
    expect(new Set(seq.map(([x, y]) => `${x},${y}`)).size).toBe(8);
    expect(taaJitter(8)).toEqual(seq[0]);
    const mx = seq.reduce((s, [x]) => s + x, 0) / 8;
    const my = seq.reduce((s, [, y]) => s + y, 0) / 8;
    expect(Math.abs(mx)).toBeLessThan(0.1);
    expect(Math.abs(my)).toBeLessThan(0.1);
  });
});
