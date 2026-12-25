import { describe, expect, it } from "vitest";
import { makeModel } from "./models";
import { Framebuffer3D, makeCam3D, meshFromModel, screenRay } from "./raster3d";
import type { LightRig } from "./raster3d";

const TEST_RIG: LightRig = {
  ambientR: 0.3, ambientG: 0.3, ambientB: 0.3,
  sunDirX: 0, sunDirY: -1, sunDirZ: 0.5, sunR: 0.6, sunG: 0.6, sunB: 0.6,
  points: [],
};

describe("Software 3D Rasterizer", () => {
  it("can close the exposed underside of an articulated voxel part", () => {
    const model = makeModel(3, 3, 3, (x, y, z) => x === 1 && y === 1 && z === 1 ? "#ff8800" : null);
    const solid = meshFromModel(model, 2, 2, true, true);
    const underside = solid.tris.filter(tri => tri.az === 2 && tri.bz === 2 && tri.cz === 2);
    expect(underside).toHaveLength(2);
    for (const tri of underside) {
      const normalZ = (tri.bx - tri.ax) * (tri.cy - tri.ay) - (tri.by - tri.ay) * (tri.cx - tri.ax);
      expect(normalZ).toBeLessThan(0);
    }
  });

  it("rasterizes a Z-buffered triangle and occludes farther geometry", () => {
    const fb = new Framebuffer3D(64, 64);
    fb.clearSky(10, 20, 40, 20, 40, 80);
    const cam = makeCam3D({ x: 0, y: -40, z: 10 }, { x: 0, y: 0, z: 0 }, 64, 64);

    // Far blue triangle
    fb.drawTri(cam, -20, 10, -10, 20, 10, -10, 0, 10, 20, 0, 0, 255, true);
    // Near red triangle in front of it
    fb.drawTri(cam, -10, 0, -5, 10, 0, -5, 0, 0, 15, 255, 0, 0, true);

    const mid = (32 * 64 + 32) * 4;
    expect(fb.rgba[mid]).toBeGreaterThan(200); // red wins over blue
    expect(fb.rgba[mid + 2]).toBeLessThan(80);
  });

  it("converts a voxel Model into a shaded 3D mesh and renders it", () => {
    const m = makeModel(3, 3, 3, (x, y, z) => (x === 1 && y === 1 && z === 1 ? "#ff8800" : null));
    const mesh = meshFromModel(m, 2);
    expect(mesh.tris.length).toBe(10); // 5 exposed faces (no bottom) * 2 tris

    const fb = new Framebuffer3D(40, 40);
    fb.clearSky(0, 0, 0, 0, 0, 0);
    const cam = makeCam3D({ x: 0, y: -16, z: 12 }, { x: 0, y: 0, z: 3 }, 40, 40);
    fb.drawMesh(cam, mesh, 0, 0, 0);

    let lit = 0;
    for (let i = 0; i < fb.rgba.length; i += 4) {
      if (fb.rgba[i] > 100) lit++;
    }
    expect(lit).toBeGreaterThan(5);
  });

  it("keeps visible box faces and shadow casters in triangle order from either side", () => {
    const corners = Array.from({ length: 8 }, (_, i) =>
      [i & 1 ? 2 : -2, i & 2 ? 2 : -2, i & 4 ? 2 : -2] as const);
    const faces = [[4, 5, 7, 6], [0, 1, 5, 4], [3, 2, 6, 7], [2, 0, 4, 6], [1, 3, 7, 5]];
    for (const eye of [{ x: 10, y: -12, z: 9 }, { x: -10, y: 12, z: -9 }, { x: 0, y: -7, z: 0 }]) {
      const cam = makeCam3D(eye, { x: 0, y: 0, z: 0 }, 128, 128);
      const capture = (box: boolean, quads = false) => {
        const fb = new Framebuffer3D(128, 128);
        fb.setLights(TEST_RIG);
        fb.gpuOnly = true;
        fb.clearSky(0, 0, 0, 0, 0, 0);
        const visible: unknown[][] = [];
        fb.captureGpuTriangle = (...args) => { visible.push(args); };
        if (quads) fb.captureGpuQuad = (ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, r, g, b, emit, lit) => {
          visible.push([ax, ay, az, bx, by, bz, cx, cy, cz, r, g, b, emit, 1, lit], [ax, ay, az, cx, cy, cz, dx, dy, dz, r, g, b, emit, 1, lit]);
        };
        if (box) {
          fb.drawBox(cam, -2, -2, -2, 2, 2, 2, 255, 90, 10, true, 0.75);
        } else {
          for (const [a, b, c, d] of faces) {
            fb.drawTri(cam, ...corners[a], ...corners[b], ...corners[c], 255, 90, 10, false, null, 0.75);
            fb.drawTri(cam, ...corners[a], ...corners[c], ...corners[d], 255, 90, 10, false, null, 0.75);
          }
        }
        return { visible, shadows: fb.casterPos.slice(0, fb.casterCount * 9) };
      };
      expect(capture(true)).toEqual(capture(false));
      expect(capture(true, true)).toEqual(capture(false));
    }
  });

  it("record mode logs kept tris without changing the image", () => {
    const mk = () => {
      const fb = new Framebuffer3D(48, 48);
      fb.clearSky(4, 6, 12, 8, 12, 20);
      fb.setLights(TEST_RIG);
      return fb;
    };
    const cam = makeCam3D({ x: 0, y: -40, z: 10 }, { x: 0, y: 0, z: 0 }, 48, 48);
    const mesh = meshFromModel(makeModel(2, 2, 2, () => "#cc6622"), 2);

    const plain = mk();
    plain.drawMesh(cam, mesh, 0, 0, 0);
    plain.drawTri(cam, -30, 0, -5, 30, 0, -5, 0, 0, 25, 40, 80, 200, true);

    const rec = mk();
    // Rewind: recording starts before clearSky so the sky is captured too.
    rec.record = [];
    rec.clearSky(4, 6, 12, 8, 12, 20);
    rec.drawMesh(cam, mesh, 0, 0, 0);
    rec.drawTri(cam, -30, 0, -5, 30, 0, -5, 0, 0, 25, 40, 80, 200, true);

    // Same pixels with recording on.
    expect(rec.buf32).toEqual(plain.buf32);
    // Mesh tris + 1 drawTri, all with base colors and light refs.
    expect(rec.record!.length).toBeGreaterThanOrEqual(1);
    for (const t of rec.record!) {
      expect(Number.isFinite(t.ax)).toBe(true);
      expect(t.lights).toBe(TEST_RIG);
      expect(t.maxPoints).toBe(8);
    }
    const bases = rec.record!.filter((t) => t.r === 40 && t.g === 80 && t.b === 200);
    expect(bases.length).toBe(1); // the drawTri base survives lighting
    expect(rec.recordSky).toMatchObject({ topR: 4, horB: 20, horFrac: 0.45 });
  });

  it("casts center screen ray straight toward the camera target", () => {
    const cam = makeCam3D({ x: 0, y: -50, z: 25 }, { x: 0, y: 0, z: 0 }, 100, 80);
    const ray = screenRay(cam, 50, 40);
    expect(ray.dir.y).toBeGreaterThan(0.8);
    expect(ray.dir.z).toBeLessThan(-0.3);
  });

  it("blends hemisphere sky/ground ambient and adds opposing fill light", () => {
    const fb = new Framebuffer3D(32, 32);
    const cam = makeCam3D({ x: 0, y: -40, z: 10 }, { x: 0, y: 0, z: 0 }, 32, 32);
    const out = { lr: 0, lg: 0, lb: 0, sr: 0, sg: 0, sb: 0, pr: 0, pg: 0, pb: 0 };

    fb.setLights({
      ambientR: 0.8, ambientG: 0.8, ambientB: 0.8,
      groundR: 0.2, groundG: 0.2, groundB: 0.2,
      sunDirX: 0, sunDirY: 0, sunDirZ: 1,
      sunR: 0, sunG: 0, sunB: 0,
      fillDirX: 1, fillDirY: 0, fillDirZ: 0,
      fillR: 0.25, fillG: 0.3, fillB: 0.4,
      points: [],
    });

    // Upward normal gets full sky ambient.
    fb.litAt(cam, 0, 0, 1, 0, 0, 0, out);
    expect(out.lr).toBeCloseTo(0.8, 5);
    // Horizontal normal pointing away from camera gets mid hemisphere + opposing fill.
    fb.litAt(cam, 1, 0, 0, 0, 0, 0, out);
    expect(out.lr).toBeCloseTo(0.5 + 0.25, 5);
    expect(out.lb).toBeCloseTo(0.5 + 0.4, 5);

    // Omitting ground/fill preserves legacy flat ambient.
    fb.setLights({
      ambientR: 0.6, ambientG: 0.5, ambientB: 0.4,
      sunDirX: 0, sunDirY: 0, sunDirZ: 1,
      sunR: 0, sunG: 0, sunB: 0,
      points: [],
    });
    fb.litAt(cam, 1, 0, 0, 0, 0, 0, out);
    expect([out.lr, out.lg, out.lb]).toEqual([0.6, 0.5, 0.4]);
  });

  it("draws a camera-facing glowing 3D ribbon and restores light state", () => {
    const fb = new Framebuffer3D(48, 48);
    fb.enableGlow(true);
    fb.clearSky(0, 0, 0, 0, 0, 0);
    const cam = makeCam3D({ x: 0, y: -50, z: 20 }, { x: 0, y: 0, z: 0 }, 48, 48);
    const rig = { ambientR: 0.2, ambientG: 0.2, ambientB: 0.2, sunDirX: 0, sunDirY: 0, sunDirZ: 1, sunR: 0.5, sunG: 0.5, sunB: 0.5, points: [] };
    fb.setLights(rig);
    fb.drawRibbon(cam, -12, 0, 2, 12, 0, 2, 2.5, 100, 240, 220, 210);
    expect(fb.lights).toBe(rig);
    expect(fb.glowPaint).toBe(0);
    expect(fb.glowDirty).toBe(true);
    expect(fb.buf32.some((c) => c !== 0xff000000)).toBe(true);
  });

  it("flattens upper mesh vertices with swayZ while keeping root vertices anchored", () => {
    const m = makeModel(1, 1, 3, () => "#68a844");
    const mesh = meshFromModel(m, 4, 4);
    const cam = makeCam3D({ x: 0, y: -32, z: 6 }, { x: 0, y: 0, z: 6 }, 48, 48);

    const renderWith = (swayZ: number) => {
      const fb = new Framebuffer3D(48, 48);
      fb.clearSky(0, 0, 0, 0, 0, 0);
      fb.swayH = 12;
      fb.swayZ = swayZ;
      fb.drawMesh(cam, mesh, 0, 0, 0);
      fb.swayZ = 0;
      let minY = 48, maxY = -1;
      for (let y = 0; y < 48; y++) {
        for (let x = 0; x < 48; x++) {
          if (fb.buf32[y * 48 + x] !== 0xff000000) {
            minY = Math.min(minY, y);
            maxY = Math.max(maxY, y);
          }
        }
      }
      return { minY, maxY };
    };

    const upright = renderWith(0);
    const flattened = renderWith(-7);
    expect(flattened.minY).toBeGreaterThan(upright.minY);
    expect(flattened.maxY).toBe(upright.maxY);
  });

  it("renders a 3x3 shared-vertex patch identically to drawTri", () => {
    const cam = makeCam3D({ x: 10, y: -50, z: 32 }, { x: 10, y: 10, z: 0 }, 48, 48);
    const pre = { lr: 0.9, lg: 1.0, lb: 0.85, sr: 0.05, sg: 0.05, sb: 0.05, pr: 0, pg: 0, pb: 0 };
    const rig = { ambientR: 0.5, ambientG: 0.5, ambientB: 0.5, sunDirX: 0, sunDirY: 0, sunDirZ: 1, sunR: 0.5, sunG: 0.5, sunB: 0.5, points: [] };

    const fbRef = new Framebuffer3D(48, 48);
    fbRef.clearSky(0, 0, 0, 0, 0, 0);
    fbRef.setLights(rig);
    fbRef.drawTri(cam, 0, 0, 0, 10, 0, 1, 10, 10, 2, 120, 160, 100, false, pre);
    fbRef.drawTri(cam, 0, 0, 0, 10, 10, 2, 0, 10, 1, 120, 160, 100, false, pre);

    const fbGrid = new Framebuffer3D(48, 48);
    fbGrid.record = [];
    fbGrid.clearSky(0, 0, 0, 0, 0, 0);
    fbGrid.setLights(rig);
    const state = fbGrid.projectGrid3x3(cam, 0, 0, 10, 0, 1, 0, 1, 2, 1, 0, 1, 0);
    expect(state).toBe(1);
    fbGrid.drawGridTri(0, 1, 4, 120, 160, 100, pre);
    fbGrid.drawGridTri(0, 4, 3, 120, 160, 100, pre);

    expect(Array.from(fbGrid.buf32)).toEqual(Array.from(fbRef.buf32));
    expect(fbGrid.record.length).toBe(2);
    expect(fbGrid.record[0]).toMatchObject({
      ax: 0, ay: 0, az: 0, bx: 10, by: 0, bz: 1, cx: 10, cy: 10, cz: 2,
      r: 120, g: 160, b: 100, lights: rig,
    });
    expect(fbGrid.record[0].pre).toMatchObject({ lr: 0.9, lg: 1.0, lb: 0.85 });
  });

  it("drawBox emits complete, non-degenerate quads on all visible faces including +X", () => {
    const cam = makeCam3D({ x: 30, y: 0, z: 4 }, { x: 0, y: 0, z: 4 }, 48, 48);
    const fb = new Framebuffer3D(48, 48);
    fb.record = [];
    fb.clearSky(0, 0, 0, 0, 0, 0);
    fb.drawBox(cam, -4, -4, 0, 4, 4, 8, 255, 180, 60);

    // Viewing straight at the +X face must produce 2 visible, non-degenerate triangles
    expect(fb.record.length).toBeGreaterThanOrEqual(2);
    for (const tri of fb.record) {
      const abx = tri.bx - tri.ax, aby = tri.by - tri.ay, abz = tri.bz - tri.az;
      const acx = tri.cx - tri.ax, acy = tri.cy - tri.ay, acz = tri.cz - tri.az;
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      expect(Math.hypot(nx, ny, nz)).toBeGreaterThan(1);
    }
  });
});

