import { describe, expect, it } from "vitest";
import { buildRadarAxes, radarAngleFor, radarLabelAnchor, radarPointFor, radarRingPoints } from "./radar";

const base = {
  completionRate: 50,
  openCards: { length: 10 },
  overdueCount: 0,
  todayCount: 0,
  notes: { length: 4 },
  pinnedNotes: { length: 2 },
  recentNotes: { length: 2 },
  bottleneck: null,
  priorityCounts: { urgent: 0, high: 0, medium: 0, low: 0 },
  columns: [],
  allCards: { length: 20 },
  activityByDay: [{ items: [] }],
};

const colors = () => "#000";

describe("buildRadarAxes", () => {
  it("returns the six axes in a stable order", () => {
    expect(buildRadarAxes(base, colors).map((a) => a.key))
      .toEqual(["completion", "momentum", "focus", "knowledge", "flow", "calm"]);
  });

  it("clamps every value to 0..1", () => {
    const wild = buildRadarAxes({
      ...base,
      completionRate: 400,
      overdueCount: 999,
      todayCount: 999,
      priorityCounts: { urgent: 99, high: 99, medium: 0, low: 0 },
    }, colors);
    for (const axis of wild) {
      expect(axis.value).toBeGreaterThanOrEqual(0);
      expect(axis.value).toBeLessThanOrEqual(1);
    }
    expect(wild[0].value).toBe(1);
    expect(wild[2].value).toBe(0); // focus
    expect(wild[5].value).toBe(0); // calm
  });

  it("scores focus from due-now load and calm from urgent/high load", () => {
    const axes = buildRadarAxes({ ...base, overdueCount: 2, todayCount: 3 }, colors);
    expect(axes.find((a) => a.key === "focus")!.value).toBe(0.5);
    expect(axes.find((a) => a.key === "calm")!.value).toBe(1);
  });
});

describe("radar geometry", () => {
  it("starts at 12 o'clock and goes clockwise", () => {
    expect(radarAngleFor(0, 4)).toBeCloseTo(-Math.PI / 2);
    const g = { cx: 100, cy: 100, radius: 50 };
    expect(radarPointFor(1, 0, 4, g)).toEqual([100, 50]);
  });

  it("builds one point per axis per ring", () => {
    const pts = radarRingPoints(6, 2, 4, { cx: 0, cy: 0, radius: 40 });
    expect(pts.split(" ")).toHaveLength(6);
  });

  it("anchors labels by side", () => {
    expect(radarLabelAnchor(0)).toBe("start");
    expect(radarLabelAnchor(Math.PI)).toBe("end");
    expect(radarLabelAnchor(-Math.PI / 2)).toBe("middle");
  });
});
