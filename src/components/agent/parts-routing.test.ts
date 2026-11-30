import { describe, expect, it } from "vitest";
import { assignPorts, Lanes, roundedPath, spreadPorts } from "./parts-routing";

describe("parts-routing", () => {
  it("draws right-angle paths with rounded corners", () => {
    expect(roundedPath([[0, 0], [20, 0], [20, 20]], 6)).toBe("M0,0 L14,0 Q20,0 20,6 L20,20");
    // Corners on short segments shrink to fit, and repeated points are dropped.
    expect(roundedPath([[0, 0], [0, 0], [4, 0], [4, 10]], 6)).toBe("M0,0 L2,0 Q4,0 4,2 L4,10");
    expect(roundedPath([])).toBe("");
  });

  it("spreads ports along a side, clear of the corners", () => {
    expect(spreadPorts(0, 0, 100)).toEqual([]);
    expect(spreadPorts(1, 0, 100)).toEqual([50]);
    expect(spreadPorts(3, 0, 100)).toEqual([10, 50, 90]);
    // A short side keeps its ports inside it.
    const tight = spreadPorts(5, 0, 20);
    expect(Math.min(...tight)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...tight)).toBeLessThanOrEqual(20);
  });

  it("orders ports by where the other end sits, so links leave without crossing", () => {
    const ports = assignPorts([{ key: "low", other: 300 }, { key: "high", other: -50 }, { key: "mid", other: 40 }], 0, 100);
    expect(ports.get("high")).toBeLessThan(ports.get("mid")!);
    expect(ports.get("mid")).toBeLessThan(ports.get("low")!);
  });

  it("hands out lanes from the middle outwards, per channel", () => {
    const lanes = new Lanes(5, 2);
    expect([lanes.next("a"), lanes.next("a"), lanes.next("a"), lanes.next("a"), lanes.next("a")]).toEqual([0, -5, 5, -10, 10]);
    expect(lanes.next("b")).toBe(0);
    // Past the widest lane it starts again from the middle.
    expect(lanes.next("a")).toBe(0);
  });
});
