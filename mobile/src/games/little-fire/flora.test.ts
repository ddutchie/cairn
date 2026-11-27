import { describe, expect, it } from "vitest";
import { getFlora, speciesFor } from "@cairn/shared/arcade/little-fire/flora";
import { getForestMeshes } from "@cairn/shared/arcade/little-fire/models";

describe("little-fire procedural flora (slice 19)", () => {
  const flora = getFlora();
  const all = [...flora.pine, ...flora.broadleaf, ...flora.willow, ...flora.charred];
  const oak = getForestMeshes().oakTrees;
  const oakAvg = oak.reduce((n, m) => n + m.tris.length, 0) / oak.length;

  it("stays near the old oak's tri budget, with a LOD under 40%", () => {
    for (const m of all) {
      expect(m.tris.length).toBeLessThanOrEqual(oakAvg * 1.35);
      expect(m.lod!.tris.length / m.tris.length).toBeLessThanOrEqual(0.4);
    }
  });

  it("carries sway weights: rooted trunk base, moving crown", () => {
    for (const m of all) {
      expect(m.sway!.length).toBe(m.tris.length * 3);
      // Lowest vertex's weight is 0 (trunk), highest weights reach well into the crown.
      let lowZ = Infinity, lowW = 1;
      m.tris.forEach((t, i) => [t.az, t.bz, t.cz].forEach((z, k) => { if (z < lowZ) { lowZ = z; lowW = m.sway![i * 3 + k]; } }));
      expect(lowW).toBe(0);
      expect(Math.max(...m.sway!)).toBeGreaterThan(0.5);
    }
  });

  it("is built once and deterministically", () => {
    expect(getFlora()).toBe(flora);
    expect(flora.pine[0].tris[5]).toEqual(getFlora().pine[0].tris[5]);
  });

  it("picks species by zone and river", () => {
    expect(speciesFor("oak", "crags", 500)).toBe("pine");
    expect(speciesFor("birch", "crags", 500)).toBe("charred");
    expect(speciesFor("birch", "cavern", 500)).toBe("pine");
    expect(speciesFor("oak", "woods", 20)).toBe("willow");
    expect(speciesFor("birch", "woods", 20)).toBe("birch");
    expect(speciesFor("oak", "woods", 300)).toBe("broadleaf");
    expect(speciesFor("oak", "hollow", 300)).toBe("willow");
  });
});
