import { describe, expect, it } from "vitest";

import { easeLevel, loudness, loudnessAt, PILL_OFF, PILL_ROWS, pillDots, pillGrid, pillMood } from "./pill";

const COLS = 44;

const lit = (dots: Float32Array) => dots.filter((b) => b > PILL_OFF + 0.01).length;

describe("pillMood", () => {
  it("follows the session's phase, and goes still when muted", () => {
    expect(pillMood("listening")).toBe("listening");
    expect(pillMood("hearing")).toBe("you");
    expect(pillMood("transcribing")).toBe("thinking");
    expect(pillMood("thinking")).toBe("thinking");
    expect(pillMood("speaking")).toBe("cairn");
    expect(pillMood("speaking", true)).toBe("quiet");
    expect(pillMood("off")).toBe("quiet");
  });
});

describe("pillDots", () => {
  it("has one brightness per dot, all between 0 and 1", () => {
    for (const mood of ["listening", "you", "thinking", "cairn", "quiet"] as const) {
      const dots = pillDots(mood, 1.3, 0.8, COLS);
      expect(dots.length).toBe(COLS * PILL_ROWS);
      expect(dots.every((b) => b >= 0 && b <= 1)).toBe(true);
    }
  });

  it("lights more dots the louder it is", () => {
    expect(lit(pillDots("you", 1.3, 1, COLS))).toBeGreaterThan(lit(pillDots("you", 1.3, 0, COLS)));
    expect(lit(pillDots("cairn", 1.3, 1, COLS))).toBeGreaterThan(lit(pillDots("cairn", 1.3, 0, COLS)));
  });

  it("stays in the middle row while thinking", () => {
    const dots = pillDots("thinking", 0.9, 1, COLS);
    const middle = (PILL_ROWS - 1) / 2;
    dots.forEach((b, i) => {
      if (i % PILL_ROWS !== middle) expect(b).toBeCloseTo(PILL_OFF);
    });
    expect(lit(dots)).toBeGreaterThan(0);
  });

  it("doesn't move when quiet", () => {
    expect(pillDots("quiet", 1, 1, COLS)).toEqual(pillDots("quiet", 9, 0, COLS));
  });
});

describe("loudness", () => {
  it("is 0 for silence and rises with the signal", () => {
    expect(loudness(new Float32Array(100))).toBe(0);
    expect(loudness(new Float32Array(100).fill(0.02))).toBeGreaterThan(0.2);
    expect(loudness(new Float32Array(100).fill(0.9))).toBe(1);
    expect(loudness(new Float32Array(0))).toBe(0);
  });

  it("reads the part of a clip that is playing", () => {
    const clip = new Float32Array(2000);
    clip.fill(0.5, 1000);
    expect(loudnessAt(clip, 1000, 0.2)).toBe(0);
    expect(loudnessAt(clip, 1000, 1.2)).toBeGreaterThan(0.5);
    expect(loudnessAt(clip, 1000, 5)).toBe(0);
    expect(loudnessAt(clip, 1000, -1)).toBe(0);
  });

  it("eases up faster than down", () => {
    expect(easeLevel(0, 1)).toBeGreaterThan(1 - easeLevel(1, 0));
  });
});

describe("pillGrid", () => {
  it("covers the pill from edge to edge", () => {
    const { step, cols, left } = pillGrid(300, 49);
    expect(step).toBe(7);
    expect(left - step / 2).toBeLessThanOrEqual(0);
    expect(left + (cols - 1) * step + step / 2).toBeGreaterThanOrEqual(300);
  });

  it("is empty before the pill has a size", () => {
    expect(pillGrid(0, 0).cols).toBe(0);
  });
});
