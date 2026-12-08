import { describe, expect, it } from "vitest";
import { layoutDayLanes } from "./today-lanes";

const m = (start: number, end: number) => ({ kind: "meeting" as const, start, end });
const f = (start: number, end: number) => ({ kind: "free" as const, start, end });

describe("layoutDayLanes", () => {
  it("keeps a day without overlaps on one row", () => {
    const out = layoutDayLanes([f(420, 540), m(540, 600), m(600, 660), f(660, 720)]);
    expect(out.lanes).toBe(1);
    expect(out.lane).toEqual([0, 0, 0, 0]);
    expect(out.clashCount).toBe(0);
  });

  it("puts overlapping meetings on separate rows and records the clash", () => {
    // 9:00–10:00 and 9:30–10:30 overlap; 10:30–11:00 fits back on row 0.
    const out = layoutDayLanes([m(540, 600), m(570, 630), m(630, 660)]);
    expect(out.lane).toEqual([0, 1, 0]);
    expect(out.lanes).toBe(2);
    expect(out.clashes).toEqual([[1], [0], []]);
    expect(out.clashCount).toBe(2);
  });

  it("uses three rows for a triple booking", () => {
    const out = layoutDayLanes([m(540, 660), m(560, 600), m(580, 620)]);
    expect(out.lanes).toBe(3);
    expect(new Set(out.lane).size).toBe(3);
    expect(out.clashes[0].sort()).toEqual([1, 2]);
  });

  it("does not count back-to-back meetings as a clash", () => {
    const out = layoutDayLanes([m(540, 600), m(600, 660)]);
    expect(out.lanes).toBe(1);
    expect(out.clashCount).toBe(0);
  });

  it("handles input that is not sorted by start", () => {
    const out = layoutDayLanes([m(570, 630), f(420, 540), m(540, 600)]);
    expect(out.lane).toEqual([1, 0, 0]);
    expect(out.clashes).toEqual([[2], [], [0]]);
  });
});
