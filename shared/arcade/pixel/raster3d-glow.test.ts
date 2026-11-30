import { describe, expect, it } from "vitest";
import { Framebuffer3D, ensureFB, glowOf, makeCam3D, meshFromModel } from "./raster3d";
import { makeModel } from "./models";

import type { LightRig } from "./raster3d";

const RIG: LightRig = { ambientR: 0.3, ambientG: 0.3, ambientB: 0.3, sunDirX: 0, sunDirY: -1, sunDirZ: 0, sunR: 0.7, sunG: 0.7, sunB: 0.7, points: [] };

function scene(glow: boolean) {
  const fb = new Framebuffer3D(64, 64);
  fb.enableGlow(glow);
  fb.clearSky(0, 0, 0, 0, 0, 0);
  const cam = makeCam3D({ x: 0, y: -40, z: 10 }, { x: 0, y: 0, z: 0 }, 64, 64);
  return { fb, cam, mid: 32 * 64 + 32 };
}
const tri = (fb: Framebuffer3D, cam: ReturnType<typeof makeCam3D>, y: number, rgb: number, emit: number) =>
  fb.drawTri(cam, -10, y, -5, 10, y, -5, 0, y, 15, rgb, rgb, rgb, true, null, emit);

describe("glow buffer (slice 13)", () => {
  it("glowOf: zero for in-range unlit, overflow and emit add, clamps", () => {
    expect(glowOf(100, 100, 100, 200, 200, 200, 0)).toBe(0);
    expect(glowOf(200, 200, 200, 315, 255, 255, 0)).toBe(60);
    expect(glowOf(200, 200, 200, 270, 255, 255, 0)).toBe(0);
    expect(glowOf(200, 100, 100, 200, 100, 100, 0.5)).toBe(100);
    expect(glowOf(255, 255, 255, 900, 900, 900, 2)).toBe(255);
  });

  it("is off by default and the legacy path writes none", () => {
    const fb = new Framebuffer3D(8, 8);
    expect(fb.glow).toBeNull();
    const s = scene(true);
    tri(s.fb, s.cam, 0, 200, 1);
    expect(s.fb.glow![s.mid]).toBe(0);
  });

  it("emissive tris write glow on the rig path; same pixels as glow off", () => {
    const on = scene(true), off = scene(false);
    for (const s of [on, off]) { s.fb.setLights(RIG); tri(s.fb, s.cam, 0, 200, 0.8); }
    expect(on.fb.glow![on.mid]).toBeGreaterThan(100);
    expect(Array.from(on.fb.rgba)).toEqual(Array.from(off.fb.rgba));
  });

  it("an occluder in front clears glow; glowPaint marks unlit tris", () => {
    const s = scene(true);
    s.fb.setLights(RIG);
    tri(s.fb, s.cam, 10, 200, 1);
    tri(s.fb, s.cam, 0, 80, 0);
    expect(s.fb.glow![s.mid]).toBe(0);
    s.fb.setLights(null);
    s.fb.glowPaint = 200;
    tri(s.fb, s.cam, -5, 80, 0);
    expect(s.fb.glow![s.mid]).toBe(200);
  });

  it("clearSky resets, splatGlow max-blends with falloff, ensureFB keeps glow on resize", () => {
    const s = scene(true);
    s.fb.splatGlow(32, 32, 6, 200);
    expect(s.fb.glow![s.mid]).toBeGreaterThan(180);
    expect(s.fb.glow![32 * 64 + 37]).toBeLessThan(s.fb.glow![s.mid]);
    s.fb.splatGlow(32, 32, 6, 50);
    expect(s.fb.glow![s.mid]).toBeGreaterThan(180);
    s.fb.clearSky(0, 0, 0, 0, 0, 0);
    expect(s.fb.glow!.every((v) => v === 0)).toBe(true);
    expect(ensureFB(s.fb, 200, 100).glow).not.toBeNull();
  });
});

describe("wind sway (slice 16)", () => {
  const tower = meshFromModel(makeModel(1, 1, 6, () => "#88aa44"), 2);
  const render = (sx: number) => {
    const fb = new Framebuffer3D(64, 64);
    fb.clearSky(0, 0, 0, 0, 0, 0);
    const cam = makeCam3D({ x: 0, y: -40, z: 8 }, { x: 0, y: 0, z: 6 }, 64, 64);
    fb.swayX = sx;
    fb.swayH = 12;
    fb.drawMesh(cam, tower, 0, 0, 0);
    return fb;
  };
  const cols = (fb: Framebuffer3D, y: number) => { const xs: number[] = []; for (let x = 0; x < 64; x++) if (fb.buf32[y * 64 + x] & 0xffffff) xs.push(x); return xs; };
  it("zero wind is the static mesh; wind bends the top, not the base", () => {
    const plain = new Framebuffer3D(64, 64);
    plain.clearSky(0, 0, 0, 0, 0, 0);
    plain.drawMesh(makeCam3D({ x: 0, y: -40, z: 8 }, { x: 0, y: 0, z: 6 }, 64, 64), tower, 0, 0, 0);
    expect(Array.from(render(0).buf32)).toEqual(Array.from(plain.buf32));
    const still = render(0), bent = render(4);
    let topY = 0, botY = 63;
    for (let y = 0; y < 64; y++) if (cols(still, y).length) { topY = topY || y; botY = y; }
    const baseShift = cols(bent, botY - 1)[0] - cols(still, botY - 1)[0];
    const topShift = cols(bent, topY + 2)[0] - cols(still, topY + 2)[0];
    expect(baseShift).toBeLessThanOrEqual(1);
    expect(topShift).toBeGreaterThan(baseShift + 1);
  });
});
