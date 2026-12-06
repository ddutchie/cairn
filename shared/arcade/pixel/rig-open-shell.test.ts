import { describe, expect, it } from "vitest";
import { voxelCube } from "./raster3d";
import { meshShellIssues, type RigKit } from "./rig";

const kitOf = (tris: ReturnType<typeof voxelCube>): RigKit =>
  ({ parts: [{ name: "torso", mesh: { tris, cz: 0, rad: 1 }, pivot: [0, 0, 0], parent: -1 }], slot: {}, cz: 0, rad: 1, issues: [] }) as unknown as RigKit;

describe("meshShellIssues", () => {
  it("passes a whole cube", () => {
    expect(meshShellIssues("cube", kitOf(voxelCube(0x808080, 2)))).toEqual([]);
  });

  it("finds a cube open at both ends, whose normals cancel", () => {
    const tube = voxelCube(0x808080, 2).filter((t) => {
      const ux = t.bx - t.ax, uy = t.by - t.ay, vx = t.cx - t.ax, vy = t.cy - t.ay;
      return Math.abs(ux * vy - uy * vx) < 1e-9; // drop the faces that face up or down
    });
    expect(meshShellIssues("tube", kitOf(tube)).join()).toContain("open");
  });
});
