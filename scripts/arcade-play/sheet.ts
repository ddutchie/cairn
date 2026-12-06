/**
 * Headless contact sheet for the model catalogue: drives the exact same
 * ViewerSim + ViewerRenderer as ?g=models through an in-memory PixelBackend,
 * so captures can never drift from what the viewer shows.
 *
 *   npm run arcade:sheet -- /tmp/sheet.png [GROUP]
 *   SHEET_T=75 npm run arcade:sheet -- /tmp/walk.png FOE   (animated previews 75 ticks in)
 *
 * GROUP optionally filters to one catalogue group (HERO, FOE, TREE, ...).
 * Columns per model: face-on front, weapon-side profile, back, front 3/4.
 */
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { ADVANCE, GLYPH_H, GLYPH_W } from "@cairn/shared/arcade/pixel/font";
import type { AtlasHandle, PixelBackend, PixelSurface } from "@cairn/shared/arcade/pixel/painter";
import type { Model } from "@cairn/shared/arcade/pixel/models";
import { buildCatalogue, ViewerRenderer, ViewerSim } from "./viewer-scene";

interface MemImage {
  w: number;
  h: number;
  data: Uint8Array;
}

function parseColor(c: string): [number, number, number] {
  let h = c.startsWith("#") ? c.slice(1) : c;
  if (h.length === 3) h = h.split("").map((ch) => ch + ch).join("");
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

class MemSurface implements PixelSurface<MemImage, null> {
  W: number;
  H: number;
  buf: Uint8Array;
  private clip: { x: number; y: number; w: number; h: number } | null = null;

  constructor(w: number, h: number) {
    this.W = w;
    this.H = h;
    this.buf = new Uint8Array(w * h * 4);
  }

  resize(w: number, h: number): void {
    if (w !== this.W || h !== this.H) {
      this.W = w;
      this.H = h;
      this.buf = new Uint8Array(w * h * 4);
    }
  }

  clear(color: string): void {
    const [r, g, b] = parseColor(color);
    for (let i = 0; i < this.buf.length; i += 4) {
      this.buf[i] = r;
      this.buf[i + 1] = g;
      this.buf[i + 2] = b;
      this.buf[i + 3] = 255;
    }
  }

  snapshot(): null {
    return null;
  }

  toImage(): MemImage {
    return { w: this.W, h: this.H, data: this.buf.slice() };
  }

  private dot(x: number, y: number, r: number, g: number, b: number, a: number): void {
    const ix = Math.round(x), iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= this.W || iy >= this.H) return;
    if (this.clip && (ix < this.clip.x || iy < this.clip.y || ix >= this.clip.x + this.clip.w || iy >= this.clip.y + this.clip.h)) return;
    const o = (iy * this.W + ix) * 4;
    if (a >= 1) {
      this.buf[o] = r;
      this.buf[o + 1] = g;
      this.buf[o + 2] = b;
      this.buf[o + 3] = 255;
      return;
    }
    if (a <= 0) return;
    this.buf[o] = Math.round(r * a + this.buf[o] * (1 - a));
    this.buf[o + 1] = Math.round(g * a + this.buf[o + 1] * (1 - a));
    this.buf[o + 2] = Math.round(b * a + this.buf[o + 2] * (1 - a));
    this.buf[o + 3] = 255;
  }

  drawRect(x: number, y: number, w: number, h: number, color: string, alpha = 1): void {
    const [r, g, b] = parseColor(color);
    for (let iy = Math.round(y); iy < Math.round(y + h); iy++) {
      for (let ix = Math.round(x); ix < Math.round(x + w); ix++) this.dot(ix, iy, r, g, b, alpha);
    }
  }

  drawStrokeRect(x: number, y: number, w: number, h: number, color: string, alpha = 1): void {
    const [r, g, b] = parseColor(color);
    const x0 = Math.round(x), y0 = Math.round(y), x1 = Math.round(x + w), y1 = Math.round(y + h);
    for (let ix = x0; ix < x1; ix++) {
      this.dot(ix, y0, r, g, b, alpha);
      this.dot(ix, y1 - 1, r, g, b, alpha);
    }
    for (let iy = y0; iy < y1; iy++) {
      this.dot(x0, iy, r, g, b, alpha);
      this.dot(x1 - 1, iy, r, g, b, alpha);
    }
  }

  drawCircle(cx: number, cy: number, r: number, color: string, alpha = 1, _stroke = false): void {
    const [cr, cg, cb] = parseColor(color);
    for (let iy = Math.floor(cy - r); iy <= Math.ceil(cy + r); iy++) {
      for (let ix = Math.floor(cx - r); ix <= Math.ceil(cx + r); ix++) {
        if (Math.hypot(ix - cx, iy - cy) <= r) this.dot(ix, iy, cr, cg, cb, alpha);
      }
    }
  }

  drawLine(x1: number, y1: number, x2: number, y2: number, color: string, alpha = 1): void {
    const [r, g, b] = parseColor(color);
    const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1)));
    for (let i = 0; i <= steps; i++) {
      this.dot(x1 + ((x2 - x1) * i) / steps, y1 + ((y2 - y1) * i) / steps, r, g, b, alpha);
    }
  }

  private blit(src: Uint8Array, sw: number, sh: number, sx: number, sy: number, dx: number, dy: number, dw: number, dh: number, tint: [number, number, number] | null, alpha: number): void {
    for (let oy = 0; oy < dh; oy++) {
      for (let ox = 0; ox < dw; ox++) {
        const px = Math.min(sw - 1, sx + Math.floor((ox * sw) / dw));
        const py = Math.min(sh - 1, sy + Math.floor((oy * sh) / dh));
        const si = (py * sw + px) * 4;
        const a = (src[si + 3] / 255) * alpha;
        if (a <= 0) continue;
        const r = tint ? tint[0] : src[si];
        const g = tint ? tint[1] : src[si + 1];
        const b = tint ? tint[2] : src[si + 2];
        this.dot(dx + ox, dy + oy, r, g, b, a);
      }
    }
  }

  drawImage(img: MemImage, x: number, y: number, alpha = 1): void {
    this.blit(img.data, img.w, img.h, 0, 0, Math.round(x), Math.round(y), img.w, img.h, null, alpha);
  }

  drawImageRect(img: MemImage, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number, alpha = 1): void {
    this.blit(img.data, img.w, img.h, sx, sy, Math.round(dx), Math.round(dy), Math.max(1, Math.round(dw)), Math.max(1, Math.round(dh)), null, alpha);
  }

  drawRGBA(w: number, h: number, rgba: Uint8Array, dx: number, dy: number, dw: number, dh: number, alpha = 1): void {
    this.blit(rgba, w, h, 0, 0, Math.round(dx), Math.round(dy), Math.max(1, Math.round(dw)), Math.max(1, Math.round(dh)), null, alpha);
  }

  drawTintedImage(img: MemImage, x: number, y: number, color: string, alpha = 1): void {
    this.blit(img.data, img.w, img.h, 0, 0, Math.round(x), Math.round(y), img.w, img.h, parseColor(color), alpha);
  }

  drawSprite(): void {
    throw new Error("mem backend: drawSprite unused by the viewer");
  }

  drawStack(): void {
    throw new Error("mem backend: drawStack unused by the viewer");
  }

  drawShadow(): void {
    throw new Error("mem backend: drawShadow unused by the viewer");
  }

  drawGlyphs(font: MemImage, indices: number[], x: number, y: number, k: number, color: string, alpha = 1): void {
    if (!indices.length) return;
    const tint = parseColor(color);
    for (let i = 0; i < indices.length; i++) {
      const sx = indices[i] * ADVANCE;
      for (let gy = 0; gy < GLYPH_H; gy++) {
        for (let gx = 0; gx < GLYPH_W; gx++) {
          const a = font.data[(gy * font.w + sx + gx) * 4 + 3] / 255;
          if (a <= 0) continue;
          for (let sy = 0; sy < k; sy++) {
            for (let sx2 = 0; sx2 < k; sx2++) {
              this.dot(x + i * ADVANCE * k + gx * k + sx2, y + gy * k + sy, tint[0], tint[1], tint[2], a * alpha);
            }
          }
        }
      }
    }
  }

  clipRect(x: number, y: number, w: number, h: number, fn: () => void): void {
    const prev = this.clip;
    this.clip = { x: Math.round(x), y: Math.round(y), w: Math.ceil(w), h: Math.ceil(h) };
    try {
      fn();
    } finally {
      this.clip = prev;
    }
  }
}

