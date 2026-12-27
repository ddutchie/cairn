import { describe, expect, it } from "vitest";
import { CueGate, LoudnessBudget, REPEAT_MS } from "./mix";

describe("mix rules", () => {
  it("drops a repeat of the same effect, but not another effect or a later one", () => {
    const gate = new CueGate();
    expect(gate.allow("brick", 1000)).toBe(true);
    expect(gate.allow("brick", 1010)).toBe(false);
    expect(gate.allow("paddle", 1010)).toBe(true);
    expect(gate.allow("brick", 1000 + REPEAT_MS)).toBe(true);
  });

  it("turns a pile-up down, and recovers", () => {
    const budget = new LoudnessBudget();
    const scales = Array.from({ length: 8 }, () => budget.admit("kill", 1000));
    expect(scales[0]).toBe(1);
    expect(scales[7]).toBeLessThan(0.5);
    expect(scales[7]).toBeGreaterThanOrEqual(0.35);
    expect(budget.admit("kill", 2000)).toBe(1);
  });

  it("keeps a burst of hits from turning down pickups", () => {
    const budget = new LoudnessBudget();
    for (let i = 0; i < 8; i++) budget.admit("kill", 0);
    expect(budget.admit("hit", 0)).toBeLessThan(0.6);
    expect(budget.admit("pickup", 0)).toBe(1);
    budget.reset();
    expect(budget.admit("hit", 0)).toBe(1);
  });
});
