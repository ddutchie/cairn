import { describe, expect, it } from "vitest";
import { propMesh, PROP_KINDS } from "./props";

describe("props", () => {
  it("builds every kind with a bounded tri count and a LOD", () => {
    for (const k of PROP_KINDS) {
      const m = propMesh(k, 1);
      expect(m.tris.length).toBeGreaterThan(4);
      expect(m.tris.length).toBeLessThanOrEqual(110);
      if (m.tris.length > 24) expect(m.lod!.tris.length).toBeLessThan(m.tris.length / 2);
      expect(propMesh(k, 1)).toBe(m);
    }
  });

  it("gives grass, reeds and cobwebs wind weights, solid props none", () => {
    expect(propMesh("tuft").sway).toBeTruthy();
    expect(propMesh("reeds").sway).toBeTruthy();
    expect(propMesh("web").sway).toBeTruthy();
    expect(propMesh("well").sway).toBeFalsy();
  });
});
