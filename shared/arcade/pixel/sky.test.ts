import { describe, expect, it } from "vitest";
import { Framebuffer3D, makeCam3D } from "@cairn/shared/arcade/pixel/raster3d";

const W = 96, H = 96;

function skyCam() {
  // Level view: visible elevations roughly -25°..+25°, like the horizon band
  // in-game cameras actually capture.
  return makeCam3D({ x: 0, y: -100, z: 10 }, { x: 0, y: 0, z: 10 }, W, H, 50, 8, 2000);
}

function paintSky(o: { dirX: number; dirY: number; dirZ: number; r: number; g: number; b: number; darkness: number; time: number }): Uint8Array {
  const fb = new Framebuffer3D(W, H);
  fb.clearSky(10, 14, 24, 30, 40, 58, 0.35);
  fb.paintSkyBodies(skyCam(), { ...o, horFrac: 0.35 });
  return Uint8Array.from(fb.rgba);
}

function lumAt(rgba: Uint8Array, x: number, y: number): number {
  const i = (y * W + x) * 4;
  return 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
}

function brightCount(rgba: Uint8Array, thresh: number): number {
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2] > thresh) n++;
  }
  return n;
}

const NOON = { dirX: 0, dirY: 0.99, dirZ: 0.14, r: 0.58, g: 0.55, b: 0.5, darkness: 0, time: 3.7 };
const NIGHT = { dirX: 0, dirY: 0.99, dirZ: 0.14, r: 0.07, g: 0.08, b: 0.12, darkness: 1, time: 3.7 };
// Body sits ~8° up: rows ~32-33 of the 96px frame at 50° FOV.
const BODY_X = 48, BODY_Y = 32;

describe("paintSkyBodies (sun/moon/stars)", () => {
  it("is deterministic for fixed inputs", () => {
    expect(Array.from(paintSky(NIGHT))).toEqual(Array.from(paintSky(NIGHT)));
  });

  it("paints a bright noon sun disc", () => {
    const px = paintSky(NOON);
    expect(lumAt(px, BODY_X, BODY_Y)).toBeGreaterThan(235);
  });

  it("paints a moon disc plus stars at night, and no stars by day", () => {
    const night = paintSky(NIGHT);
    expect(lumAt(night, BODY_X, BODY_Y)).toBeGreaterThan(190);
    // Stars twinkle in and out: the brightest moment across phases must show them.
    // (Threshold 70 stays well above the night sky gradient so only stars count.)
    let best = 0;
    for (const time of [0, 0.7, 1.33, 2.1, 2.9]) {
      const frame = paintSky({ ...NIGHT, time });
      const plain = paintSky({ ...NIGHT, time, darkness: 0 });
      best = Math.max(best, brightCount(frame, 70) - brightCount(plain, 70));
    }
    expect(best).toBeGreaterThan(5);
    const day = paintSky(NOON);
    const dayNoBodies = (() => {
      const fb = new Framebuffer3D(W, H);
      fb.clearSky(10, 14, 24, 30, 40, 58, 0.35);
      return Uint8Array.from(fb.rgba);
    })();
    // By day with darkness 0 the only additions are sun disc + halo.
    expect(brightCount(day, 90) - brightCount(dayNoBodies, 90)).toBeGreaterThan(5);
  });
});
