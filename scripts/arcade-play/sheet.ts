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
import { MemBackend, type MemSurface } from "./memory-backend";
import { buildCatalogue, ViewerRenderer, ViewerSim } from "./viewer-scene";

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
