import { describe, expect, it } from "vitest";
import { Framebuffer3D, makeCam3D, type LightRig } from "./raster3d";
import { VoxelParticles, drawVoxelFlame, drawVoxelPlume } from "./voxels";

const RIG: LightRig = {
  ambientR: 0.35,
  ambientG: 0.35,
  ambientB: 0.38,
  sunDirX: 0.3,
  sunDirY: -0.5,
  sunDirZ: 0.8,
  sunR: 0.8,
  sunG: 0.78,
  sunB: 0.72,
  points: [],
};

function makeScene(glow = true) {
  const fb = new Framebuffer3D(96, 96);
  fb.enableGlow(glow);
  fb.clearSky(0, 0, 0, 0, 0, 0);
  const cam = makeCam3D({ x: 0, y: -48, z: 24 }, { x: 0, y: 0, z: 8 }, 96, 96, 55, 4, 400);
  return { fb, cam };
}

function litPixels(rgba: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i] + rgba[i + 1] + rgba[i + 2] > 0) n++;
  }
  return n;
}

function maxGlow(glow: Uint8Array | null): number {
  if (!glow) return 0;
  let m = 0;
  for (let i = 0; i < glow.length; i++) if (glow[i] > m) m = glow[i];
  return m;
}

describe("3D voxel particle system", () => {
  it("drawVoxelFlame renders faceted glowing cubes, dims glow by glowK, freezes on calm, and restores fb state", () => {
    const night = makeScene(true);
    night.fb.setLights(RIG);
    night.fb.stipple = true;
    night.fb.glowPaint = 42;
    drawVoxelFlame(night.fb, night.cam, { x: 0, y: 0, baseZ: 0, size: 1, heat: 0.9, glowK: 1, daylight: 0.16, t: 30 });

    expect(litPixels(night.fb.rgba)).toBeGreaterThan(20);
    expect(maxGlow(night.fb.glow)).toBeGreaterThan(150);
    // Restores framebuffer state touched during drawing
    expect(night.fb.lights).toBe(RIG);
    expect(night.fb.stipple).toBe(true);
    expect(night.fb.glowPaint).toBe(42);

    const day = makeScene(true);
    drawVoxelFlame(day.fb, day.cam, { x: 0, y: 0, baseZ: 0, size: 1, heat: 0.9, glowK: 0, daylight: 1, t: 30 });
    expect(litPixels(day.fb.rgba)).toBeGreaterThan(20);
    expect(maxGlow(day.fb.glow)).toBeLessThan(30);

    const calmA = makeScene(false);
    const calmB = makeScene(false);
    drawVoxelFlame(calmA.fb, calmA.cam, { x: 0, y: 0, baseZ: 0, t: 10, calm: true });
    drawVoxelFlame(calmB.fb, calmB.cam, { x: 0, y: 0, baseZ: 0, t: 250, calm: true });
    expect(Array.from(calmA.fb.rgba)).toEqual(Array.from(calmB.fb.rgba));
  });

  it("drawVoxelPlume renders rising columns & restores fb state", () => {
    const a = makeScene(true);
    a.fb.setLights(RIG);
    drawVoxelPlume(a.fb, a.cam, {
      x: 0,
      y: 0,
      baseZ: 0,
      count: 6,
      height: 22,
      spread: 2.5,
      spiral: 5,
      size: 1.5,
      endSize: 0.8,
      color: [76, 201, 240],
      tipColor: [255, 242, 192],
      glow: 200,
      t: 45,
    });
    expect(litPixels(a.fb.rgba)).toBeGreaterThan(10);
    expect(maxGlow(a.fb.glow)).toBeGreaterThan(80);
    expect(a.fb.lights).toBe(RIG);
    expect(a.fb.glowPaint).toBe(0);

    const c1 = makeScene(false);
    const c2 = makeScene(false);
    drawVoxelPlume(c1.fb, c1.cam, { x: 0, y: 0, baseZ: 0, color: [200, 210, 220], t: 5, calm: true });
    drawVoxelPlume(c2.fb, c2.cam, { x: 0, y: 0, baseZ: 0, color: [200, 210, 220], t: 99, calm: true });
    expect(Array.from(c1.fb.rgba)).toEqual(Array.from(c2.fb.rgba));
  });

  it("VoxelParticles enforces cap, deterministically steps physics & floor bounce, draws to fb, and clears", () => {
    const mkPool = () => {
      const vp = new VoxelParticles(8, 99);
      vp.burst(0, 0, 4, 6, [[255, 200, 90], [255, 110, 40]], { speed: 1.4, lift: 1.2, life: 10, size: 1.4, glow: 210, floorZ: 2 });
      vp.spray(0, 0, 5, 0.5, 0, 1.0, 5, [[230, 240, 255]], { life: 8, size: 1.3, lit: true, floorZ: 2 });
      return vp;
    };

    const p1 = mkPool();
    const p2 = mkPool();
    expect(p1.count).toBe(8); // capped at 8

    // Draw writes glowing & lit boxes while restoring fb state
    const s = makeScene(true);
    s.fb.setLights(RIG);
    p1.draw(s.fb, s.cam);
    expect(litPixels(s.fb.rgba)).toBeGreaterThan(10);
    expect(maxGlow(s.fb.glow)).toBeGreaterThan(100);
    expect(s.fb.lights).toBe(RIG);
    expect(s.fb.glowPaint).toBe(0);
    expect(s.fb.stipple).toBe(false);

    // Identical stepping produces identical framebuffer output
    p1.step(3, 0.05, 0);
    p2.step(3, 0.05, 0);
    const s1 = makeScene(false);
    const s2 = makeScene(false);
    p1.draw(s1.fb, s1.cam);
    p2.draw(s2.fb, s2.cam);
    expect(Array.from(s1.fb.rgba)).toEqual(Array.from(s2.fb.rgba));

    // Floor clamping + lifetime expiry
    const floorPool = new VoxelParticles(4, 1);
    floorPool.spawn({ x: 0, y: 0, z: 2.2, vx: 0, vy: 0, vz: -1.5, grav: -0.4, drag: 1, life: 6, size: 1, r: 255, g: 255, b: 255, floorZ: 2 });
    floorPool.step(3);
    const sf = makeScene(false);
    floorPool.draw(sf.fb, sf.cam);
    expect(floorPool.count).toBe(1);
    floorPool.step(3);
    expect(floorPool.count).toBe(0);

    p1.clear();
    expect(p1.count).toBe(0);
  });
});
