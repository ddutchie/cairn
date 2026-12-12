import { describe, expect, it } from "vitest";
import { makeModel } from "./models";
import { buildRig, boarderPose, creaturePose, Debris, drawRig, hoverPose, humanoidPose, partTransforms, quadrupedPose, type RigKit } from "./rig";
import { Framebuffer3D, makeCam3D } from "./raster3d";
import { mulberry32 } from "./terrain";

const SLOTS = { torso: 0, legL: 1, legR: 2, head: 3, armL: 4, armR: 5 };

function columnKit(): RigKit {
  // 2-wide column: z 0..1 legs, 2..3 torso, 4 head.
  const m = makeModel(2, 1, 5, () => "#a87a4c");
  return buildRig(
    m,
    [
      { name: "torso", parent: -1, pivot: "bottom" },
      { name: "legs", parent: 0, pivot: "top" },
      { name: "head", parent: 0, pivot: "bottom" },
    ],
    (_x, _y, z) => (z < 2 ? 1 : z >= 4 ? 2 : 0),
    1,
  );
}

describe("humanoidPose", () => {
  it("swings the legs opposite each other and is still at rest", () => {
    const walk = humanoidPose(6, SLOTS, Math.PI / 2, 1, -1, 0);
    expect(walk.parts[1].pitch).toBeCloseTo(-walk.parts[2].pitch);
    expect(Math.abs(walk.parts[1].pitch)).toBeGreaterThan(0.5);
    const rest = humanoidPose(6, SLOTS, 1.3, 0, -1, 0);
    for (const p of rest.parts) expect(Math.abs(p.pitch) + Math.abs(p.yaw)).toBeLessThan(0.1);
    expect(rest.lift).toBe(0);
  });

  it("winds the arm back, strikes forward, then recovers to rest", () => {
    const at = (a: number) => humanoidPose(6, SLOTS, 0, 0, a, 0).parts[5].pitch;
    expect(at(0.38)).toBeCloseTo(2.4);
    expect(at(0.52)).toBeCloseTo(-1.2);
    expect(Math.abs(at(1))).toBeLessThan(1e-9);
  });

  it("skips slots the rig lacks", () => {
    const p = humanoidPose(2, { torso: 0, head: 1 }, 1, 1, 0.4, 0.5);
    expect(p.parts).toHaveLength(2);
  });
});

describe("buildRig / partTransforms", () => {
  it("splits the model into parts with pivots at the joints", () => {
    const kit = columnKit();
    expect(kit.parts.map((p) => p.name)).toEqual(["torso", "legs", "head"]);
    for (const p of kit.parts) expect(p.mesh.tris.length).toBeGreaterThan(0);
    expect(kit.parts[2].pivot[2]).toBeGreaterThan(kit.parts[0].pivot[2]);
  });

  it("carries children with the parent's rotation", () => {
    const kit = columnKit();
    const n = kit.parts.length;
    const still = partTransforms(kit, { parts: Array.from({ length: n }, () => ({ pitch: 0, roll: 0, yaw: 0 })), lift: 0 });
    const bent = partTransforms(kit, {
      parts: [{ pitch: Math.PI / 2, roll: 0, yaw: 0 }, { pitch: 0, roll: 0, yaw: 0 }, { pitch: 0, roll: 0, yaw: 0 }],
      lift: 2,
    });
    // Root moves only by the lift.
    expect(bent[0].t[2]).toBeCloseTo(still[0].t[2] + 2);
    // Head pivot above the torso pivot swings off vertical with the torso.
    const dz = still[2].t[2] - still[0].t[2];
    expect(Math.hypot(bent[2].t[0] - bent[0].t[0], bent[2].t[1] - bent[0].t[1])).toBeCloseTo(dz);
    expect(bent[2].t[2]).toBeCloseTo(bent[0].t[2]);
    // And inherits the rotation.
    bent[2].r.forEach((v, i) => expect(v).toBeCloseTo(bent[0].r[i]));
  });
});

