import { describe, expect, it } from "vitest";
import { taaJitter, taaPhases } from "./taa";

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

  it("runs a longer sequence when upscaling, so every output pixel gets samples near its centre", () => {
    expect(taaPhases(1)).toBe(8);
    expect(taaPhases(1.5)).toBe(18);
    expect(taaPhases(2)).toBe(32);
    const n = taaPhases(1.5);
    const seq = Array.from({ length: n }, (_, i) => taaJitter(i, n));
    expect(new Set(seq.map(([x, y]) => `${x},${y}`)).size).toBe(n);
    expect(taaJitter(n, n)).toEqual(seq[0]);
    // Each quarter of the pixel gets samples (a 2x2 block of output pixels at 2x).
    for (const [qx, qy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      expect(seq.some(([x, y]) => Math.sign(x) === qx && Math.sign(y) === qy)).toBe(true);
    }
  });
});
