import { describe, expect, it } from "vitest";
import { Framebuffer3D, makeCam3D } from "./raster3d";
import { GroundFog, WakeField, type WakeClearing } from "./wake";

describe("WakeField & interactive ground fog (slice 36/37)", () => {
  it("stamps moving wakes, coalesces nearby steps, and decays to expiration", () => {
    const wake = new WakeField(8);
    wake.stamp(10, 20, 1.5, 0, 20, 0.9, 20);
    // Coalesces immediately adjacent stamp rather than inflating the buffer.
    wake.stamp(11, 20, 1.8, 0, 20, 0.9, 20);
    expect(wake.count).toBe(1);

    // Distinct distant stamp allocates a second slot.
    wake.stamp(80, 90, 0, 1, 20, 0.8, 10);
    expect(wake.count).toBe(2);

    wake.step(12);
    expect(wake.count).toBe(1);
    wake.step(20);
    expect(wake.count).toBe(0);
  });

  it("bends vegetation radially outward, crushes underfoot, and springs back on unwind", () => {
    const wake = new WakeField(8);
    const out = { bx: 0, by: 0, bz: 0 };

    wake.stamp(0, 0, 2, 0, 24, 1, 40, true);
    // Directly behind/underfoot gets downward flatten.
    wake.bendAt(2, 0, false, out);
    expect(out.bx).toBeGreaterThan(1.5);
    expect(out.bz).toBeLessThan(-0.5);

    // Non-calm spring recoil reverses overshoot vs calm mode across frames.
    wake.clear();
    wake.stamp(0, 0, 0, 0, 20, 1, 40, true);
    wake.step(11); // cos(11 * 0.28) ~ cos(3.08) ~ -1 (spring-back trough)
    wake.bendAt(10, 0, false, out);
    const dynamicBx = out.bx;
    wake.bendAt(10, 0, true, out);
    expect(dynamicBx).toBeLessThan(out.bx);
  });

  it("clears evalMist inside clearing domes and slightly thickens along the rim", () => {
    const cam = makeCam3D({ x: 0, y: -200, z: 40 }, { x: 0, y: 0, z: 0 }, 64, 64);
    const sample = (cx: number, clearing?: WakeClearing[]) => {
      const fb = new Framebuffer3D(64, 64);
      fb.clearSky(0, 0, 0, 0, 0, 0);
      fb.mist = { r: 220, g: 220, b: 220, amount: 0.7, top: 0, depth: 10, near: 50, clearings: clearing };
      fb.drawTri(cam, cx - 20, -20, -20, cx + 20, -20, -20, cx, 20, -20, 30, 30, 30, true);
      let max = 0;
      for (const c of fb.buf32) max = Math.max(max, c & 255);
      return max;
    };

    const base = sample(0);
    const cleared = sample(0, [{ x: 0, y: 0, r: 40, strength: 0.95 }]);
    // At d = 39 on r = 40 -> 0.75*40 < 39 < 1.15*40? Actually r=36 means d=39 is at 1.08*r (outer displaced rim).
    const rim = sample(39, [{ x: 0, y: 0, r: 36, strength: 0.95 }]);
    expect(cleared).toBeLessThan(base - 40);
    expect(rim).toBeGreaterThanOrEqual(sample(39));
  });

  it("renders Z-buffered GroundFog behind open space while occluding behind near geometry", () => {
    const fb = new Framebuffer3D(48, 48);
    fb.clearSky(0, 0, 0, 0, 0, 0);
    const cam = makeCam3D({ x: 0, y: -80, z: 25 }, { x: 0, y: 0, z: 0 }, 48, 48);
    // Near wall on the left half blocking depth in front of the fog plane.
    fb.drawTri(cam, -50, -35, -20, -2, -35, -20, -2, -35, 30, 20, 20, 20, true);
    fb.drawTri(cam, -50, -35, -20, -2, -35, 30, -50, -35, 30, 20, 20, 20, true);
    // Far floor on the right half behind the fog.
    fb.drawTri(cam, 2, -20, -10, 50, -20, -10, 25, 40, -10, 10, 10, 10, true);

    const fog = new GroundFog(8, 3);
    fog.step(14, 0, 8, 0, 0, [], false, 1);
    const beforeLeft = fb.buf32[24 * 48 + 10];
    fog.draw(fb, cam, () => -6, 200, 220, 255, 0.9);
    // Left half behind the near blocker stays identical; right half receives visible fog tint.
    expect(fb.buf32[24 * 48 + 10]).toBe(beforeLeft);
    let rightMaxB = 0;
    for (let x = 26; x < 44; x++) rightMaxB = Math.max(rightMaxB, (fb.buf32[24 * 48 + x] >>> 16) & 255);
    expect(rightMaxB).toBeGreaterThan(20);
  });
});
