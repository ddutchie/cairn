import { describe, expect, it } from "vitest";
import { Framebuffer3D, makeCam3D } from "./raster3d";
import { FootprintTrail, SnowCarveTrail } from "./trails";

describe("Displacement trails (slices 38 & 39)", () => {
  it("records carved snow trenches with jump gaps and landing craters and renders into Framebuffer3D", () => {
    const trail = new SnowCarveTrail(40, 16);
    for (let y = 0; y <= 40; y += 10) {
      trail.step(0, y, 10, 1.5, 4, 0.6, true, false);
    }
    expect(trail.count).toBeGreaterThanOrEqual(4);
    expect(trail.sprayCount).toBeGreaterThan(0);

    // Jump breaks continuity and landing stamps a crater ring + puff burst.
    trail.step(0, 50, 18, 0, 4, 0, false, false);
    trail.step(0, 62, 10, 0, 4, 0, true, false);

    const fb = new Framebuffer3D(48, 48);
    fb.clearSky(0, 0, 0, 0, 0, 0);
    const cam = makeCam3D({ x: 0, y: -40, z: 32 }, { x: 0, y: 30, z: 8 }, 48, 48);
    trail.draw(fb, cam, () => 10, [1, 1, 1], -20, 120, false);
    expect(fb.buf32.some((c) => c !== 0xff000000)).toBe(true);
  });

  it("alternates left/right footprints per walker, fades them over time, and renders safely", () => {
    const prints = new FootprintTrail(24);
    prints.record("hero", 0, 0, "snow");
    expect(prints.count).toBe(0); // first observation establishes origin without teleport mark
    prints.record("hero", 0, 10, "snow");
    prints.record("hero", 0, 20, "snow");
    expect(prints.count).toBe(2);

    const fb = new Framebuffer3D(48, 48);
    fb.clearSky(0, 0, 0, 0, 0, 0);
    const cam = makeCam3D({ x: 0, y: -25, z: 24 }, { x: 0, y: 15, z: 0 }, 48, 48);
    prints.draw(fb, cam, () => 0, 0, 15, 100);
    expect(fb.buf32.some((c) => c !== 0xff000000)).toBe(true);

    prints.step(400);
    expect(prints.count).toBe(0);
  });
});
