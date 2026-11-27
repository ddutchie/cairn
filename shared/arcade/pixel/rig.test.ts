import { describe, expect, it } from "vitest";
import { makeModel } from "./models";
import { buildRig, Debris, humanoidPose, partTransforms, type RigKit } from "./rig";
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
