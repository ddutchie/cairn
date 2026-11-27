import { describe, expect, it } from "vitest";
import { FxTicker } from "./scene3d";

describe("scene3d FxTicker", () => {
  it("tracks key resets and clamps catch-up steps", () => {
    const fx = new FxTicker();
    expect(fx.tick(10)).toEqual({ steps: 1, reset: false });
    expect(fx.tick(12)).toEqual({ steps: 2, reset: false });
    expect(fx.tick(25)).toEqual({ steps: 4, reset: false });
    expect(fx.tick(26, 1)).toEqual({ steps: 0, reset: true });
    expect(fx.tick(29, 1)).toEqual({ steps: 3, reset: false });
    fx.reset();
    expect(fx.tick(50, 2)).toEqual({ steps: 0, reset: true });
    expect(fx.tick(51, 2)).toEqual({ steps: 1, reset: false });
  });
});
