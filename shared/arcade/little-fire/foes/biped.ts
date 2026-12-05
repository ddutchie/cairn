/** The upright rig most foes share: body, two legs, head and two arms. */
import { HUMANOID_PARTS, type PartSpec } from "../../pixel/rig";
import type { FoeRigSpec } from "./types";

export const BIPED_PARTS: PartSpec[] = [
  ...HUMANOID_PARTS.slice(0, 5),
  { name: "armR", parent: 0, pivot: { top: 13 } },
];

/**
 * Split an upright voxel model: `c` is its centre column, `legZ` the leg height,
 * `headZ` where the head starts, and `armDx` how far from the centre the arms
 * sit (0 for none), optionally only between the heights in `armZ`.
 */
export function bipedRig(c: number, legZ: number, headZ: number, armDx: number, armZ?: readonly [number, number]): FoeRigSpec {
  return {
    // No arm offset means an armless body: its arm joints stay, empty.
    parts: armDx ? BIPED_PARTS : BIPED_PARTS.map(p => (p.name === "armL" || p.name === "armR" ? { ...p, optional: true } : p)),
    classify: (x, _y, z) => {
      if (armDx && Math.abs(x - c) >= armDx && (!armZ || (z >= armZ[0] && z <= armZ[1]))) return x < c ? 4 : 5;
      if (z < legZ) return x < c ? 1 : 2;
      if (z >= headZ) return 3;
      return 0;
    },
    gait: "humanoid",
  };
}
