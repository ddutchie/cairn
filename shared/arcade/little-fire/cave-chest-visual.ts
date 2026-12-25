import { type FaceStyle, LowPoly } from "../pixel/lowpoly";
import { mulberry32 } from "../pixel/terrain";
import type { Cam3D, Framebuffer3D } from "../pixel/raster3d";

const BRASS: FaceStyle = { c: "#bd8239", vary: 0, finish: "metal" };
const bands = new LowPoly(mulberry32(84), true);
for (const x of [-8, 8]) bands.box(x, 0, 3, 2, 12, 6, BRASS);
const bandsMesh = bands.build();

const lid = new LowPoly(mulberry32(83), true);
lid.box(0, -6, 0, 20, 13, 3, { c: "#a96836" });
for (const x of [-7, 7]) {
  lid.box(x, -6, 0, 2, 13, 3.5, { c: "#e6b14e", finish: "metal" });
}
lid.box(0, -12.5, -1, 4, 1, 4, { c: "#ffd57e", finish: "metal" });
const lidMesh = lid.build();

export function drawCaveChest(fb: Framebuffer3D, cam: Cam3D, centerX: number, y: number, opening: number, base = 0): void {
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number,
    r: number, g: number, b: number, flat = false, emit = 0) =>
    fb.drawBox(cam, x0 + centerX, y0, z0 + base, x1 + centerX, y1, z1 + base, r, g, b, flat, emit);
  box(-9, y - 6, 0, 9, y + 6, 3, 113, 65, 34);
  box(-9, y - 6, 3, 9, y - 4, 9, 173, 108, 55);
  box(-9, y + 4, 3, 9, y + 6, 9, 139, 80, 43);
  fb.drawMesh(cam, bandsMesh, centerX, y, base, 0, 1);
  if (opening > 0) {
    box(-6, y - 3, 3, 6, y + 3, 4, 238, 164, 48, true, opening * 0.8);
    for (const x of [-4, 1, 4]) {
      box(x - 1, y - 2, 4, x + 1, y + 2, 4 + 3 * opening, 255, 206, 92, true, opening);
    }
  }
  fb.drawMeshPose(cam, lidMesh, centerX, y + 6, base + 9, 0, -opening * 1.95, 0);
}
