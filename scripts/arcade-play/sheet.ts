/**
 * Render a model contact sheet to PNG (node). Used to visually inspect the
 * shared voxel catalogue without a browser:
 *   npx esbuild scripts/arcade-play/sheet.ts --bundle --platform=node --format=esm --outfile=/tmp/sheet.mjs --alias:@cairn/shared=./shared --log-level=error && node /tmp/sheet.mjs /tmp/heroes.png
 */
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { Framebuffer3D, makeCam3D, meshFromModel, type Mesh3D } from "@cairn/shared/arcade/pixel/raster3d";
import type { Model } from "@cairn/shared/arcade/pixel/models";
import { foeModel, getForestMeshes, getMountainRanges, heroModel, npcModel, penguinModel, type FoeKind, type HeroClass, type NpcRole } from "@cairn/shared/arcade/little-fire/models";
import { getFlora } from "@cairn/shared/arcade/little-fire/flora";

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
  ambientR: 0.45, ambientG: 0.45, ambientB: 0.48,
  sunDirX: 0.45, sunDirY: 0.35, sunDirZ: 0.82,
  sunR: 0.9, sunG: 0.88, sunB: 0.85, points: [],
};

function renderMesh(mesh: Mesh3D, yaw: number, W: number, H: number, pitch = 0.38, tzK = 1): Uint8Array {
  const fb = new Framebuffer3D(W, H);
  const dist = Math.max(60, mesh.rad * 3.4);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const eye = { x: Math.cos(yaw) * dist * cp, y: Math.sin(yaw) * dist * cp, z: mesh.cz * tzK + dist * sp };
  const cam = makeCam3D(eye, { x: 0, y: 0, z: mesh.cz * tzK }, fb.w, fb.h, 42, 4, 2000);
  fb.setLights(RIG);
  fb.clearSky(10, 14, 24, 30, 40, 58, 0.4);
  fb.drawMesh(cam, mesh, 0, 0, 0, 0, 1, 1);
  return Uint8Array.from(fb.rgba);
}

const CELL = 96;
// Eye yaw for each column: face-on front, weapon-side profile, back, front 3/4.
const yaws = [-Math.PI / 2, 0, Math.PI / 2, -Math.PI / 4];
const cols = yaws.length;
const mode = process.argv[3] ?? "heroes";
const FOE_SCALE: Record<FoeKind, number> = { imp: 1.25, stalker: 1.35, brute: 1.55, titan: 1.85, bat: 1.3 };

interface Job { label: string; mesh: Mesh3D }
const jobs: Job[] = [];
if (mode === "foes") {
  const foes: FoeKind[] = ["imp", "stalker", "brute", "titan", "bat"];
  for (const kind of foes) {
    const sc = FOE_SCALE[kind];
    jobs.push({ label: kind, mesh: meshFromModel(foeModel(kind), sc, sc, true) });
  }
} else if (mode === "folk") {
  const npcAccents: Record<NpcRole, string> = {
    smith: "#ff9e44", wayfarer: "#a8e05f", keeper: "#ffb347", mystic: "#2ee6c8", peddler: "#c98bff",
  };
  for (const role of Object.keys(npcAccents) as NpcRole[]) {
    jobs.push({ label: role, mesh: meshFromModel(npcModel(role, npcAccents[role]), 1.35, 1.35, true) });
  }
  jobs.push({ label: "penguin", mesh: meshFromModel(penguinModel(), 1.1, 1.1, true) });
} else if (mode === "trees") {
  const forest = getForestMeshes();
  forest.oakTrees.forEach((mesh, i) => jobs.push({ label: `oak${i}`, mesh }));
  forest.birchTrees.forEach((mesh, i) => jobs.push({ label: `birch${i}`, mesh }));
  jobs.push({ label: "stump", mesh: forest.stump });
  jobs.push({ label: "sapling", mesh: forest.sapling });
  const flora = getFlora();
  flora.pine.forEach((mesh, i) => jobs.push({ label: `pine${i}`, mesh }));
  flora.broadleaf.forEach((mesh, i) => jobs.push({ label: `broadleaf${i}`, mesh }));
  flora.willow.forEach((mesh, i) => jobs.push({ label: `willow${i}`, mesh }));
  flora.charred.forEach((mesh, i) => jobs.push({ label: `charred${i}`, mesh }));
  forest.rocks.forEach((mesh, i) => jobs.push({ label: `boulder${i}`, mesh }));
  forest.flowers.forEach((mesh, i) => jobs.push({ label: `flowers${i}`, mesh }));
  jobs.push({ label: "cavern-arch", mesh: forest.cavernArch });
  jobs.push({ label: "crystals", mesh: forest.crystalCluster });
  jobs.push({ label: "crag", mesh: forest.amberCrag });
  jobs.push({ label: "ruin", mesh: forest.ruinPillar });
  jobs.push({ label: "runestone", mesh: forest.runestone });
} else if (mode === "ranges") {
  getMountainRanges().forEach((mesh, i) => jobs.push({ label: `range${i}`, mesh }));
} else {
  const classes: HeroClass[] = ["range", "magic", "melee"];
  for (const cls of classes) {
    jobs.push({ label: cls, mesh: meshFromModel(heroModel(cls, 0), 1.35, 1.35, true) });
  }
}
const rows = jobs.length;
// Wide flat ranges read correctly only from the low grazing angle the game
// uses; everything else suits the default 3/4 aerial orbit.
const lowAngle = mode === "ranges";
const pitch = lowAngle ? 0.1 : 0.38;
const tzK = lowAngle ? 0.45 : 1;
const sheet = new Uint8Array(cols * CELL * rows * CELL * 4).fill(12);
for (let r = 0; r < rows; r++) {
  for (let k = 0; k < yaws.length; k++) {
    const cell = renderMesh(jobs[r].mesh, yaws[k], CELL, CELL, pitch, tzK);
    const dx = k * CELL, dy = r * CELL;
    for (let y = 0; y < CELL; y++) {
      sheet.set(cell.subarray(y * CELL * 4, (y + 1) * CELL * 4), (dy + y) * cols * CELL * 4 + dx * 4);
    }
  }
}
const outPath = process.argv[2] ?? "/tmp/heroes.png";
writeFileSync(outPath, encodePng(cols * CELL, rows * CELL, sheet));
console.log(`wrote ${outPath} (${cols}x${rows} cells: rows=${jobs.map((j) => j.label).join("/")}, cols=front/profile/back/front34)`);
