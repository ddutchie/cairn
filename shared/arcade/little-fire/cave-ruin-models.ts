import { LowPoly } from "../pixel/lowpoly";
import { mulberry32 } from "../pixel/terrain";
import type { Cam3D, Framebuffer3D } from "../pixel/raster3d";
import type { RuinTile } from "./cave-ruins";

const stone = { c: "#8d9286", vary: 0.16 };
const trim = { c: "#b1a58d", vary: 0.12 };

const fountain = new LowPoly(mulberry32(8), true);
fountain.box(0, 0, -3, 18, 18, 3.5, stone);
for (const side of [-1, 1]) {
  fountain.box(side * 8, 0, 0, 2, 18, 5, trim);
  fountain.box(0, side * 8, 0, 14, 2, 5, trim);
}
fountain.box(0, 0, 2, 4, 4, 9, stone);
fountain.box(0, 0, 10, 6, 6, 2, trim);

const column = new LowPoly(mulberry32(25), true);
column.box(0, 0, 0, 8, 8, 3, trim);
column.column(0, 0, 3, 3, 3, 13, 6, stone);
column.box(0.6, 0, 15, 6, 6, 2, trim);

const arch = new LowPoly(mulberry32(17), true);
for (const side of [-1, 1]) {
  arch.box(side * 8, 0, 0, 5, 6, 16, stone);
  arch.box(side * 6, 0, 15, 4, 6, 4, trim);
  arch.box(side * 4, 0, 18, 4, 6, 4, stone);
}
arch.box(0, 0, 20, 5, 6, 4, trim);

const rubble = new LowPoly(mulberry32(63), true);
rubble.blob(-4, -1, 0, 5, 3, 2.5, stone);
rubble.blob(4, 3, 0, 3, 3, 1.5, trim);

export const ruinMeshes = { fountain: fountain.build(), column: column.build(), arch: arch.build(), rubble: rubble.build() };

export function drawCaveRuin(fb: Framebuffer3D, cam: Cam3D, tile: RuinTile, z: number, tick: number, paved = true): void {
  const { x, y, kind } = tile;
  if (paved) {
    const shade = (Math.abs(x + 7 * y) % 17) - 8;
    const inset = tile.edge && kind === "rubble" ? 2 : 0;
    fb.drawBox(cam, x - 12 + inset, y - 12 + inset, z - 0.2,
      x + 12 - inset, y + 12 - inset, z + 0.45, 69 + shade, 74 + shade, 71 + shade);
  }
  if (kind === "flagstone") return;
  fb.drawMesh(cam, ruinMeshes[kind], x, y, z + (paved ? 0.45 : 0));
  if (kind !== "fountain") return;
  const surface = z + 1.1;
  fb.drawTri(cam, x - 7, y - 7, surface, x + 7, y - 7, surface, x + 7, y + 7, surface, 44, 124, 137, false, null, 0, 1.15, 14);
  fb.drawTri(cam, x - 7, y - 7, surface, x + 7, y + 7, surface, x - 7, y + 7, surface, 44, 124, 137, false, null, 0, 1.15, 14);
  for (const side of [-1, 1]) {
    const fall = (tick * 0.2 + (side + 1) * 1.4) % 5;
    fb.drawBox(cam, x + side * 3 - 0.5, y - 0.5, z + 6 - fall,
      x + side * 3 + 0.5, y + 0.5, z + 11 - fall, 104, 191, 179, false, 0.3);
  }
}
