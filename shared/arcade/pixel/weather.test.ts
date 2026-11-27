import { describe, expect, it } from "vitest";
import { Framebuffer3D } from "./raster3d";
import { WeatherFx } from "./weather";

const run = (seed: number, ticks: number) => {
  const w = new WeatherFx(60, seed);
  for (let i = 0; i < ticks; i++) w.step("rain", 1, -0.8, 100, 140);
  const fb = new Framebuffer3D(100, 140);
  fb.buf32.fill(0xff000000);
  w.draw(fb);
  return { w, fb };
};

describe("weather (slice 15)", () => {
  it("respects the cap and intensity, and prefills on a type change", () => {
    const w = new WeatherFx(50, 1);
    w.step("snow", 1, 0, 80, 80);
    expect(w.count).toBe(50);
    for (let i = 0; i < 400; i++) w.step("snow", 0.4, 0, 80, 80);
    expect(w.count).toBe(20);
    w.step("none", 1, 0, 80, 80);
    expect(w.count).toBe(0);
  });

  it("is deterministic under a fixed seed", () => {
    expect(Array.from(run(3, 120).fb.buf32)).toEqual(Array.from(run(3, 120).fb.buf32));
    expect(Array.from(run(3, 120).fb.buf32)).not.toEqual(Array.from(run(4, 120).fb.buf32));
  });

  it("rain paints streaks; none paints nothing", () => {
    expect(run(1, 30).fb.buf32.some((c) => (c & 255) > 0)).toBe(true);
    const w = new WeatherFx(60, 1);
    w.step("none", 1, 0, 50, 50);
    const fb = new Framebuffer3D(50, 50);
    fb.buf32.fill(0xff000000);
    w.draw(fb);
    expect(fb.buf32.every((c) => c === 0xff000000)).toBe(true);
  });

  it("hot ash embers write the glow buffer", () => {
    const w = new WeatherFx(80, 2);
    w.step("ash", 1, 0, 60, 60);
    const fb = new Framebuffer3D(60, 60);
    fb.enableGlow(true);
    w.draw(fb);
    expect(fb.glowDirty).toBe(true);
    expect(fb.glow!.some((v) => v > 0)).toBe(true);
  });
});
