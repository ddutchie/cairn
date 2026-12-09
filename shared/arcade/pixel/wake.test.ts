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

  it("lets cloth react to moving wakes while vegetation still parts around a standing character", () => {
    const wake = new WakeField(8);
    const bend = { bx: 0, by: 0, bz: 0 };
    wake.stamp(0, 0, 0, 0, 15, 0.75, 18, false);
    wake.bendAt(4, 0, false, bend);
    expect(bend.bx).toBeGreaterThan(0);
    wake.bendAt(4, 0, false, bend, true);
    expect(bend).toEqual({ bx: 0, by: 0, bz: 0 });

    wake.stamp(0, 0, 2, 0, 28, 1, 110);
    wake.bendAt(4, 0, false, bend, true);
    expect(bend.bx).toBeGreaterThan(0);
    wake.step(110);
    wake.bendAt(4, 0, false, bend, true);
    expect(bend).toEqual({ bx: 0, by: 0, bz: 0 });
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

  it("leaves still trail marks that fade freshest-first and never bend props", () => {
    const wake = new WakeField(20);
    let x = 0, lastTrail = -1e9;
    for (let f = 0; f < 300; f++) {
      wake.step(1);
      x += 1.2;
      wake.stamp(x, 0, 1.2, 0, 28, 1.0, 110, true);
      if (x - lastTrail > 18) {
        wake.trail(x, 0, 22, 0.7, 170);
        lastTrail = x;
      }
    }
    const out: WakeClearing[] = [];
    wake.toClearings(out);
    // The live stamp survives a full buffer and comes first.
    expect(out[0].x).toBeCloseTo(x);
    expect(out[0].vx).toBeCloseTo(1.2);
    // Trail marks stay where they were dropped, fading with distance behind.
    const trail = out.filter((c) => c.vx === 0);
    expect(trail.length).toBeGreaterThan(6);
    for (let i = 1; i < trail.length; i++) {
      expect(trail[i].x).toBeLessThan(trail[i - 1].x);
      expect(trail[i].strength).toBeLessThanOrEqual(trail[i - 1].strength);
    }
    // Props far behind the hero, on the trail, stay upright.
    const bend = { bx: 0, by: 0, bz: 0 };
    wake.bendAt(trail[3].x, 0, true, bend);
    expect(bend.bx).toBe(0);
    expect(bend.bz).toBe(0);
  });
});
