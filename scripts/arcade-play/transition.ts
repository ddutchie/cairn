/**
 * Frame-time trace from the surface into a cavern, round its rooms and back
 * out (`npm run arcade:transition -- [frames-in-cave]`; `npm run
 * arcade:transition:jitless` for phone-like proportions).
 *
 * Every frame is stepped and drawn the way the app's GPU path does it (the
 * framebuffer records instead of rasterizing), and the sim step and the draw
 * are timed separately. Frames are labelled with what happened on them: entering
 * or leaving the cavern, the cave chunk cache being cleared, chunks baked, the
 * static terrain re-uploaded, and garbage collections that overlapped them.
 * The report lists the slowest frames with those labels.
 */
import { PerformanceObserver, performance } from "node:perf_hooks";
import { bakePortSoup, createPortSoupScratch, portRig } from "@cairn/shared/arcade/gpu/port";
import { Autopilot, caveTravelTarget } from "@cairn/shared/arcade/little-fire/autopilot";
import { CaveChunkCache } from "@cairn/shared/arcade/little-fire/cave-chunks";
import { LittleFireRenderer } from "@cairn/shared/arcade/little-fire/render";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";
import { DEMO_ARCADE_PROJECTS } from "@cairn/shared/arcade/pixel/arcade-data";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import type { PixelBackend } from "@cairn/shared/arcade/pixel/painter";
import type { Framebuffer3D, PortStaticGeometry, PortTerrainChunk } from "@cairn/shared/arcade/pixel/raster3d";

const CAVE_FRAMES = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 1500);
const BUDGET = 1000 / 60;

// ── Counters the trace reads ──
let bakes = 0, restamp = "";
const chunkGet = CaveChunkCache.prototype.get;
CaveChunkCache.prototype.get = function (this: CaveChunkCache, ...args: Parameters<CaveChunkCache["get"]>) {
  const cache = this as unknown as { chunks: Map<number, unknown>; stamp: string; world: object | null };
  const chunks = cache.chunks;
  if (cache.stamp && args[1] !== cache.stamp) restamp = `cache cleared (stamp ${cache.stamp} → ${args[1]})`;
  // A stamp change empties the map before baking, so every entry after the call is new.
  const before = args[0] !== cache.world || args[1] !== cache.stamp ? 0 : chunks.size;
  const out = chunkGet.apply(this, args);
  bakes += chunks.size - before;
  return out;
};
const gcs: { start: number; ms: number; kind: number }[] = [];
new PerformanceObserver((list) => {
  for (const e of list.getEntries()) gcs.push({ start: e.startTime, ms: e.duration, kind: (e as unknown as { detail?: { kind: number } }).detail?.kind ?? 0 });
}).observe({ entryTypes: ["gc"] });

const noop = () => {};
const surface = { W: 233, H: 339, resize: noop, snapshot: () => 1, toImage: () => null, clipRect: (_x: number, _y: number, _w: number, _h: number, fn: () => void) => fn() };
const backend = {
  createSurface: (width: number, height: number) => new Proxy({ ...surface, W: width, H: height }, { get: (t, k) => (k in t ? t[k as keyof typeof t] : noop) }),
  makeImage: () => ({}),
  makeAtlas: (model: unknown) => ({ model, image: {}, shadow: {} }),
} as unknown as PixelBackend<unknown, number>;

const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "touch", projects: DEMO_ARCADE_PROJECTS });
const ren = new LittleFireRenderer(backend, sim);
type GpuFb = Pick<Framebuffer3D, "gpuOnly" | "record" | "gpuStatic" | "lights">;
const fb = (ren as unknown as { fb: GpuFb }).fb;

interface Frame { i: number; phase: string; step: number; draw: number; gpu: number; start: number; end: number; tags: string[]; tris: number }
const frames: Frame[] = [];
let phase = "surface";
let lastStatic = -1, inCave = false;
// What the app's backend does in JS before WebGL: bake the records into groups (canvas-backend drawFB).
const streamScratch = createPortSoupScratch(), staticScratch = createPortSoupScratch();
let lastGeometry: PortStaticGeometry | null = null;
let lastChunks = new Set<PortTerrainChunk>();
function gpuPrep(): boolean {
  const st = fb.gpuStatic;
  const changed = st !== lastGeometry;
  if (st?.chunks) {
    portRig(fb.lights);
    if (changed) {
      for (const chunk of st.chunks) if (!lastChunks.has(chunk)) bakePortSoup(chunk.records, staticScratch);
      lastChunks = new Set(st.chunks);
    }
  } else if (changed) {
    lastChunks.clear();
    if (st?.records.length) for (const g of bakePortSoup(st.records, staticScratch).groups) portRig(g.rig);
  }
  lastGeometry = st;
  if (fb.record?.length) for (const g of bakePortSoup(fb.record, streamScratch).groups) portRig(g.rig);
  return changed && st !== null;
}

