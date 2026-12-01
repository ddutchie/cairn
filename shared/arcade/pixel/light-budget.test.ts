/** Light slots fade as they change hands, and culled triangles still cast shadows. */
import { describe, expect, it } from "vitest";
import { ptShadowCasters } from "../gpu/shaders/pt-shadow";
import { assignShadows, budgetByScore, edgeFade } from "./light-budget";
import { Framebuffer3D, makeCam3D, type LightRig, type RigPointLight } from "./raster3d";

const light = (x: number): RigPointLight => ({ x, y: 0, z: 0, r: 1, g: 1, b: 1, intensity: 1, range: 50 });

describe("light budget", () => {
  it("never jumps a weight as two lights trade the last slot", () => {
    let last = [0, 0, 0];
    for (let step = 0; step <= 400; step++) {
      // The third light closes in and overtakes the second.
      const scores = [0, 100, 200 - step * 0.5];
      const weights = [0, 0, 0];
      for (const { item, weight } of budgetByScore([0, 1, 2], 2, (i) => scores[i], 40)) weights[item] = weight;
      if (step > 0) weights.forEach((w, i) => expect(Math.abs(w - last[i])).toBeLessThan(0.05));
      last = weights;
    }
    expect(last).toEqual([1, 0, 1]);
  });

  it("keeps everything at full weight under budget, and nothing with no slots", () => {
    expect(budgetByScore([1, 2], 4, (n) => n, 10).map((c) => c.weight)).toEqual([1, 1]);
    expect(budgetByScore([1, 2], 0, (n) => n, 10)).toEqual([]);
    expect([edgeFade(0, 100, 20), edgeFade(90, 100, 20), edgeFade(120, 100, 20)]).toEqual([1, 0.5, 0]);
  });

  it("leaves the others alone when a candidate appears at the limit", () => {
    const weights = (items: number[]) => budgetByScore(items, 2, (n) => n, 40, 150).map((c) => c.weight);
    expect(weights([0, 130])).toEqual([1, 0.5]);
    expect(weights([0, 130, 150])).toEqual([1, 0.5]);
  });

  it("gives shadows only to the chosen lights", () => {
    const all = [light(0), light(10), light(500)];
    assignShadows(all, all.slice(1), 1, (l) => l.x, 40);
    expect(all.map((l) => l.shadow)).toEqual([0, 1, 0]);
  });
});

describe("shadow casters", () => {
  const rig: LightRig = { ambientR: 1, ambientG: 1, ambientB: 1, sunDirX: 0, sunDirY: 0, sunDirZ: 1, sunR: 0, sunG: 0, sunB: 0, points: [] };

  const drawBox = (gpuOnly: boolean, lights: LightRig | null) => {
    const fb = new Framebuffer3D(64, 64);
    fb.gpuOnly = gpuOnly;
    fb.clearSky(0, 0, 0, 0, 0, 0);
    fb.setLights(lights);
    const cam = makeCam3D({ x: 0, y: -80, z: 60 }, { x: 0, y: 0, z: 0 }, 64, 64, 50, 1, 500);
    fb.drawBox(cam, -10, -10, 0, 10, 10, 20, 100, 100, 100);
    return fb;
  };

  it("records the faces the camera can't see, so all ten triangles reach the shadow map", () => {
    const fb = drawBox(true, rig);
    expect(fb.casterCount).toBeGreaterThan(0);
    expect(fb.record!.length + fb.casterCount).toBe(10);
  });

  it("records none in software or for unlit paint, and starts each frame empty", () => {
    expect(drawBox(false, rig).casterCount).toBe(0);
    expect(drawBox(true, null).casterCount).toBe(0);
    const fb = drawBox(true, rig);
    fb.clearSky(0, 0, 0, 0, 0, 0);
    expect(fb.casterCount).toBe(0);
  });
});

describe("shadow casting lights", () => {
  it("takes the lights a game chose, else the first if it is bright enough", () => {
    const pt = (intensity: number, shadow?: number) => ({ prm: [intensity, 0.01], shadow });
    expect(ptShadowCasters([pt(0.1), pt(1)])).toEqual([]);
    expect(ptShadowCasters([pt(1), pt(1)])).toEqual([{ light: 0, strength: 1 }]);
    expect(ptShadowCasters([pt(1, 0), pt(1, 0.5), pt(1, 1)])).toEqual([{ light: 2, strength: 1 }, { light: 1, strength: 0.5 }]);
  });
});

describe("off-screen caster zone", () => {
  it("reaches around any shadow casting light, not only the first", () => {
    const fb = new Framebuffer3D(64, 64);
    const cam = makeCam3D({ x: 0, y: -80, z: 60 }, { x: 0, y: 0, z: 0 }, 64, 64, 50, 1, 500);
    const zone = fb as unknown as { inShadowZone(c: typeof cam, x: number, y: number, z: number, rad: number): boolean };
    const near = (shadow: number) => {
      fb.setLights({ ambientR: 1, ambientG: 1, ambientB: 1, sunDirX: 0, sunDirY: 0, sunDirZ: 1, sunR: 0, sunG: 0, sunB: 0, points: [light(0), { ...light(2000), shadow }] });
      return zone.inShadowZone(cam, 2010, 0, 0, 5);
    };
    expect([near(1), near(0)]).toEqual([true, false]);
  });
});
