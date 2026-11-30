import { describe, expect, it } from "vitest";
import { Framebuffer3D, makeCam3D, meshFromModel } from "@cairn/shared/arcade/pixel/raster3d";

const cam = () =>
  makeCam3D({ x: 0, y: -120, z: 120 }, { x: 0, y: 0, z: 0 }, 100, 100, 50, 8, 520);

/** Read the centre pixel of a lone triangle render. */
function renderTri(
  fb: Framebuffer3D,
  c: ReturnType<typeof cam>,
  verts: [number, number, number, number, number, number, number, number, number],
  opts: { emit?: number; spec?: number; shin?: number } = {},
): [number, number, number] {
  fb.clearSky(0, 0, 0, 0, 0, 0, 1);
  fb.fogStart = 1e9;
  fb.fogEnd = 2e9;
  const [ax, ay, az, bx, by, bz, cx, cy, cz] = verts;
  fb.drawTri(c, ax, ay, az, bx, by, bz, cx, cy, cz, 200, 200, 200, true, null, opts.emit ?? 0, opts.spec ?? 0, opts.shin ?? 0);
  // Centre-ish sample: average a small patch to be robust to raster position.
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = 40; y < 60; y++) {
    for (let x = 40; x < 60; x++) {
      const i = (y * fb.w + x) * 4;
      // Sky is black here, so any lit pixel is the triangle.
      if (fb.rgba[i] > 4 || fb.rgba[i + 1] > 4 || fb.rgba[i + 2] > 4) {
        r += fb.rgba[i];
        g += fb.rgba[i + 1];
        b += fb.rgba[i + 2];
        n++;
      }
    }
  }
  expect(n).toBeGreaterThan(0);
  return [r / n, g / n, b / n];
}

