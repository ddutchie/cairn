import { describe, expect, it } from "vitest";
import { StackerSim } from "@cairn/shared/arcade/stacker/sim";

describe("cleared tasks", () => {
  it("lists the tasks a run placed, not notes, and starts afresh on retry", () => {
    const labels = [{ label: "SHIP IT", kind: "card" as const }, { label: "A NOTE", kind: "note" as const }];
    const sim = new StackerSim({ width: 180, height: 320, labels, rand: () => 0.5 });
    sim.tap();
    for (let i = 0; i < 6; i++) {
      sim.mover!.x = sim.top.x;
      sim.tap();
    }
    expect(sim.cleared.length).toBeGreaterThan(0);
    expect(sim.cleared.every((t) => t === "SHIP IT")).toBe(true);
    sim.mover!.x = sim.top.x + sim.top.w + 10;
    sim.tap();
    expect(sim.state).toBe("over");
    for (let i = 0; i < 200; i++) sim.step();
    sim.tap();
    expect(sim.state).toBe("play");
    expect(sim.cleared).toEqual([]);
  });
});
