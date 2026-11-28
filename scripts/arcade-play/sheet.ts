/**
 * Render a model contact sheet to PNG (node). Used to visually inspect the
 * shared voxel catalogue without a browser:
 *   npx esbuild scripts/arcade-play/sheet.ts --bundle --platform=node --format=esm --outfile=/tmp/sheet.mjs --alias:@cairn/shared=./shared --log-level=error && node /tmp/sheet.mjs /tmp/heroes.png
 */
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { Framebuffer3D, makeCam3D, meshFromModel, type Mesh3D } from "@cairn/shared/arcade/pixel/raster3d";
import type { Model } from "@cairn/shared/arcade/pixel/models";
import { foeModel, heroModel, type FoeKind, type HeroClass } from "@cairn/shared/arcade/little-fire/models";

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

const RIG = {
  ambientR: 0.62, ambientG: 0.62, ambientB: 0.66,
  sunDirX: 0.45, sunDirY: 0.35, sunDirZ: 0.82,
  sunR: 1.05, sunG: 1.0, sunB: 0.95, points: [],
};

function renderMesh(mesh: Mesh3D, yaw: number, W: number, H: number): Uint8Array {
  const fb = new Framebuffer3D(W, H);
  const dist = Math.max(60, mesh.rad * 3.4);
  const cp = Math.cos(0.38), sp = Math.sin(0.38);
  const eye = { x: Math.cos(yaw) * dist * cp, y: Math.sin(yaw) * dist * cp, z: mesh.cz + dist * sp };
  const cam = makeCam3D(eye, { x: 0, y: 0, z: mesh.cz }, fb.w, fb.h, 42, 4, 2000);
  fb.setLights(RIG);
  fb.clearSky(10, 14, 24, 30, 40, 58, 0.4);
  fb.drawMesh(cam, mesh, 0, 0, 0, 0, 1, 1);
  return Uint8Array.from(fb.rgba);
}

function renderCell(cls: HeroClass, pose: 0 | 1 | 2, yaw: number, W: number, H: number): Uint8Array {
  return renderMesh(meshFromModel(heroModel(cls, pose), 1.35, 1.35, true), yaw, W, H);
}

const FOE_SCALE: Record<FoeKind, number> = { imp: 1.25, stalker: 1.35, brute: 1.55, titan: 1.85, bat: 1.3 };
function renderFoe(kind: FoeKind, yaw: number, W: number, H: number): Uint8Array {
  const sc = FOE_SCALE[kind];
  return renderMesh(meshFromModel(foeModel(kind), sc, sc, true), yaw, W, H);
}

const CELL = 96;
const classes: HeroClass[] = ["range", "magic", "melee"];
const foes: FoeKind[] = ["imp", "stalker", "brute", "titan", "bat"];
// Eye yaw for each column: face-on front, weapon-side profile, back, front 3/4.
const yaws = [-Math.PI / 2, 0, Math.PI / 2, -Math.PI / 4];
const cols = yaws.length;
const mode = process.argv[3] ?? "heroes";
const rows = mode === "foes" ? foes.length : classes.length;
const sheet = new Uint8Array(cols * CELL * rows * CELL * 4).fill(12);
for (let r = 0; r < rows; r++) {
  for (let k = 0; k < yaws.length; k++) {
    const cell = mode === "foes" ? renderFoe(foes[r], yaws[k], CELL, CELL) : renderCell(classes[r], 0, yaws[k], CELL, CELL);
    const dx = k * CELL, dy = r * CELL;
    for (let y = 0; y < CELL; y++) {
      sheet.set(cell.subarray(y * CELL * 4, (y + 1) * CELL * 4), (dy + y) * cols * CELL * 4 + dx * 4);
    }
  }
}
const outPath = process.argv[2] ?? "/tmp/heroes.png";
writeFileSync(outPath, encodePng(cols * CELL, rows * CELL, sheet));
console.log(`wrote ${outPath} (${cols}x${rows} cells: rows=${mode === "foes" ? "imp/stalker/brute/titan/bat" : "range/magic/melee"}, cols=front/profile/back/front34)`);
