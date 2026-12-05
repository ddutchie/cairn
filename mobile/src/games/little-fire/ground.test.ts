import { describe, expect, it } from "vitest";
import {
  aoBilinear,
  BAKE_CELL,
  BAKE_N,
  BAKE_R,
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

  it("shades a tree's canopy wherever it stands in its cell, and fades smoothly", () => {
    // On a cell corner: a trunk-sized disc used to miss every cell centre.
    const g = bakeGround({ ...base, trees: [{ x: 0, y: 0, scale: 1 }] });
    expect(aoBilinear(g, 0, 0)).toBeLessThan(0.9);
    const half = BAKE_CELL / 2;
    for (const [x, y] of [[-half, -half], [half, -half], [-half, half], [half, half]]) expect(read(g.data, x, y).ao).toBeLessThan(0.9);
    // Bilinear: monotonic from the trunk out to clear ground, no steps bigger than a few percent.
    let prev = aoBilinear(g, 0, 0);
    for (let d = 2; d <= 40; d += 2) {
      const v = aoBilinear(g, d, 0);
      expect(v).toBeGreaterThanOrEqual(prev - 1e-6);
      expect(v - prev).toBeLessThan(0.06);
      prev = v;
    }
    expect(aoBilinear(g, 200, 200)).toBe(1);
    expect(g.corner.length).toBe((BAKE_N + 1) * (BAKE_N + 1));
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
    expect(bakeIndex(BAKE_R + 10, 0)).toBe(-1);
    expect(bakeIndex(0, -BAKE_R - 10)).toBe(-1);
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

  it("marks deterministic road puddles and darkens damp riverbanks", () => {
    const roadAndBank = bakeGround({
      ...base,
      isDirtPath: (_x, y) => Math.abs(y - 200) < 12,
      riverCenterY: () => 500,
      riverHalfWidth: () => 20,
      isWater: (_x, y) => Math.abs(y - 500) < 20,
    });
    const roadAgain = bakeGround({
      ...base,
      isDirtPath: (_x, y) => Math.abs(y - 200) < 12,
      riverCenterY: () => 500,
      riverHalfWidth: () => 20,
      isWater: (_x, y) => Math.abs(y - 500) < 20,
    });
    expect(roadAndBank.puddles).toEqual(roadAgain.puddles);
    let anyRoadPuddle = false, anyOffRoadPuddle = false;
    for (let i = 0; i < roadAndBank.puddles.length; i++) {
      if (roadAndBank.puddles[i] >= 140) { // 1..120 marks dry shelter, not a puddle
        const iy = Math.floor(i / BAKE_N);
        const my = (iy + 0.5) * BAKE_CELL - BAKE_R;
        if (Math.abs(my - 200) < 12) anyRoadPuddle = true;
        else anyOffRoadPuddle = true;
      }
    }
    expect(anyRoadPuddle).toBe(true);
    expect(anyOffRoadPuddle).toBe(false);

    let bankSum = 0, inlandSum = 0;
    for (let x = 15; x <= 195; x += 20) {
      const bk = read(roadAndBank.data, x, 475);
      const il = read(roadAndBank.data, x, 15);
      bankSum += bk.r + bk.g + bk.b;
      inlandSum += il.r + il.g + il.b;
    }
    expect(bankSum).toBeLessThan(inlandSum);
  });

  it("varies soil mottling and road puddles across workspace seeds", () => {
    const a = bakeGround({ ...base, seed: 7, isDirtPath: (_x, y) => Math.abs(y - 200) < 12 });
    const b = bakeGround({ ...base, seed: 913, isDirtPath: (_x, y) => Math.abs(y - 200) < 12 });
    expect(a.data).not.toEqual(b.data);
    expect(a.puddles).not.toEqual(b.puddles);
  });
});
