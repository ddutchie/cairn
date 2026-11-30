import { describe, expect, it } from "vitest";
import { makeCam3D } from "./raster3d";
import { FollowCamera, projectToScreen, sightHeight, sightlineOccluded } from "./camera3d";

describe("camera3d", () => {
  it("sightHeight and FollowCamera climb/close in when terrain blocks view", () => {
    const wallAt = (x: number, y: number) => (y < 40 && x > -50 && x < 50 ? 60 : 0);
    expect(sightHeight(wallAt, 0, 0, 0, 80, 10)).toBeGreaterThan(100);
    const cam = new FollowCamera(wallAt);
    const open = cam.update(200, 200, 0, Math.PI / 2);
    cam.reset();
    const blocked = cam.update(0, 60, 0, Math.PI / 2);
    expect(blocked.eye.z).toBeGreaterThan(open.eye.z);
  });

  it("projects world points to screen and detects sightline occlusion", () => {
    const cam = makeCam3D({ x: 0, y: -100, z: 40 }, { x: 0, y: 0, z: 10 }, 160, 160, 55, 5, 500);
    const sp = projectToScreen(cam, 160, 160, 320, 320, 0, 0, 10);
    expect(sp).not.toBeNull();
    expect(sp!.x).toBeCloseTo(160, 1);
    expect(sightlineOccluded(cam, 0, 0, 10 - cam.ez, 0, -40, 45, 10)).toBe(true);
    expect(sightlineOccluded(cam, 0, 0, 10 - cam.ez, 60, -40, 45, 10)).toBe(false);
    expect(sightlineOccluded(cam, 0, 0, 10 - cam.ez, 0, 40, 45, 10)).toBe(false);
  });
});
