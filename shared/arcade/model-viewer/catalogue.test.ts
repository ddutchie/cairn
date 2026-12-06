import { describe, expect, it } from "vitest";
import { buildCatalogue } from "./catalogue";
import { ViewerSim } from "./scene";
import { foeMoves, foePreviewTicks } from "./little-fire-foes";
import type { FoeKind } from "../little-fire/models";
import { FOES } from "../little-fire/foes";
import { ensureFB, makeCam3D } from "../pixel/raster3d";

describe("arcade model viewer", () => {
  it("discovers model exports and nested variants across games", () => {
    const entries = buildCatalogue();
    expect(entries.some((entry) => entry.id === "breakout/PADDLE")).toBe(true);
    expect(entries.some((entry) => entry.id === "breakout/BRICKS/project")).toBe(true);
    expect(entries.filter((entry) => entry.game === "little-fire" && entry.group === "CAVE BOSS")).toHaveLength(15);
  });

  it("animates every foe kind through its shared and own moves, then death", () => {
    const foes = buildCatalogue().filter((entry) => entry.game === "little-fire" && entry.group.endsWith("FOE"));
    const fb = ensureFB(null, 120, 120, 14_400);
    const cam = makeCam3D({ x: 0, y: -120, z: 80 }, { x: 0, y: 0, z: 8 }, fb.w, fb.h, 42, 4, 2000);
    for (const kind of Object.keys(FOES)) expect(foes.some((entry) => entry.group === "FOE" && entry.name === kind.toUpperCase())).toBe(true);
    for (const entry of foes) {
      const kind = entry.name.toLowerCase() as FoeKind;
      const states: string[] = [];
      for (let tick = 0; tick < foePreviewTicks(kind); tick++) {
        const s = entry.preview!.draw(fb, cam, tick);
        if (states.at(-1) !== s) states.push(s);
      }
      expect(states).toEqual([...foeMoves(kind).map((m) => m.name), "DEATH"]);
    }
  });

  it("shows a strike that differs from standing still, for every kind", () => {
    const fb = ensureFB(null, 120, 120, 14_400);
    const cam = makeCam3D({ x: 0, y: -120, z: 80 }, { x: 0, y: 0, z: 8 }, fb.w, fb.h, 42, 4, 2000);
    for (const entry of buildCatalogue().filter((e) => e.game === "little-fire" && e.group === "FOE")) {
      const kind = entry.name.toLowerCase() as FoeKind;
      const moves = foeMoves(kind);
      const startOf = (name: string) => moves.slice(0, moves.findIndex((m) => m.name === name)).reduce((n, m) => n + m.ticks, 0);
      const frameAt = (tick: number) => {
        // A few frames first, so cross-fades have run as they would in playback.
        for (let t = Math.max(0, tick - 10); t < tick; t++) entry.preview!.draw(fb, cam, t);
        const out = ensureFB(null, 120, 120, 14_400);
        entry.preview!.draw(out, cam, tick);
        return Array.from(out.buf32);
      };
      const strike = moves.find((m) => m.name === "STRIKE" || m.name === "SHOOT")!.name;
      // Skeletons strike on their own beat (its dance), so their shared strike pose is the idle one.
      if (kind !== "skeleton") expect(frameAt(startOf(strike) + 1), kind).not.toEqual(frameAt(0));
      for (const m of FOES[kind].showcase ?? []) expect(frameAt(startOf(m.name) + Math.floor(m.ticks / 2)), `${kind} ${m.name}`).not.toEqual(frameAt(0));
    }
  });

  it("holds one move: tap the move name or press up and down to step through", () => {
    const sim = new ViewerSim(233, 320, 1);
    sim.moveCount = 3;
    sim.down(20, 320 - 38);
    sim.up();
    expect(sim.hold).toBe(0);
    sim.setKey("ArrowDown", true);
    sim.setKey("ArrowDown", true);
    expect(sim.hold).toBe(2);
    sim.setKey("ArrowDown", true);
    expect(sim.hold).toBeNull();
    sim.setKey("ArrowUp", true);
    expect(sim.hold).toBe(2);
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
