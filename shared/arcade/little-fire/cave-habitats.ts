import { LowPoly } from "../pixel/lowpoly";
import { mulberry32 } from "../pixel/terrain";
import type { Cam3D, Framebuffer3D, Mesh3D } from "../pixel/raster3d";

export type CaveGrowth = "fungi" | "reeds" | "roots" | "dripstone";

const rock = { c: "#4e6260", vary: 0.21 };
const moss = { c: "#467454", vary: 0.22 };
const stem = { c: "#426b5f", vary: 0.18 };
const cap = { c: "#70d7c7", vary: 0.12 };
const root = { c: "#53604a", vary: 0.19 };

const variants = [11, 37, 89].map(seed => {
  const fungi = new LowPoly(mulberry32(seed), true);
  fungi.blob(0, 0, 0.1, 4, 3, 1.4, moss, 0);
  for (const [x, y, h] of [[-2, 0, 5], [1, 1, 8], [3, -2, 3]]) {
    fungi.seg([x, y, 0], [x + 0.5, y, h], 0.65, 0.4, 4, stem);
    fungi.blob(x + 0.5, y, h, h * 0.29, h * 0.28, h * 0.19, cap, 0);
  }

  const reeds = new LowPoly(mulberry32(seed), true);
  reeds.blob(0, 0, 0.1, 4, 3, 1.1, moss, 0);
  for (const [x, y, h] of [[-2, 1, 6], [0, -1, 8], [2, 1, 5], [1, -2, 4]]) {
    reeds.seg([x, y, 0], [x * 1.5, y - 1, h], 0.6, 0.1, 3, moss);
    reeds.box(x * 1.5, y - 1, h - 2, 0.8, 0.8, 1.7, stem);
  }

  const roots = new LowPoly(mulberry32(seed), true);
  roots.blob(0, 1, 1, 5, 3, 2.2, rock, 0);
  for (const [x, length] of [[-3, 12], [-0.8, 19], [1.7, 15], [3.2, 9]]) {
    roots.seg([x, 0, 0.8], [x + 1, -2, -length * 0.55], 0.8, 0.55, 4, root);
    roots.seg([x + 1, -2, -length * 0.55], [x - 0.6, -3, -length], 0.56, 0.12, 4, moss);
    for (const z of [-3, -6, -9]) {
      if (-z < length) roots.blob(x + 0.4, -2.4, z, 1.7, 0.7, 0.6, moss, 0);
    }
  }

  const dripstone = new LowPoly(mulberry32(seed), true);
  dripstone.blob(0, 1, 0, 5, 3.5, 2.2, rock, 0);
  for (const [x, h] of [[-2.5, 10], [0.5, 17], [3, 8]]) {
    dripstone.seg([x, 0, 0], [x - 0.7, -0.8, -h], 1.7, 0, 5, rock);
  }
  return { fungi: fungi.build(), reeds: reeds.build(), roots: roots.build(), dripstone: dripstone.build() };
});

export function caveGrowthMesh(kind: CaveGrowth, variant: number): Mesh3D {
  return variants[variant][kind];
}

export function drawCaveGrowth(fb: Framebuffer3D, cam: Cam3D, kind: CaveGrowth,
  x: number, y: number, z: number, variant: number, scale: number, yaw = 0): void {
  fb.drawMesh(cam, variants[variant][kind], x, y, z, yaw, scale, 1, kind === "fungi" ? 0.45 : 0);
}

const cascade = new LowPoly(mulberry32(812), true);
cascade.blob(-6, 5, 8, 7, 6, 12, rock, 1);
cascade.blob(6, 5, 13, 7, 5, 19, rock, 1);
cascade.blob(0, 7, 21, 9, 5, 23, rock, 1);
cascade.blob(-4, 3, 24, 6, 5, 12, moss, 0);
cascade.blob(4, 3, 5, 9, 6, 4, rock, 0);
const cascadeRock = cascade.build();

export function drawCaveCascade(fb: Framebuffer3D, cam: Cam3D, x: number, y: number,
  groundZ: number, width: number, tick: number): void {
  fb.drawMesh(cam, cascadeRock, x, y, groundZ, 0, width, 1);
  const z = groundZ, reach = width * 4;
  fb.drawBox(cam, x - reach, y, z, x + reach, y + 1.4, z + 32 * width, 46, 117, 134, true, 0.35);
  const phase = (tick * 0.6) % 12;
  for (let h = 29 * width - phase; h > 2; h -= 12) {
    fb.drawBox(cam, x - reach * 0.55, y - 0.7, z + h - 2, x + reach * 0.38, y, z + h, 109, 197, 184, true, 0.55);
  }
  fb.drawBox(cam, x - reach * 1.32, y - 3, z + 0.4, x + reach * 1.32, y - 1.8, z + 0.9, 126, 198, 180, true, 0.25);
}

/** A foe burrow: a heaped mound of broken rock around a dark mouth with ember-lit edges. */
const burrow = (() => {
  const lp = new LowPoly(mulberry32(433), true);
  const heap = { c: "#5b4a42", vary: 0.2 };
  const mouth = { c: "#120c0b", vary: 0.05 };
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    lp.blob(Math.cos(a) * 7, Math.sin(a) * 6, 1.5, 4.2, 3.6, 3.4 + (i % 3), heap, 0);
  }
  lp.blob(0, 0, 0.4, 5.2, 4.4, 1.2, mouth, 0);
  lp.blob(-2, 8, 2, 3, 2.4, 2.6, { c: "#7a5c4c", vary: 0.18 }, 0);
  return lp.build();
})();
const ember = (() => {
  const lp = new LowPoly(mulberry32(91), true);
  for (const [x, y] of [[-3, -2], [2.5, -3], [3.5, 2], [-2.5, 3]]) lp.box(x, y, 1.4, 1.2, 1.2, 0.8, { c: "#ff8a3c", vary: 0.1 });
  return lp.build();
})();

/** `pulse` 0..1 brightens the embers when the burrow is about to send a foe. */
export function drawCaveBurrow(fb: Framebuffer3D, cam: Cam3D, x: number, y: number, z: number, pulse: number, flash: number): void {
  fb.drawMesh(cam, burrow, x, y, z, 0, 1, flash ? 1.6 : 1);
  fb.drawMesh(cam, ember, x, y, z, 0, 1, 1, 0.5 + pulse * 0.5);
}
