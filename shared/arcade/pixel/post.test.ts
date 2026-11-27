import { describe, expect, it } from "vitest";
import { IDENTITY_GRADE, PostFx, gradeCurves } from "./post";
import { Framebuffer3D, makeCam3D } from "./raster3d";

const flat = (fb: Framebuffer3D, c = 0xff606060) => fb.buf32.fill(c);
const OFF = { bloom: 0, vignette: 0, grain: 0, seed: 0 };

describe("post stage (slice 14)", () => {
  it("identity grade curves are identity; gain warms a channel", () => {
    const lut = gradeCurves(IDENTITY_GRADE);
    for (let i = 0; i < 256; i += 17) expect([lut[i], lut[256 + i], lut[512 + i]]).toEqual([i, i, i]);
    const warm = gradeCurves({ ...IDENTITY_GRADE, gain: [1.2, 1, 1] });
    expect(warm[128]).toBeGreaterThan(warm[256 + 128]);
  });

  it("all-off apply and bloom with no glow change nothing", () => {
    const fb = new Framebuffer3D(40, 40);
    fb.enableGlow(true);
    flat(fb);
    const before = Array.from(fb.buf32);
    new PostFx(4).apply(fb, { ...OFF, bloom: 1 });
    expect(Array.from(fb.buf32)).toEqual(before);
  });

  it.each([2, 4])("bloom (scale %i) brightens around a source and fades with distance", (scale) => {
    const fb = new Framebuffer3D(64, 64);
    flat(fb, 0xff101010);
    const p = new PostFx(scale);
    p.addBloom(fb, 32, 32, 10, 255, 150, 60, 1);
    p.apply(fb, { ...OFF, bloom: 1 });
    const red = (x: number, y: number) => fb.buf32[y * 64 + x] & 255;
    expect(red(32, 32)).toBeGreaterThan(60);
    expect(red(40, 32)).toBeLessThan(red(32, 32));
    expect(red(2, 2)).toBe(16);
    // Grid cleared after apply: a second frame with no sources is a no-op.
    flat(fb, 0xff101010);
    p.apply(fb, { ...OFF, bloom: 1 });
    expect(red(32, 32)).toBe(16);
  });

  it("glow buffer pixels feed bloom with their own colour", () => {
    const fb = new Framebuffer3D(64, 64);
    fb.enableGlow(true);
    flat(fb, 0xff000000);
    fb.splatGlow(32, 32, 6, 255);
    for (let i = 0; i < fb.buf32.length; i++) if (fb.glow![i]) fb.buf32[i] = 0xffff0000; // blue source
    new PostFx(2).apply(fb, { ...OFF, bloom: 1 });
    const c = fb.buf32[32 * 64 + 40];
    expect((c >>> 16) & 255).toBeGreaterThan(c & 255);
  });

  it("vignette darkens corners and leaves the centre", () => {
    const fb = new Framebuffer3D(40, 40);
    flat(fb);
    new PostFx().apply(fb, { ...OFF, vignette: 1 });
    expect(fb.buf32[0] & 255).toBeLessThan(0x60);
    expect(fb.buf32[20 * 40 + 20] & 255).toBe(0x60);
  });

  it("per-tri mist fills tris below `top` and spares those above; grade lut applies in raster", () => {
    const cam = makeCam3D({ x: 0, y: -200, z: 40 }, { x: 0, y: 0, z: 0 }, 64, 64);
    const draw = (z: number, mist: boolean) => {
      const fb = new Framebuffer3D(64, 64);
      fb.clearSky(0, 0, 0, 0, 0, 0);
      fb.mist = mist ? { r: 255, g: 255, b: 255, amount: 0.8, top: 0, depth: 10, near: 50 } : null;
      fb.drawTri(cam, -400, -150, z, 400, -150, z, 0, 400, z, 40, 40, 40, true);
      let max = 0;
      for (const c of fb.buf32) max = Math.max(max, c & 255);
      return max;
    };
    expect(draw(-20, true)).toBeGreaterThan(draw(-20, false) + 50);
    expect(draw(20, true)).toBe(draw(20, false));
    const fb = new Framebuffer3D(8, 8);
    new PostFx().setGrade(fb, { ...IDENTITY_GRADE, gain: [0.5, 0.5, 0.5] });
    fb.clearSky(200, 200, 200, 200, 200, 200);
    expect(fb.buf32[0] & 255).toBe(100);
  });
});
