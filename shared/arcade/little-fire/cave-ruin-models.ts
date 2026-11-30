import { LowPoly, type FaceStyle } from "../pixel/lowpoly";
import { mulberry32 } from "../pixel/terrain";
import type { Cam3D, Framebuffer3D } from "../pixel/raster3d";
import type { RuinTile } from "./cave-ruins";

const stone: FaceStyle = { c: "#6b7068", top: "#4d6845", topAt: 0.68, vary: 0.1 };
const stoneDark: FaceStyle = { c: "#4f554f", top: "#41593c", topAt: 0.7, vary: 0.09 };
const trim: FaceStyle = { c: "#8c8776", top: "#5c7351", topAt: 0.72, vary: 0.09 };

// Weathered mossy stone courtyard fountain: stepped basin, clean 8-sided coping curb & carved central spout spire
const fountain = new LowPoly(mulberry32(8), true);
fountain.column(0, 0, -2.5, 10.6, 10.2, 3.2, 8, stoneDark, { spin: Math.PI / 8 });
// 8 mitered stone coping blocks with slight height variation (no overlapping corner spikes)
for (let i = 0; i < 8; i++) {
  const a = (i / 8) * Math.PI * 2;
  const cx = Math.cos(a) * 8.3, cy = Math.sin(a) * 8.3;
  fountain.box(cx, cy, 0.2, 2.1, 6.6, 4.1 + (i % 2) * 0.25, i % 2 ? trim : stone, a);
}
// Central carved spout spire & flared basin cap
fountain.column(0, 0, 0.5, 3.1, 2.2, 9.2, 6, stone, { jitter: 0.07 });
fountain.column(0, 0, 9.4, 2.7, 4.2, 2.1, 6, trim, { jitter: 0.05 });
fountain.column(0, 0, 11.4, 1.9, 0.8, 2.3, 6, stoneDark);

// Fluted mossy ruin column with stepped plinth, weathered drums and cracked capital
const column = new LowPoly(mulberry32(25), true);
column.column(0, 0, -0.5, 4.6, 4.2, 2.6, 6, stoneDark, { jitter: 0.06 });
column.column(0, 0, 2.1, 3.7, 3.4, 1.4, 6, trim);
column.column(0, 0, 3.5, 2.9, 2.7, 6.2, 6, stone, { jitter: 0.08 });
column.column(0.25, -0.1, 9.5, 2.75, 2.5, 5.8, 6, stone, { lean: [0.35, -0.2], jitter: 0.1 });
column.column(0.55, -0.25, 15.1, 3.4, 4.1, 2.1, 6, trim, { jitter: 0.07 });
column.blob(-0.4, 0.2, 17.4, 2.4, 2.0, 1.2, stone, 0, 0.22);

// Weathered ancient stone arch with faceted piers, curved voussoirs, keystone & mossy crown
const arch = new LowPoly(mulberry32(17), true);
for (const side of [-1, 1]) {
  // Stepped pier plinth & faceted shaft (legs stay at x = ±8 for collision parity)
  arch.column(side * 8, 0, -0.5, 3.6, 3.3, 2.6, 6, stoneDark, { jitter: 0.06 });
  arch.column(side * 8, 0, 2.1, 2.9, 2.7, 12.2, 6, stone, { jitter: 0.07 });
  arch.box(side * 8, 0, 14.1, 5.4, 6.2, 1.7, trim);
  // Angled voussoir arch blocks curving inward in the X-Z plane
  arch.box(side * 7.5, 0, 15.5, 5.6, 4.3, 4.5, stone, Math.PI / 2, -side * 0.34);
  arch.box(side * 5.5, 0, 18.5, 5.4, 4.1, 4.4, trim, Math.PI / 2, -side * 0.82);
}
// Proud carved keystone & weathered mossy crown stones
arch.box(0, 0, 19.6, 4.8, 6.2, 4.8, trim);
arch.blob(-1.6, 0.2, 24.3, 3.4, 2.4, 1.4, stone, 0, 0.22);
arch.blob(2.0, -0.2, 23.9, 2.8, 2.2, 1.3, stoneDark, 0, 0.22);

// Scattered masonry rubble & toppled column drum
const rubble = new LowPoly(mulberry32(63), true);
rubble.blob(-4.2, -1.4, 1.2, 4.4, 3.2, 2.4, stone, 0, 0.26);
rubble.column(3.2, 2.4, 0.2, 2.4, 2.2, 3.8, 6, trim, { lean: [1.8, -0.9], jitter: 0.14 });
rubble.blob(-0.5, 3.6, 0.9, 2.6, 2.2, 1.6, stoneDark, 0, 0.24);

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