/** `drive` is the bot's input (not timed); `advance` is the sim's step. */
function frame(advance: () => void, drive?: () => void): void {
  drive?.();
  bakes = 0;
  restamp = "";
  const start = performance.now();
  advance();
  const mid = performance.now();
  ren.draw(0);
  fb.gpuOnly = true; // armed after the first CPU frame, as the app does
  const drawn = performance.now();
  const reupload = gpuPrep();
  const end = performance.now();
  const tags: string[] = [];
  if (!!sim.cave !== inCave) { inCave = !!sim.cave; tags.push(inCave ? "ENTER cave" : "LEAVE cave"); phase = inCave ? "cave" : "surface after"; }
  if (restamp) tags.push(restamp);
  if (bakes) tags.push(`${bakes} chunk bakes`);
  if (reupload) { if (lastStatic >= 0) tags.push("static re-upload"); lastStatic = fb.gpuStatic!.version; }
  frames.push({ i: frames.length, phase, step: mid - start, draw: drawn - mid, gpu: end - drawn, start, end, tags, tris: fb.record?.length ?? 0 });
}

// Surface: a few seconds of daytime round the camp.
sim.startGame("melee");
const bot = new Autopilot();
for (let i = 0; i < 600; i++) frame(() => sim.step(), () => bot.tick(sim));

// Walk to the cavern mouth, then go in and work through the rooms with the cave autopilot's route.
sim.discoverCave();
const mouth = sim.caveEntrance;
if (!mouth) throw new Error("No cavern entrance");
phase = "approach";
sim.hero.x = mouth.x + 60; sim.hero.y = mouth.y - 60; sim.hero.z = sim.surfaceZ(sim.hero.x, sim.hero.y);
for (let i = 0; i < 240 && Math.hypot(sim.hero.x - mouth.x, sim.hero.y - mouth.y) > 14; i++) frame(() => { sim.moveTarget = { x: mouth.x, y: mouth.y }; sim.step(); });
Object.assign(sim.hero, mouth);
frame(() => { if (!sim.enterCave()) throw new Error("Could not enter the cavern"); sim.step(); });
const visited = new Set<string>();
for (let i = 0; i < CAVE_FRAMES && sim.cave && sim.state === "play"; i++) {
  frame(() => sim.step(), () => {
    sim.hero.hp = sim.hero.maxHp; // keep exploring
    if (sim.canDrainCaveLake) sim.performAction();
    sim.moveTarget = caveTravelTarget(sim);
    const foe = sim.enemies.find((e) => e.hp > 0 && Math.hypot(e.x - sim.hero.x, e.y - sim.hero.y) < 40);
    if (foe) sim.performAction(foe.x, foe.y);
  });
  visited.add(`${Math.round(sim.hero.x / 48)},${Math.round(sim.hero.y / 48)}`);
}
// The bot stalls at gates, so then run the hero through every floor cell at
// running speed (bands across the cavern, back and forth), the way a player
// covering the whole cave would. Foes still chase; the renderer sees it all.
phase = "cave run";
const room = sim.caveRoom;
if (room) {
  const BAND = 96, SPACING = 90;
  const cells = [...room.floor.values()];
  const bands = new Map<number, typeof cells>();
  for (const c of cells) {
    const b = Math.floor(c.y / BAND);
    if (!bands.has(b)) bands.set(b, []);
    bands.get(b)!.push(c);
  }
  const route: { x: number; y: number }[] = [];
  [...bands.keys()].sort((a, b) => a - b).forEach((b, k) => {
    const row = bands.get(b)!.sort((p, q) => (k % 2 ? q.x - p.x : p.x - q.x));
    for (const c of row) {
      const last = route[route.length - 1];
      if (!last || Math.hypot(c.x - last.x, c.y - last.y) > SPACING) route.push({ x: c.x, y: c.y });
    }
  });
  const SPEED = 1.6;
  let w = 0;
  for (let i = 0; i < 30000 && w < route.length && sim.cave && sim.state === "play"; i++) {
    frame(() => sim.step(), () => {
      sim.hero.hp = sim.hero.maxHp;
      const to = route[w];
      const dx = to.x - sim.hero.x, dy = to.y - sim.hero.y, d = Math.hypot(dx, dy);
      if (d < SPEED) { w++; sim.hero.x = to.x; sim.hero.y = to.y; } else { sim.hero.x += dx / d * SPEED; sim.hero.y += dy / d * SPEED; }
      sim.hero.z = sim.surfaceZ(sim.hero.x, sim.hero.y);
      sim.moveTarget = null;
    });
  }
  console.log(`cave run: ${route.length} waypoints over ${cells.length} floor cells, reached ${w}`);
}
console.log(`cavern: hero crossed ${visited.size} chunk-sized cells, ended at ${sim.hero.x.toFixed(0)},${sim.hero.y.toFixed(0)}${sim.cave?.cleared ? " (cleared)" : ""}`);
if (sim.cave) frame(() => { sim.leaveCave(); sim.step(); });
for (let i = 0; i < 300; i++) frame(() => sim.step(), () => bot.tick(sim));

