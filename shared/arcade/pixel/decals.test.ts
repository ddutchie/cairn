import { describe, expect, it } from "vitest";
import { Framebuffer3D, makeCam3D, type LightRig } from "./raster3d";
import { GroundDecals, castGroundShadow } from "./decals";

const RIG: LightRig = { ambientR: 0.4, ambientG: 0.4, ambientB: 0.4, sunDirX: 0, sunDirY: -1, sunDirZ: 0.5, sunR: 0.6, sunG: 0.6, sunB: 0.6, points: [] };

describe("decals & castGroundShadow", () => {
  it("caps GroundDecals, expires by TTL, and draws stippled fans onto Framebuffer3D", () => {
    const fb = new Framebuffer3D(80, 80);
    fb.clearSky(220, 220, 220, 220, 220, 220);
    fb.setLights(RIG);
    const cam = makeCam3D({ x: 0, y: -50, z: 40 }, { x: 0, y: 0, z: 0 }, 80, 80, 55, 4, 300);

    const decals = new GroundDecals(3);
    decals.add(0, 0, 10, 100, [20, 15, 25]);
    decals.add(2, 0, 10, 100, [20, 15, 25]);
    decals.add(-2, 0, 10, 100, [20, 15, 25]);
    decals.add(0, 2, 10, 10, [20, 15, 25]);
    expect(decals.count).toBe(3);

    decals.draw(fb, cam, () => 0, 0, 0, 100);
    expect(fb.lights).toBe(RIG);
    expect(fb.stipple).toBe(false);
    let darkened = 0;
    for (let i = 0; i < fb.rgba.length; i += 4) if (fb.rgba[i] < 100) darkened++;
    expect(darkened).toBeGreaterThan(8);

    decals.step(10);
    expect(decals.count).toBe(2);
    decals.clear();
    expect(decals.count).toBe(0);
  });

  it("castGroundShadow shifts away from active fires when fireShadowK > 0 and restores state", () => {
    const fbA = new Framebuffer3D(80, 80);
    const fbB = new Framebuffer3D(80, 80);
    fbA.clearSky(220, 220, 220, 220, 220, 220);
    fbB.clearSky(220, 220, 220, 220, 220, 220);
    const cam = makeCam3D({ x: 0, y: -50, z: 40 }, { x: 0, y: 0, z: 0 }, 80, 80, 55, 4, 300);
    fbA.setLights(RIG);
    castGroundShadow(fbA, cam, 0, 0, 8, () => 0, -4, 0, { manageRig: true });
    expect(fbA.lights).toBe(RIG);
    expect(fbA.stipple).toBe(false);

    castGroundShadow(fbB, cam, 0, 0, 8, () => 0, -4, 0, {
      fires: [{ x: -20, y: 0, r: 80, on: true }],
      fireShadowK: 1,
    });
    expect(Array.from(fbA.rgba)).not.toEqual(Array.from(fbB.rgba));
  });
});
