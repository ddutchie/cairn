import { describe, expect, it } from "vitest";
import { mulberry32 } from "../../pixel/terrain";
import { Framebuffer3D, makeCam3D, type Cam3D } from "../../pixel/raster3d";
import { WakeField } from "../../pixel/wake";
import { LittleFireRenderer } from "../render";

const rnd = mulberry32(11), span = (r: number) => (rnd() * 2 - 1) * r;
const camera = () => makeCam3D({ x: span(300), y: span(300), z: 60 + rnd() * 160 }, { x: span(200), y: span(200), z: 0 }, 320, 180);
/** A thing somewhere inside a patch of ground: the patch's answer has to hold for it. */
const inside = (x: number, y: number, z: number, r: number, rad: number) => {
  const a = rnd() * 6.283, tilt = span(1.57), d = rnd() * (r - rad);
  return [x + Math.cos(a) * Math.cos(tilt) * d, y + Math.sin(a) * Math.cos(tilt) * d, z + Math.sin(tilt) * d] as const;
};

describe("asking a patch of plants instead of each plant", () => {
  it("never calls a patch out of view, or wholly in view, when a plant in it is not", () => {
    const fb = new Framebuffer3D(320, 180), seen = { out: 0, part: 0, in: 0 };
    for (let i = 0; i < 6000; i++) {
      const cam = camera(), x = span(400), y = span(400), r = 10 + rnd() * 90, rad = 1 + rnd() * 8;
      const view = fb.sphereView(cam, x, y, 5, r);
      seen[view]++;
      if (view === "part") continue;
      expect(fb.sphereHidden(cam, ...inside(x, y, 5, r, rad), rad)).toBe(view === "out");
    }
    expect(Math.min(seen.out, seen.part, seen.in)).toBeGreaterThan(50);
  });

  it("never says nothing brushes a patch when a plant in it bends", () => {
    let clear = 0;
    for (let i = 0; i < 3000; i++) {
      const wake = new WakeField();
      for (let k = 0; k < 4; k++) wake.stamp(span(200), span(200), 1, 0.5, 6 + rnd() * 20, 1);
      const x = span(200), y = span(200), r = 10 + rnd() * 60;
      if (wake.reaches(x, y, r)) continue;
      clear++;
      const [px, py] = inside(x, y, 0, r, 0), bend = { bx: 0, by: 0, bz: 0 };
      wake.bendAt(px, py, false, bend);
      expect(Math.abs(bend.bx) + Math.abs(bend.by) + Math.abs(bend.bz)).toBe(0);
    }
    expect(clear).toBeGreaterThan(50);
  });

  it("never says a patch is clear of the hero when a plant in it would fade", () => {
    const ren = Object.create(LittleFireRenderer.prototype, {
      sim: { value: { state: "play" } }, cozyBlend: { value: 0, writable: true }, gearBlend: { value: 0 }, npcShot: { value: null },
    }) as {
      cozyBlend: number;
      mayFade(cam: Cam3D, fx: number, fy: number, x: number, y: number, r: number): boolean;
      foregroundFade(cam: Cam3D, fx: number, fy: number, fz: number, ox: number, oy: number, top: number, rad: number): string;
    };
    let faded = 0;
    for (let i = 0; i < 20000; i++) {
      ren.cozyBlend = i % 2;
      const cam = camera(), fx = span(200), fy = span(200), x = span(300), y = span(300), r = 10 + rnd() * 60, rad = rnd() * 10;
      const [px, py] = inside(x, y, 0, r, rad);
      if (ren.foregroundFade(cam, fx, fy, 0, px, py, 400, rad) === "none") continue;
      faded++;
      expect(ren.mayFade(cam, fx, fy, x, y, r + 26)).toBe(true);
    }
    expect(faded).toBeGreaterThan(200);
  });
});
