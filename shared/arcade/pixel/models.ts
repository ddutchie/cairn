/**
 * Sprite stacks for the pixel games. Each model is a tiny voxel grid sliced
 * into one RGBA buffer per layer. Pure: platform backends turn these into Skia
 * images or HTML5 canvases.
 */

import { rgb } from "./terrain";

export type VoxelFn = (x: number, y: number, z: number) => string | null | undefined;

export interface Model {
  /** Padded layer width / depth in pixels. */
  w: number;
  d: number;
  /** Layer count. */
  h: number;
  /** Per layer, RGBA `w × d`. */
  layers: Uint8Array[];
  /** Same layers blended 65% toward white, for hit flashes. */
  flash: Uint8Array[];
  /** Per layer, a 1px dark ring around that layer's silhouette. */
  outline: Uint8Array[];
  /** Union silhouette of every layer, for the ground shadow. */
  shadow: Uint8Array;
}

export interface ModelStyle {
  /** "crisp" (default): opaque #0d1426 ring. "soft": tinted, darkened neighbor-derived outline with semi-transparent alpha. "none": no outline. */
  outline?: "crisp" | "soft" | "none";
  /** "flat" (default): classic 3-step shading. "lit": warm top-left sun, cool shadow fill, neighbor AO at creases, subtle vertical height gradient. */
  shading?: "flat" | "lit";
  /** AO strength multiplier when shading === "lit" (default 1). */
  ao?: number;
  /** Hex colours that are self-lit (screens, bulbs, LEDs): skip AO/darkening. */
  emissive?: ReadonlySet<string>;
}

const OUTLINE = rgb("#0d1426");
const SHADOW = rgb("#06122a");

export function put(buf: Uint8Array, i: number, r: number, g: number, b: number): void {
  buf[i] = r < 255 ? r : 255;
  buf[i + 1] = g < 255 ? g : 255;
  buf[i + 2] = b < 255 ? b : 255;
  buf[i + 3] = 255;
}

export function putAlpha(buf: Uint8Array, i: number, r: number, g: number, b: number, a: number): void {
  buf[i] = r < 0 ? 0 : r < 255 ? r : 255;
  buf[i + 1] = g < 0 ? 0 : g < 255 ? g : 255;
  buf[i + 2] = b < 0 ? 0 : b < 255 ? b : 255;
  buf[i + 3] = a < 0 ? 0 : a < 255 ? a : 255;
}

/** How flat shading scales a voxel's colour by what is round it. */
const SHADE = { under: 0.7, front: 1.14, back: 0.86 } as const;

/** Every colour (0xRRGGBB) a flat-shaded voxel of `hex` can end up as, so a rig can still find it. */
export function voxelShades(hex: string): number[] {
  const c = rgb(hex), out = new Uint8Array(4);
  return [1, ...Object.values(SHADE)].map(f => {
    put(out, 0, c[0] * f, c[1] * f, c[2] * f);
    return (out[0] << 16) | (out[1] << 8) | out[2];
  });
}