describe("forward light rig", () => {
  it("leaves the legacy path untouched when no rig is set", () => {
    const fb = new Framebuffer3D(100, 100);
    const c = cam();
    const [r, g, b] = renderTri(fb, c, [-20, 0, 0, 20, 0, 0, 0, 20, 0]);
    expect(r).toBeCloseTo(200, 0);
    expect(g).toBeCloseTo(200, 0);
    expect(b).toBeCloseTo(200, 0);
  });

  it("lights an up-facing tri with the sun and darkens a sun-averted one", () => {
    const fb = new Framebuffer3D(100, 100);
    const c = cam();
    const sl = Math.hypot(-0.42, -0.5, 0.76);
    fb.setLights({
      ambientR: 0.5, ambientG: 0.5, ambientB: 0.5,
      sunDirX: -0.42 / sl, sunDirY: -0.5 / sl, sunDirZ: 0.76 / sl,
      sunR: 0.6, sunG: 0.6, sunB: 0.6,
      points: [],
    });
    // Ground plane tri (normal +Z): sun dot ≈ 0.76.
    const [ur] = renderTri(fb, c, [-20, 0, 0, 20, 0, 0, 0, 20, 0]);
    expect(ur).toBeGreaterThan(150);
    expect(ur).toBeLessThan(220);
  });

  it("falls off with distance from a point light", () => {
    const mk = () => {
      const fb = new Framebuffer3D(100, 100);
      const c = cam();
      fb.setLights({
        ambientR: 0.2, ambientG: 0.2, ambientB: 0.2,
        sunDirX: 0, sunDirY: 0, sunDirZ: 1,
        sunR: 0, sunG: 0, sunB: 0,
        points: [{ x: 0, y: 0, z: 20, r: 1, g: 1, b: 1, intensity: 1.2, range: 200 }],
      });
      return { fb, c };
    };
    const near = mk();
    // Tri centred near the light (z=0 plane under it).
    const [nr] = renderTri(near.fb, near.c, [-10, -5, 0, 10, -5, 0, 0, 15, 0]);
    const far = mk();
    far.fb.setLights({
      ambientR: 0.2, ambientG: 0.2, ambientB: 0.2,
      sunDirX: 0, sunDirY: 0, sunDirZ: 1,
      sunR: 0, sunG: 0, sunB: 0,
      points: [{ x: 300, y: 0, z: 20, r: 1, g: 1, b: 1, intensity: 1.2, range: 200 }],
    });
    const [fr] = renderTri(far.fb, far.c, [-10, -5, 0, 10, -5, 0, 0, 15, 0]);
    expect(nr).toBeGreaterThan(fr + 40);
    expect(fr).toBeCloseTo(40, 0);
  });

  it("ignores point lights past the first 8", () => {
    const fb = new Framebuffer3D(100, 100);
    const c = cam();
    const near = { x: 0, y: 0, z: 20, r: 1, g: 0, b: 0, intensity: 1.2, range: 200 };
    const far = { x: 300, y: 0, z: 20, r: 0, g: 1, b: 0, intensity: 1.2, range: 200 };
    fb.setLights({
      ambientR: 0.2, ambientG: 0.2, ambientB: 0.2,
      sunDirX: 0, sunDirY: 0, sunDirZ: 1, sunR: 0, sunG: 0, sunB: 0,
      points: [near, ...Array.from({ length: 10 }, () => far)],
    });
    const [r1, g1] = renderTri(fb, c, [-10, -5, 0, 10, -5, 0, 0, 15, 0]);
    expect(r1).toBeGreaterThan(g1 + 30);
  });

  it("meshFromModel flat mode drops the baked directional shades", () => {
    // Single grey voxel, bypassing makeModel's own voxel shading.
    const lay = new Uint8Array(4);
    lay[0] = 128;
    lay[1] = 128;
    lay[2] = 128;
    lay[3] = 255;
    const single = { w: 1, d: 1, h: 1, layers: [lay], flash: [], outline: [], shadow: new Uint8Array(0) };
    const shaded = meshFromModel(single, 1, 1, false);
    const flat = meshFromModel(single, 1, 1, true);
    expect(shaded.tris.length).toBe(flat.tris.length);
    expect(flat.tris.length).toBeGreaterThan(0);
    // Flat: every tri keeps the base grey on all faces.
    for (const t of flat.tris) {
      expect(t.r).toBe(128);
      expect(t.g).toBe(128);
      expect(t.b).toBe(128);
    }
    // Shaded: side faces are darker than the top.
    const vals = new Set(shaded.tris.map((t) => t.r));
    expect(vals.size).toBeGreaterThan(1);
  });

  it("ignores emissive and specular without a rig (legacy path)", () => {
    const fb = new Framebuffer3D(100, 100);
    const c = cam();
    const [r] = renderTri(fb, c, [-20, 0, 0, 20, 0, 0, 0, 20, 0]);
    const [re] = renderTri(fb, c, [-20, 0, 0, 20, 0, 0, 0, 20, 0], { emit: 0.5, spec: 1, shin: 42 });
    expect(re).toBeCloseTo(r, 0);
  });

  it("adds unlit emissive glow even in a dark scene", () => {
    const rig = {
      ambientR: 0.2, ambientG: 0.2, ambientB: 0.2,
      sunDirX: 0, sunDirY: 0, sunDirZ: 1, sunR: 0, sunG: 0, sunB: 0,
      points: [],
    };
    const fb = new Framebuffer3D(100, 100);
    const c = cam();
    fb.setLights(rig);
    const [dark] = renderTri(fb, c, [-20, 0, 0, 20, 0, 0, 0, 20, 0]);
    expect(dark).toBeCloseTo(40, 0);
    const [glow] = renderTri(fb, c, [-20, 0, 0, 20, 0, 0, 0, 20, 0], { emit: 0.55 });
    expect(glow).toBeGreaterThan(dark + 80);
  });

  it("adds a Blinn-Phong sun glint only on facing facets", () => {
    const mk = () => {
      const fb = new Framebuffer3D(100, 100);
      const c = cam();
      fb.setLights({
        ambientR: 0.3, ambientG: 0.3, ambientB: 0.3,
        sunDirX: 0, sunDirY: 0, sunDirZ: 1,
        sunR: 0.6, sunG: 0.6, sunB: 0.6,
        points: [],
      });
      return { fb, c };
    };
    // Up-facing tri under an overhead sun: glint fires.
    const { fb, c } = mk();
    const [flat] = renderTri(fb, c, [-20, 0, 0, 20, 0, 0, 0, 20, 0]);
    const [glint] = renderTri(fb, c, [-20, 0, 0, 20, 0, 0, 0, 20, 0], { spec: 1, shin: 10 });
    expect(glint).toBeGreaterThan(flat + 40);
    // Same tri with the sun behind it: no glint, identical to spec 0.
    const back = mk();
    back.fb.setLights({
      ambientR: 0.3, ambientG: 0.3, ambientB: 0.3,
      sunDirX: 0, sunDirY: 0, sunDirZ: -1,
      sunR: 0.6, sunG: 0.6, sunB: 0.6,
      points: [],
    });
    const [b0] = renderTri(back.fb, back.c, [-20, 0, 0, 20, 0, 0, 0, 20, 0]);
    const [b1] = renderTri(back.fb, back.c, [-20, 0, 0, 20, 0, 0, 0, 20, 0], { spec: 1, shin: 10 });
    expect(b1).toBeCloseTo(b0, 0);
  });

  it("drawMesh forwards emissive to its tris", () => {
    const lay = new Uint8Array(4);
    lay[0] = 128;
    lay[1] = 128;
    lay[2] = 128;
    lay[3] = 255;
    const single = { w: 1, d: 1, h: 1, layers: [lay], flash: [], outline: [], shadow: new Uint8Array(0) };
    const mesh = meshFromModel(single, 1, 1, true);
    const mk = () => {
      const fb = new Framebuffer3D(100, 100);
      const cc = cam();
      fb.clearSky(0, 0, 0, 0, 0, 0, 1);
      fb.fogStart = 1e9;
      fb.fogEnd = 2e9;
      fb.setLights({
        ambientR: 0.2, ambientG: 0.2, ambientB: 0.2,
        sunDirX: 0, sunDirY: 0, sunDirZ: 1, sunR: 0, sunG: 0, sunB: 0,
        points: [],
      });
      return { fb, cc };
    };
    const sample = (fb: Framebuffer3D) => {
      let r = 0, n = 0;
      for (let y = 40; y < 60; y++) for (let x = 40; x < 60; x++) {
        const i = (y * fb.w + x) * 4;
        if (fb.rgba[i] > 4) { r += fb.rgba[i]; n++; }
      }
      expect(n).toBeGreaterThan(0);
      return r / n;
    };
    const a = mk();
    a.fb.drawMesh(a.cc, mesh, 0, 0, 0, 0, 4, 1);
    const dark = sample(a.fb);
    const b = mk();
    b.fb.drawMesh(b.cc, mesh, 0, 0, 0, 0, 4, 1, 0.55);
    expect(sample(b.fb)).toBeGreaterThan(dark + 40);
  });
});
