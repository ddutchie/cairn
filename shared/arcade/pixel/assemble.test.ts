import { describe, expect, it } from "vitest";
import { assemblyTicks, crumbleAt, riseAt, splitMesh } from "./assemble";
import { LowPoly } from "./lowpoly";
import { mulberry32 } from "./terrain";

function sample() {
  const lp = new LowPoly(mulberry32(5), true);
  lp.column(0, 0, 0, 6, 5, 4, 8, { c: "#777777" });
  lp.column(0, 0, 4, 4, 3, 4, 8, { c: "#888888" });
  return lp.build();
}

describe("assemble", () => {
  it("splits every tri into staggered pieces, bottom band first", () => {
    const mesh = sample();
    const pieces = splitMesh(mesh, 4, 3);
    expect(pieces.reduce((n, p) => n + p.mesh.tris.length, 0)).toBe(mesh.tris.length);
    expect(pieces.length).toBeGreaterThan(4);
    for (let i = 1; i < pieces.length; i++) expect(pieces[i].delay).toBeGreaterThan(pieces[i - 1].delay);
    expect(pieces[0].cz).toBeLessThan(pieces[pieces.length - 1].cz);
    expect(splitMesh(mesh, 4, 3).map((p) => p.sp)).toEqual(pieces.map((p) => p.sp));
  });

  it("hides pieces before their delay and settles them all by the end", () => {
    const pieces = splitMesh(sample(), 4, 3);
    const end = assemblyTicks(pieces);
    const last = pieces[pieces.length - 1];
    expect(riseAt(last, last.delay - 1).visible).toBe(false);
    expect(riseAt(last, last.delay + 1).dz).toBeGreaterThan(0);
    for (const p of pieces) {
      const st = riseAt(p, end);
      expect(st.done && st.visible && st.dz === 0 && st.pitch === 0).toBe(true);
    }
  });

  it("crumbles everything out of sight", () => {
    const pieces = splitMesh(sample(), 4, 3);
    const end = assemblyTicks(pieces, true);
    expect(crumbleAt(pieces[0], 10).dz).toBeLessThan(0);
    for (const p of pieces) expect(crumbleAt(p, end).visible).toBe(false);
  });
});
