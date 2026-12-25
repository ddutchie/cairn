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
import { MemBackend, type MemSurface } from "./memory-backend";
import { encodePng } from "./png";
import { buildCatalogue, ViewerRenderer, ViewerSim } from "./viewer-scene";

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
