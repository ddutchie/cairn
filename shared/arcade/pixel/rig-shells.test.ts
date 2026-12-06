/**
 * Every game's rigs: built through `buildRig`, which reports any part that is
 * not a closed, outward shell in `kit.issues`. Little Fire's rigs are checked
 * in its own `rigs.test.ts`; this covers the other games.
 */
import { describe, expect, it, vi } from "vitest";
import type { RigKit } from "./rig";
import type { PixelBackend } from "./painter";

const built: RigKit[] = [];
vi.mock("./rig", async (orig) => {
  const mod = await orig<typeof import("./rig")>();
  return { ...mod, buildRig: (...args: Parameters<typeof mod.buildRig>) => { const kit = mod.buildRig(...args); built.push(kit); return kit; } };
});

/** A backend whose every method is a no-op, so a renderer can be built headless. */
const stubBackend = new Proxy({}, { get: () => () => undefined }) as PixelBackend;

describe("other games' rigs", () => {
  it("Wayfinder: every rigged figure", async () => {
    const { IslandStage3D } = await import("../wayfinder/island3d");
    const models = await import("../wayfinder/models");
    built.length = 0;
    const figures = [models.CAPTAIN_MODEL, models.CAPTAIN_GLASS_MODEL, models.HERMIT_MODEL, models.GHOST_FOE.model, ...Object.values(models.FOE_ROSTER).flat().map((f) => f.model)];
    const rigFor = (IslandStage3D.prototype as unknown as { rigFor(this: unknown, m: unknown, s: number): unknown }).rigFor;
    const self = { rigs: new Map() };
    for (const m of figures) rigFor.call(self, m, 1);
    expect(built.length).toBeGreaterThan(5);
    expect(built.flatMap((k) => k.issues)).toEqual([]);
  });

  it("Tideglass: the keepers", async () => {
    const { TideglassRenderer } = await import("../tideglass/render");
    built.length = 0;
    const npcRig = (TideglassRenderer.prototype as unknown as { npcRig(this: unknown, a: string): unknown }).npcRig;
    npcRig.call({ npcRigs: new Map() }, "#ffb347");
    expect(built).toHaveLength(1);
    expect(built[0].issues).toEqual([]);
  });

  it("Powder Run: the boarder", async () => {
    const { PowderRunRenderer } = await import("../powder-run/render");
    built.length = 0;
    try {
      new PowderRunRenderer(stubBackend, { W: 64, H: 64 } as never);
    } catch {
      // Only the rig matters here: it is built before anything that needs a real sim.
    }
    expect(built.length).toBeGreaterThan(0);
    expect(built.flatMap((k) => k.issues)).toEqual([]);
  });
});
