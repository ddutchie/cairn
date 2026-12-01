import { describe, expect, it } from "vitest";
import { buildCatalogue } from "./catalogue";
import { ViewerSim } from "./scene";
import { FOE_PREVIEW_TICKS } from "./little-fire-foes";
import { FOES } from "../little-fire/foes";
import { ensureFB, makeCam3D } from "../pixel/raster3d";

describe("arcade model viewer", () => {
  it("discovers model exports and nested variants across games", () => {
    const entries = buildCatalogue();
    expect(entries.some((entry) => entry.id === "breakout/PADDLE")).toBe(true);
    expect(entries.some((entry) => entry.id === "breakout/BRICKS/project")).toBe(true);
    expect(entries.filter((entry) => entry.game === "little-fire" && entry.group === "CAVE BOSS")).toHaveLength(15);
  });

  it("animates every foe kind through idle, walk, wind-up and death", () => {
    const foes = buildCatalogue().filter((entry) => entry.game === "little-fire" && entry.group.endsWith("FOE"));
    const fb = ensureFB(null, 120, 120, 14_400);
    const cam = makeCam3D({ x: 0, y: -120, z: 80 }, { x: 0, y: 0, z: 8 }, fb.w, fb.h, 42, 4, 2000);
    for (const kind of Object.keys(FOES)) expect(foes.some((entry) => entry.group === "FOE" && entry.name === kind.toUpperCase())).toBe(true);
    for (const entry of foes) {
      const states = new Set<string>();
      for (let tick = 0; tick < FOE_PREVIEW_TICKS; tick += 5) states.add(entry.preview!.draw(fb, cam, tick));
      expect([...states]).toEqual(["IDLE", "WALK", "WIND-UP", "DEATH"]);
    }
    // The label comes from the timeline; check the rig actually moves into the stalker's crouch.
    const stalker = foes.find((entry) => entry.group === "FOE" && entry.name === "STALKER")!;
    const frameAt = (tick: number) => {
      const out = ensureFB(null, 120, 120, 14_400);
      stalker.preview!.draw(out, cam, tick);
      return Array.from(out.buf32);
    };
    const windupEnd = FOE_PREVIEW_TICKS - 71;
    expect(frameAt(windupEnd)).not.toEqual(frameAt(0));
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
