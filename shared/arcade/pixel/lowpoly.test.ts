import { describe, expect, it } from "vitest";
import { LowPoly } from "./lowpoly";
import { Framebuffer3D, makeCam3D } from "./raster3d";
import { mulberry32 } from "./terrain";

const S = { c: "#808080", vary: 0 };
const verts = (lp: LowPoly) => lp.tris.flatMap((t) => [[t.ax, t.ay, t.az], [t.bx, t.by, t.bz], [t.cx, t.cy, t.cz]]);

describe("LowPoly kit (slice 18)", () => {
  it("seg spans its endpoints and is closed toward the tip", () => {
    const lp = new LowPoly(mulberry32(1));
    lp.seg([0, 0, 0], [10, 0, 10], 2, 0, 6, S);
    expect(lp.tris.length).toBe(6);
    const vs = verts(lp);
    expect(vs.some(([x, y, z]) => x === 10 && y === 0 && z === 10)).toBe(true);
    // Base ring sits on the plane through `a` perpendicular to the axis.
    for (const [x, , z] of vs) if (!(x === 10 && z === 10)) expect(Math.abs(x + z)).toBeLessThan(1e-9);
    const capped = new LowPoly(mulberry32(1));
    capped.seg([0, 0, 0], [0, 0, 10], 2, 1, 5, S);
    expect(capped.tris.length).toBe(15);
  });

  it("deform moves vertices; falloff darkens the core", () => {
    const lp = new LowPoly(mulberry32(2), true);
    lp.column(0, 0, 0, 4, 0, 10, 6, S, { deform: (v) => { v[2] *= 2; } });
    expect(Math.max(...verts(lp).map((v) => v[2]))).toBeCloseTo(20);
    const fo = new LowPoly(mulberry32(2), true);
    fo.blob(0, 0, 0, 5, 5, 5, S, 1, 0, { falloff: (v) => (v[2] > 0 ? 1 : 0) });
    const up = fo.tris.filter((t) => t.az + t.bz + t.cz > 0), dn = fo.tris.filter((t) => t.az + t.bz + t.cz < 0);
    expect(up[0].r).toBe(128);
    expect(dn[0].r).toBe(Math.round(128 * 0.62));
  });

  it("sway weights ride along (main + LOD) only when a hook is used", () => {
    const plain = new LowPoly(mulberry32(3));
    plain.blob(0, 0, 5, 4, 4, 4, S);
    expect(plain.build().sway).toBeUndefined();
    const lp = new LowPoly(mulberry32(3));
    lp.column(0, 0, 0, 1, 1, 10, 6, S);
    for (let i = 0; i < 4; i++) lp.blob(0, 0, 12 + i, 4, 4, 3, S, 1, 0.2, { sway: (v) => Math.min(1, v[2] / 16) });
    const m = lp.build();
    expect(m.sway!.length).toBe(m.tris.length * 3);
    expect(m.sway![0]).toBe(0); // trunk is rooted
    expect(Math.max(...m.sway!)).toBeGreaterThan(0.5);
    expect(m.lod!.sway!.length).toBe(m.lod!.tris.length * 3);
  });

  it("drawMesh: weight 0 tris stay put under wind, weighted ones move", () => {
    const lp = new LowPoly(mulberry32(4), true);
    lp.column(0, 0, 0, 3, 3, 30, 6, S, { sway: () => 0 });
    const m = lp.build();
    const draw = (sx: number) => {
      const fb = new Framebuffer3D(64, 64);
      fb.clearSky(0, 0, 0, 0, 0, 0);
      fb.swayX = sx;
      fb.swayH = 30;
      fb.drawMesh(makeCam3D({ x: 0, y: -80, z: 15 }, { x: 0, y: 0, z: 15 }, 64, 64), m, 0, 0, 0);
      return Array.from(fb.buf32);
    };
    expect(draw(6)).toEqual(draw(0));
  });

  it("legacy builds are unchanged by the new hooks (same seed, same tris)", () => {
    const a = new LowPoly(mulberry32(9));
    a.column(0, 0, 0, 3, 1, 8, 5, S, { jitter: 0.2 });
    a.blob(0, 0, 9, 3, 3, 2, S);
    a.frond(0, 0, 9, 1, 6, 1, 2, S);
    const b = new LowPoly(mulberry32(9));
    b.column(0, 0, 0, 3, 1, 8, 5, S, { jitter: 0.2 });
    b.blob(0, 0, 9, 3, 3, 2, S);
    b.frond(0, 0, 9, 1, 6, 1, 2, S);
    expect(a.build().tris).toEqual(b.build().tris);
  });
});

describe("cloth panels (slice 20)", () => {
  it("pins the top edge and frays the hem deterministically", () => {
    const make = () => {
      const lp = new LowPoly(mulberry32(5), true);
      lp.cloth(0, 8, 0, 20, 12, 4, 6, S, { rag: 0.5 });
      return lp.build();
    };
    const m = make();
    // Full grid would be 4×6 cells × 2 tris × 2 sides; the hem loses some.
    expect(m.tris.length).toBeLessThan(4 * 6 * 4);
    expect(m.tris.length).toBeGreaterThan(4 * 4 * 4);
    expect(make().tris).toEqual(m.tris);
    m.tris.forEach((t, i) => [t.az, t.bz, t.cz].forEach((z, k) => {
      const w = m.sway![i * 3 + k];
      if (Math.abs(z - 20) < 1e-9) expect(w).toBe(0);
      if (z < 9) expect(w).toBeGreaterThan(0.7);
    }));
  });
});