export function makeModel(w: number, d: number, h: number, fn: VoxelFn, style?: ModelStyle): Model {
  const V: (string | null)[] = new Array(w * d * h);
  for (let z = 0; z < h; z++) for (let y = 0; y < d; y++) for (let x = 0; x < w; x++) V[(z * d + y) * w + x] = fn(x, y, z) || null;
  const at = (x: number, y: number, z: number) =>
    x >= 0 && y >= 0 && z >= 0 && x < w && y < d && z < h ? V[(z * d + y) * w + x] : null;
  const outlineMode = style?.outline ?? "crisp";
  const shadingMode = style?.shading ?? "flat";
  const aoStr = style?.ao ?? 1;
  const emissive = style?.emissive;
  const PW = w + 2, PD = d + 2;
  const layers: Uint8Array[] = [], flash: Uint8Array[] = [], outline: Uint8Array[] = [];
  const shadow = new Uint8Array(PW * PD * 4);
  for (let z = 0; z < h; z++) {
    const lay = new Uint8Array(PW * PD * 4), fl = new Uint8Array(PW * PD * 4), ol = new Uint8Array(PW * PD * 4);
    for (let y = -1; y <= d; y++) for (let x = -1; x <= w; x++) {
      const i = ((y + 1) * PW + x + 1) * 4;
      const v = at(x, y, z);
      if (!v) {
        if (outlineMode === "none") continue;
        const n0 = at(x - 1, y, z), n1 = at(x + 1, y, z), n2 = at(x, y - 1, z), n3 = at(x, y + 1, z);
        if (n0 || n1 || n2 || n3) {
          if (outlineMode === "soft") {
            let sr = 0, sg = 0, sb = 0, cnt = 0;
            for (const nv of [n0, n1, n2, n3]) {
              if (!nv) continue;
              const [nr, ng, nb] = rgb(nv);
              sr += nr;
              sg += ng;
              sb += nb;
              cnt++;
            }
            putAlpha(ol, i, (sr / cnt) * 0.3 + 6, (sg / cnt) * 0.32 + 8, (sb / cnt) * 0.38 + 14, 145);
          } else {
            put(ol, i, ...OUTLINE);
          }
        }
        continue;
      }
      const [r, g, b] = rgb(v);
      let rr: number, gg: number, bb: number;
      if (shadingMode === "lit") {
        if (emissive?.has(v)) {
          rr = r * 1.04;
          gg = g * 1.04;
          bb = b * 1.04;
        } else {
          const topOpen = !at(x, y, z + 1);
          const leftOpen = !at(x - 1, y, z);
          const backOpen = !at(x, y - 1, z);
          const rightOpen = !at(x + 1, y, z);
          const frontOpen = !at(x, y + 1, z);
          let lr: number, lg: number, lb: number;
          if (topOpen) {
            lr = 1.06;
            lg = 1.04;
            lb = 1.0;
            if (leftOpen || backOpen) {
              lr += 0.07;
              lg += 0.05;
              lb += 0.01;
            }
            if ((rightOpen || frontOpen) && !(leftOpen && backOpen)) {
              lr -= 0.04;
              lg -= 0.04;
              lb -= 0.02;
            }
          } else {
            lr = 0.76;
            lg = 0.78;
            lb = 0.85;
            if (leftOpen) {
              lr += 0.13;
              lg += 0.11;
              lb += 0.04;
            }
            if (frontOpen) {
              lr += 0.05;
              lg += 0.05;
              lb += 0.06;
            }
            if (rightOpen && !leftOpen) {
              lr -= 0.08;
              lg -= 0.07;
              lb -= 0.04;
            }
          }
          const occ =
            (at(x - 1, y, z + 1) ? 1 : 0) +
            (at(x, y - 1, z + 1) ? 1 : 0) +
            (at(x + 1, y, z + 1) ? 0.5 : 0) +
            (at(x, y + 1, z + 1) ? 0.5 : 0) +
            (at(x - 1, y - 1, z + 1) ? 0.5 : 0);
          const aoF = 1 - Math.min(0.32, occ * 0.085 * aoStr);
          lr *= aoF;
          lg *= aoF * 0.99 + 0.01;
          lb *= aoF * 0.95 + 0.05;
          const hz = h > 1 ? z / (h - 1) : 1;
          const hs = 0.89 + 0.14 * hz;
          rr = r * lr * hs;
          gg = g * lg * hs;
          bb = b * lb * hs;
        }
      } else {
        let f = 1;
        // Emissive voxels keep their exact colour (rigs find them by it).
        if (emissive?.has(v)) f = 1;
        else if (at(x, y, z + 1)) f = SHADE.under;
        else if (!at(x, y - 1, z)) f = SHADE.front;
        else if (!at(x, y + 1, z)) f = SHADE.back;
        rr = r * f;
        gg = g * f;
        bb = b * f;
      }
      put(lay, i, rr, gg, bb);
      put(fl, i, rr * 0.35 + 166, gg * 0.35 + 166, bb * 0.35 + 166);
      put(shadow, i, ...SHADOW);
    }
    layers.push(lay);
    flash.push(fl);
    outline.push(ol);
  }
  return { w: PW, d: PD, h, layers, flash, outline, shadow };
}

export interface CloudSprite {
  w: number;
  h: number;
  pixels: Uint8Array;
  shadow: Uint8Array;
}

/** A chunky blob of overlapping circles, lit from the top-left. */
export function makeCloud(rand: () => number): CloudSprite {
  const h = (10 + rand() * 10) | 0, w = (h * (2 + rand() * 1.6)) | 0;
  const circles: [number, number, number][] = [];
  const n = (4 + rand() * 5) | 0;
  for (let i = 0; i < n; i++) {
    const r = h * (0.22 + rand() * 0.24);
    circles.push([r + rand() * (w - 2 * r), r + rand() * (h - 2 * r), r]);
  }
  const inside = (x: number, y: number) => circles.some(([cx, cy, r]) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r);
  const pixels = new Uint8Array(w * h * 4), shadow = new Uint8Array(w * h * 4);
  const lit = rgb("#ffffff"), shade = rgb("#a9bcd9"), body = rgb("#e3ecf8");
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!inside(x + 0.5, y + 0.5)) continue;
    const i = (y * w + x) * 4;
    put(pixels, i, ...(!inside(x - 1, y - 2) ? lit : !inside(x + 1.5, y + 2.5) ? shade : body));
    put(shadow, i, ...SHADOW);
  }
  return { w, h, pixels, shadow };
}
