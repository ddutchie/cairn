import { describe, expect, it } from "vitest";
import { buildCatalogue } from "./catalogue";
import { ViewerSim } from "./scene";

describe("arcade model viewer", () => {
  it("discovers model exports and nested variants across games", () => {
    const entries = buildCatalogue();
    expect(entries.some((entry) => entry.id === "breakout/PADDLE")).toBe(true);
    expect(entries.some((entry) => entry.id === "breakout/BRICKS/project")).toBe(true);
    expect(entries.filter((entry) => entry.game === "little-fire" && entry.group === "CAVE BOSS")).toHaveLength(15);
  });

  it("selects games and models using canvas coordinates", () => {
    const entries = buildCatalogue();
    const sim = new ViewerSim(233, 320, entries.length);
    sim.catalogue = entries;
    sim.down(20, 10);
    sim.up();
    const gameRow = sim.choices.findIndex((choice) => choice.label === "breakout");
    expect(gameRow).toBeGreaterThanOrEqual(0);
    sim.down(20, 32 + gameRow * 20 + 5);
    sim.up();
    expect(sim.game).toBe("breakout");
    sim.down(180, 10);
    sim.up();
    const target = sim.choices[1].index;
    sim.down(20, 57);
    sim.up();
    expect(sim.index).toBe(target);
  });
});