// ── Report ── (after a turn of the event loop, so GC entries have arrived)
await new Promise((r) => setTimeout(r, 50));
for (const f of frames) {
  const gc = gcs.filter((g) => g.start < f.end && g.start + g.ms > f.start);
  if (gc.length) f.tags.push(`GC ${gc.map((g) => g.ms.toFixed(1)).join("+")} ms`);
}
const q = (xs: number[], p: number) => xs.slice().sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))];
const ms = (v: number) => v.toFixed(2).padStart(6);
console.log(`phase          frames   step p50/p99/max         draw p50/p99/max         gpu prep p50/p99/max     total p99/max    >${BUDGET.toFixed(1)}ms`);
for (const p of ["surface", "approach", "cave", "cave run", "surface after"]) {
  const fs = frames.slice(1).filter((f) => f.phase === p);
  if (!fs.length) continue;
  const st = fs.map((f) => f.step), dr = fs.map((f) => f.draw), gp = fs.map((f) => f.gpu), tot = fs.map((f) => f.step + f.draw + f.gpu);
  console.log(`${p.padEnd(14)} ${String(fs.length).padStart(6)}   ${ms(q(st, .5))} ${ms(q(st, .99))} ${ms(Math.max(...st))}   ${ms(q(dr, .5))} ${ms(q(dr, .99))} ${ms(Math.max(...dr))}   ${ms(q(gp, .5))} ${ms(q(gp, .99))} ${ms(Math.max(...gp))}   ${ms(q(tot, .99))} ${ms(Math.max(...tot))}  ${tot.filter((t) => t > BUDGET).length}`);
}
const gcTotal = gcs.reduce((s, g) => s + g.ms, 0);
console.log(`\nGC: ${gcs.length} collections, ${gcTotal.toFixed(0)} ms total, longest ${Math.max(0, ...gcs.map((g) => g.ms)).toFixed(1)} ms`);
const total = (f: Frame) => f.step + f.draw + f.gpu;
console.log("\nslowest frames:");
for (const f of frames.slice(1).sort((a, b) => total(b) - total(a)).slice(0, 20)) {
  console.log(`  #${String(f.i).padStart(5)} ${f.phase.padEnd(13)} ${ms(total(f))} ms (step ${ms(f.step)}, draw ${ms(f.draw)}, gpu prep ${ms(f.gpu)}) ${String(f.tris).padStart(6)} tris  ${f.tags.join(", ")}`);
}
// SLOW_PHASE="cave run" lists every over-budget frame of one phase.
if (process.env.SLOW_PHASE) {
  for (const f of frames.filter((f) => f.phase === process.env.SLOW_PHASE && total(f) > BUDGET)) {
    console.log(`  slow #${f.i} ${ms(total(f))} (step ${ms(f.step)}, draw ${ms(f.draw)}, gpu ${ms(f.gpu)}) ${f.tags.join(", ")}`);
  }
}
const tagged = frames.filter((f) => f.tags.some((t) => /cache cleared|ENTER|LEAVE|re-upload/.test(t)));
console.log("\nevents:");
for (const f of tagged) console.log(`  #${String(f.i).padStart(5)} ${f.phase.padEnd(13)} ${ms(total(f))} ms  ${f.tags.join(", ")}`);
