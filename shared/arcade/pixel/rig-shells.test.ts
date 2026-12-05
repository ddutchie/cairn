/**
 * Every game's rigs: built through `buildRig`, which reports any part that is
 * not a closed, outward shell in `kit.issues`. Little Fire's rigs are checked
 * in its own `rigs.test.ts`; this covers the other games.
 */
import { describe, expect, it, vi } from "vitest";
import type { RigKit } from "./rig";

const built: RigKit[] = [];
vi.mock("./rig", async (orig) => {
  const mod = await orig<typeof import("./rig")>();
  return { ...mod, buildRig: (...args: Parameters<typeof mod.buildRig>) => { const kit = mod.buildRig(...args); built.push(kit); return kit; } };
});

const shell = (issue: string) => / is open| winds inward/.test(issue);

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
    // Its shared part lists leave some joints empty on purpose (a ghost has no legs); only shells count here.
    expect(built.flatMap((k) => k.issues).filter(shell)).toEqual([]);
  });

  it("Tideglass: the keepers", async () => {
    const { TideglassRenderer } = await import("../tideglass/render");
    built.length = 0;
    const npcRig = (TideglassRenderer.prototype as unknown as { npcRig(this: unknown, a: string): unknown }).npcRig;
    npcRig.call({ npcRigs: new Map() }, "#ffb347");
    expect(built).toHaveLength(1);
    expect(built[0].issues.filter(shell)).toEqual([]);
  });
});
