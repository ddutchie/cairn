import { describe, expect, it } from "vitest";
import { DarknessMask, drawFlame2D } from "./fx2d";

describe("fx2d", () => {
  it("cuts light pools out of DarknessMask and reuses its RGBA buffer", () => {
    const mask = new DarknessMask();
    let lastDraw: { w: number; h: number; rgba: Uint8Array } | null = null;
    mask.render(
      32, 32, 0, 0,
      [[16, 16, 12]],
      0.6,
      (w, h, rgba) => { lastDraw = { w, h, rgba }; },
      () => {},
    );
    expect(lastDraw).not.toBeNull();
    const bufRef = mask.buf;
    const centerAlpha = lastDraw!.rgba[(4 * 8 + 4) * 4 + 3];
    const cornerAlpha = lastDraw!.rgba[3];
    expect(centerAlpha).toBeLessThan(cornerAlpha);
    expect(cornerAlpha).toBeGreaterThan(100);

    mask.render(32, 32, 0, 0, [], 0.6, () => {}, () => {});
    expect(mask.buf).toBe(bufRef);
  });

  it("drawFlame2D draws layered flame circles", () => {
    const calls: number[] = [];
    drawFlame2D({ circle: (_x, _y, r) => calls.push(r) }, 10, 10, 1.5, 2);
    expect(calls.length).toBe(3);
    expect(calls[0]).toBeGreaterThan(calls[2]);
  });
});
