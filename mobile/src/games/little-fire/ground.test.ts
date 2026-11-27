import { describe, expect, it } from "vitest";
import {
  BAKE_N,
  bakeGround,
  bakeIndex,
  type BakedGroundSource,
} from "@cairn/shared/arcade/little-fire/ground";

const base: BakedGroundSource = {
  seed: 7,
  groundHeight: () => 6,
  zoneAt: () => "woods",
  isDirtPath: () => false,
  isWater: () => false,
  riverCenterY: () => 1000,
  riverHalfWidth: () => 20,
  npcFires: [],
  trees: [],
  rocks: [],
  tent: { x: 500, y: 500 },
  fire: { x: 500, y: -500 },
};

const read = (data: Float32Array, x: number, y: number) => {
  const i = bakeIndex(x, y);
  expect(i).toBeGreaterThanOrEqual(0);
  const o = i * 4;
  return { r: data[o], g: data[o + 1], b: data[o + 2], ao: data[o + 3] };
};

describe("bakeGround", () => {
  it("is deterministic per seed", () => {
    const a = bakeGround(base);
    const b = bakeGround(base);
    expect(a.seed).toBe(7);
    expect(a.data).toEqual(b.data);
  });

  it("darkens valley creases and not ridges", () => {
    const dip: BakedGroundSource = {
      ...base,
      groundHeight: (x) => -8 * Math.exp(-(x / 40) * (x / 40)),
      tent: { x: 500, y: 500 },
      fire: { x: 500, y: -500 },
    };
    const g = bakeGround(dip);
    const mid = read(g.data, 10, 10);
    const side = read(g.data, 110, 10);
    expect(mid.ao).toBeLessThan(side.ao - 0.03);
    expect(side.ao).toBe(1);
  });

  it("adds contact AO under props", () => {
    const g = bakeGround({ ...base, trees: [{ x: 10, y: 10, scale: 1 }] });
    const under = read(g.data, 10, 10);
    const clear = read(g.data, 110, 110);
    expect(under.ao).toBeLessThan(0.85);
    expect(clear.ao).toBe(1);
  });

  it("covers high cells in pale snow and keeps low cells mossy", () => {
    const peaks = bakeGround({ ...base, groundHeight: () => 24 });
    const top = read(peaks.data, 10, 10);
    expect(top.r).toBeGreaterThan(165);
    expect(top.g).toBeGreaterThan(165);
    expect(top.b).toBeGreaterThan(165);
    const low = bakeGround(base);
    const moss = read(low.data, 210, 10);
    expect(moss.r).toBeLessThan(150);
    expect(moss.g).toBeGreaterThan(moss.r);
  });

  it("lays flagstone in ruins with mortar seams", () => {
    const g = bakeGround({ ...base, zoneAt: () => "ruins" });
    let min = 255, max = 0;
    for (let ix = 30; ix < 40; ix++) {
      for (let iy = 30; iy < 40; iy++) {
        const o = (iy * BAKE_N + ix) * 4;
        min = Math.min(min, g.data[o]);
        max = Math.max(max, g.data[o]);
      }
    }
    // Mortar seams (0.7×) plus per-stone tone: the patch is not uniform.
    expect(max - min).toBeGreaterThan(12);
  });

  it("rejects out-of-square lookups", () => {
    expect(bakeIndex(900, 0)).toBe(-1);
    expect(bakeIndex(0, -900)).toBe(-1);
    expect(bakeIndex(0, 0)).toBeGreaterThanOrEqual(0);
  });

  it("bakes zone water bases for river cells", () => {
    const g = bakeGround({ ...base, isWater: (x) => x > 0, zoneAt: () => "cavern" });
    const wet = read(g.data, 10, 10);
    expect(wet.ao).toBe(1);
    expect([wet.r, wet.g, wet.b]).toEqual([70, 110, 140]);
    const dry = bakeGround({ ...base, isWater: () => false, zoneAt: () => "cavern" });
    const land = read(dry.data, 10, 10);
    expect([land.r, land.g, land.b]).not.toEqual([70, 110, 140]);
  });
});