describe("Debris", () => {
  it("scales tumble and rebound independently and keeps the original defaults", () => {
    const kit = columnKit();
    const xf = partTransforms(kit, { parts: kit.parts.map(() => ({ pitch: 0, roll: 0, yaw: 0 })), lift: 0 });
    function sample(spin?: number, bounce?: number) {
      const debris = new Debris(5, () => 0.75);
      debris.shatter(kit, xf, 0, 0, 0, 0, 0, 0, 1, { spin, bounce });
      const poses: number[][] = [];
      const fb = { drawMeshPose: (_cam: unknown, _mesh: unknown, ...pose: number[]) => poses.push(pose) };
      for (let i = 0; i < 32; i++) debris.step(() => 0);
      debris.draw(fb as unknown as Framebuffer3D, {} as ReturnType<typeof makeCam3D>);
      return poses[0];
    }
    const normal = sample();
    expect(normal).toEqual(sample(1, 0.35));
    expect(sample(0, 0).slice(2, 6)).toEqual([0, 0, 0, 0]);
    expect(sample(2, 0.35)[3]).toBeCloseTo(normal[3] * 2);
    expect(sample(1, 0.6)[2]).toBeGreaterThan(normal[2]);
  });

  it("caps the pool, lands on the ground and expires", () => {
    const kit = columnKit();
    const xf = partTransforms(kit, { parts: kit.parts.map(() => ({ pitch: 0, roll: 0, yaw: 0 })), lift: 0 });
    const d = new Debris(5, mulberry32(3));
    d.shatter(kit, xf, 0, 0, 0, 0, 1, 0);
    d.shatter(kit, xf, 0, 0, 0, 0, 1, 0);
    expect(d.count).toBe(5);
    for (let i = 0; i < 69; i++) d.step(() => 0);
    expect(d.count).toBe(5);
    for (let i = 0; i < 31; i++) d.step(() => 0);
    expect(d.count).toBe(0);
  });
});

describe("quadrupedPose / hoverPose", () => {
  const Q = { body: 0, legFL: 1, legFR: 2, legBL: 3, legBR: 4, head: 5, tail: 6 };
  it("trots on diagonal pairs", () => {
    const p = quadrupedPose(7, Q, 1.1, 1, 0).parts;
    expect(p[1].pitch).toBeCloseTo(p[4].pitch);
    expect(p[2].pitch).toBeCloseTo(p[3].pitch);
    expect(p[1].pitch).toBeCloseTo(-p[2].pitch);
    expect(Math.abs(p[1].pitch)).toBeGreaterThan(0.5);
    const rest = quadrupedPose(7, Q, 1.1, 0, 0);
    expect(rest.lift).toBe(0);
    expect(rest.parts[1].pitch).toBe(0);
  });

  it("hovers above the ground and bobs, legs trailing", () => {
    const lifts = [0, 0.5, 1, 1.5, 2].map((t) => hoverPose(6, SLOTS, t, 1, 0, 3).lift);
    for (const l of lifts) expect(l).toBeGreaterThan(1.5);
    expect(Math.max(...lifts) - Math.min(...lifts)).toBeGreaterThan(0.5);
    expect(hoverPose(6, SLOTS, 0, 1, 0).parts[1].pitch).toBeGreaterThan(0.3);
  });
});

describe("baked buildRig, drawRig world tilt, boarderPose and creaturePose", () => {
  it("keeps baked face shades when flat = false and honours drawRig pitch/roll", () => {
    const m = makeModel(2, 2, 3, () => "#a0b0c0");
    const flatKit = buildRig(m, [{ name: "root", parent: -1, pivot: "bottom" }], () => 0, 1);
    const bakedKit = buildRig(m, [{ name: "root", parent: -1, pivot: "bottom" }], () => 0, 1, false);
    const distinctG = (k: RigKit) => new Set(k.parts[0].mesh.tris.map((t) => t.g)).size;
    expect(distinctG(bakedKit)).toBeGreaterThan(distinctG(flatKit));

    const fb = new Framebuffer3D(48, 48);
    const cam = makeCam3D({ x: 0, y: -14, z: 4 }, { x: 0, y: 0, z: 1.5 }, 48, 48, 40);
    const xf = drawRig(fb, cam, bakedKit, { parts: [{ pitch: 0, roll: 0, yaw: 0 }], lift: 0 }, 0, 0, 0, 0, 1, 1, 0.35, -0.2);
    expect(xf).not.toBeNull();
    expect(fb.buf32.some((v) => (v & 0x00ffffff) !== 0)).toBe(true);
  });

  it("poses boarder carve/tuck/grab and creature scuttle/attack", () => {
    const B = { board: 0, legs: 1, torso: 2, head: 3, armL: 4, armR: 5 };
    const carve = boarderPose(6, B, 0.5, 0.8, 0.2, 0);
    expect(carve.parts[2].roll).toBeGreaterThan(0.2);
    expect(carve.parts[3].yaw).toBeGreaterThan(0.2);
    const grab = boarderPose(6, B, 0.5, 0, 0, 1);
    expect(grab.lift).toBeGreaterThan(0.5);
    expect(grab.parts[2].pitch).toBeLessThan(-0.5);
    expect(grab.parts[5].pitch).toBeGreaterThan(0.8);

    const C = { body: 0, legsL: 1, legsR: 2, head: 3, tail: 4, clawL: 5, clawR: 6 };
    const crawl = creaturePose(7, C, Math.PI / 2, 1, -1, 0);
    expect(crawl.parts[1].pitch).toBeCloseTo(-crawl.parts[2].pitch);
    const strike = creaturePose(7, C, 0, 0, 0.55, 0);
    expect(strike.parts[4].pitch).toBeLessThan(-0.4);
    expect(strike.parts[5].pitch).toBeGreaterThan(0.3);
  });
});