class MemBackend implements PixelBackend<MemImage, null> {
  createSurface(width: number, height: number): MemSurface {
    return new MemSurface(width, height);
  }

  makeImage(w: number, h: number, rgba: Uint8Array): MemImage {
    return { w, h, data: Uint8Array.from(rgba) };
  }

  makeAtlas(_m: Model): AtlasHandle<MemImage> {
    throw new Error("mem backend: makeAtlas unused by the viewer");
  }
}

function crcTable(): Uint32Array {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
}
const CRC = crcTable();
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crcBytes = new Uint8Array(4 + data.length);
  crcBytes.set(out.subarray(4, 8 + data.length));
  dv.setUint32(8 + data.length, crc32(crcBytes));
  return out;
}
function encodePng(w: number, h: number, rgba: Uint8Array): Uint8Array {
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = new Uint8Array((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  }
  const idat = deflateSync(raw);
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [sig, chunk("IHDR", ihdr), chunk("IDAT", new Uint8Array(idat)), chunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const CELL = 96;
const yaws = [-Math.PI / 2, 0, Math.PI / 2, -Math.PI / 4];
const cols = yaws.length;
const catalogue = buildCatalogue();
const onlyGroup = (process.argv[3] ?? "").toUpperCase();
const entries = onlyGroup ? catalogue.filter((e) => e.group === onlyGroup) : catalogue;
if (!entries.length) {
  console.error(`no entries for group "${onlyGroup}"; groups: ${[...new Set(catalogue.map((e) => e.group))].join(", ")}`);
  process.exit(1);
}
const backend = new MemBackend();
const sim = new ViewerSim(CELL, CELL, entries.length);
sim.auto = false;
// SHEET_T=<ticks> captures animated previews (foes, bosses) that far into their loop instead of at the start.
const sheetT = Number(process.env.SHEET_T ?? 0);
const ren = new ViewerRenderer(backend, sim, entries, CELL, CELL);
const surface = (ren as unknown as { surface: MemSurface }).surface;
const sheet = new Uint8Array(cols * CELL * entries.length * CELL * 4).fill(12);
for (let r = 0; r < entries.length; r++) {
  sim.index = r;
  if (sheetT) {
    ren.draw(); // registers the entry and when it started
    sim.t += sheetT;
  }
  for (let k = 0; k < yaws.length; k++) {
    sim.yaw = yaws[k];
    ren.draw();
    const dx = k * CELL, dy = r * CELL;
    for (let y = 0; y < CELL; y++) {
      sheet.set(surface.buf.subarray(y * CELL * 4, (y + 1) * CELL * 4), (dy + y) * cols * CELL * 4 + dx * 4);
    }
  }
}
const outPath = process.argv[2] ?? "/tmp/models.png";
writeFileSync(outPath, encodePng(cols * CELL, entries.length * CELL, sheet));
console.log(`wrote ${outPath} (${cols}x${entries.length}, 1:1 with ?g=models framing)`);