describe("per-object motion", () => {
  const frame = (fb: Framebuffer3D) => fb.clearSky(0, 0, 0, 0, 0, 0);

  it("measures a mover from where it was drawn last frame", () => {
    const fb = new Framebuffer3D(8, 8);
    const hero = {};
    frame(fb);
    fb.beginMotion(hero, 10, 20, 0);
    expect([fb.motionX, fb.motionY, fb.motionZ]).toEqual([0, 0, 0]);
    fb.endMotion();
    frame(fb);
    fb.beginMotion(hero, 12, 19, 0.5);
    expect([fb.motionX, fb.motionY, fb.motionZ]).toEqual([2, -1, 0.5]);
    // A second draw in the same frame keeps the first motion.
    fb.endMotion();
    fb.beginMotion(hero, 12, 19, 0.5);
    expect(fb.motionX).toBe(2);
    fb.endMotion();
    expect([fb.motionX, fb.motionY, fb.motionZ]).toEqual([0, 0, 0]);
  });

  it("gives no motion after a skipped frame or a jump", () => {
    const fb = new Framebuffer3D(8, 8);
    const foe = {};
    frame(fb);
    fb.beginMotion(foe, 0, 0, 0);
    frame(fb);
    frame(fb);
    fb.beginMotion(foe, 3, 0, 0);
    expect(fb.motionX).toBe(0);
    frame(fb);
    fb.beginMotion(foe, 300, 0, 0);
    expect(fb.motionX).toBe(0);
  });
});
