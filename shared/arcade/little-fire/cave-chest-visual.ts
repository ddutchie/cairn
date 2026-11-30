import { LowPoly } from "../pixel/lowpoly";
import { mulberry32 } from "../pixel/terrain";
import type { Cam3D, Framebuffer3D } from "../pixel/raster3d";

const lid = new LowPoly(mulberry32(83), true);
lid.box(0, -6, 0, 20, 13, 3, { c: "#a96836" });
for (const x of [-7, 7]) {
  lid.box(x, -6, 0, 2, 13, 3.5, { c: "#e6b14e" });
}
lid.box(0, -12.5, -1, 4, 1, 4, { c: "#ffd57e" });
const lidMesh = lid.build();

export function drawCaveChest(fb: Framebuffer3D, cam: Cam3D, y: number, opening: number): void {
  fb.drawBox(cam, -9, y - 6, 0, 9, y + 6, 3, 113, 65, 34);
  fb.drawBox(cam, -9, y - 6, 3, 9, y - 4, 9, 173, 108, 55);
  fb.drawBox(cam, -9, y + 4, 3, 9, y + 6, 9, 139, 80, 43);
  for (const x of [-9, 7]) {
    fb.drawBox(cam, x, y - 6, 3, x + 2, y + 6, 9, 189, 130, 57);
  }
  if (opening > 0) {
    fb.drawBox(cam, -6, y - 3, 3, 6, y + 3, 4, 238, 164, 48, true, opening * 0.8);
    for (const x of [-4, 1, 4]) {
      fb.drawBox(cam, x - 1, y - 2, 4, x + 1, y + 2, 4 + 3 * opening, 255, 206, 92, true, opening);
    }
  }
  fb.drawMeshPose(cam, lidMesh, 0, y + 6, 9, 0, -opening * 1.95, 0);
}
