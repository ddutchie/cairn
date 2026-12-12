/**
 * Arcade stress bench (`npm run arcade:stress -- <game> [w h frames]`).
 *
 * Unlike `bench.ts` (opening frames only), each game can register a worst-case
 * scenario here: late-game state, full effects, combat. The runner attaches a
 * `Profiler` to the renderer's framebuffer, counts painter calls by op against
 * a no-op backend, and prints frame stats plus the engine census and span
 * table. Runs under `--jitless` (Hermes-like) by default, like the bench.
 *
 * Adding a scenario: export `setup(sim)` that plays the game into its heaviest
 * state (it runs unmeasured), plus an optional per-frame `drive(sim, i)`.
 */
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import type { PixelBackend, PixelSurface } from "@cairn/shared/arcade/pixel/painter";
import { Profiler } from "@cairn/shared/arcade/pixel/prof";
import { findGame, setupNight8 } from "./games";

// --record matches fingerprint capture. --resident accepts meshes and rivers
// without native packing/upload, isolating shared JS frame assembly.
const resident = process.argv.includes("--resident");
const record = resident || process.argv.includes("--record");
const [arg = "little-fire", w = "233", h = "339", n = "240"] = process.argv.slice(2).filter(a => a !== "--resident" && a !== "--record");
// `little-fire:cave` picks a named scenario of a game.
const [name] = arg.split(":");
const W = +w, H = +h, FRAMES = +n;
const game = findGame(name);

interface Scenario {
  /** Play the sim into its heaviest state (unmeasured). */
  setup(sim: any): void;
  /** Per-frame input during measurement (keep combat/particles alive). */
  drive?(sim: any, i: number): void;
  /** One-line description for the report header. */
  describe(sim: any): string;
}

/**
 * Worst-case night-8 little-fire state: see setupNight8 in games.ts (shared
 * with the GPU port harness so bench and port measure the same frame).
 */

/** Floor tiles on a 48-unit lattice along the whole cavern, sampled to one per measured frame. */
let caveRoute: { x: number; y: number; z: number }[] = [];

const SCENARIOS: Record<string, Scenario> = {
  /**
   * Walks the hero through every chamber of a seeded cavern, one lattice
   * point per frame, so avg/p95/max cover the whole cave (lake rooms,
   * necks looking into chambers, side galleries).
   */
  "little-fire:cave": {
    setup(sim: any): void {
      sim.down(W / 2, H / 2);
      sim.up?.();
      sim.startGame("magic");
      sim.discoverCave();
      Object.assign(sim.hero, sim.caveEntrance);
      if (!sim.enterCave()) throw new Error("Could not enter the cavern");
      for (let i = 0; i < 30; i++) sim.step();
      const lattice = [...sim.cave.world.floor.values()]
        .filter((t: any) => t.x % 48 === 0 && t.y % 48 === 0)
        .sort((a: any, b: any) => a.y - b.y || a.x - b.x);
      caveRoute = Array.from({ length: FRAMES }, (_, i) => lattice[Math.floor(i * lattice.length / FRAMES)]);
    },
    drive(sim: any, i: number): void {
      const tile = caveRoute[i];
      Object.assign(sim.hero, { x: tile.x + 6, y: tile.y + 6, z: tile.z });
    },
    describe(sim: any): string {
      return `cave ${sim.cave.style.name} · ${sim.cave.rooms.length} chambers · ${sim.cave.world.floor.size} tiles`;
    },
  },
  "little-fire": {
    setup(sim: any): void {
      setupNight8(sim, W, H);
    },
    drive(sim: any, i: number): void {
      let best: any = null, bestD2 = 130 * 130;
      for (const e of sim.enemies) {
        const d2 = (e.x - sim.hero.x) ** 2 + (e.y - sim.hero.y) ** 2;
        if (d2 < bestD2) { bestD2 = d2; best = e; }
      }
      if (best && i % 3 === 0) sim.performAction(best.x, best.y);
    },
    describe(sim: any): string {
      return `day ${sim.day} ${sim.phase} · foes ${sim.enemies.length} · torches ${sim.torches.length} · scorches ${sim.scorches.length} · weather ${sim.weather}`;
    },
  },
};

function defaultScenario(): Scenario {
  return {
    setup(sim: any): void {
      game.start(sim, W, H);
      for (let i = 0; i < 120; i++) sim.step();
    },
    describe(sim: any): string {
      return `state ${sim.state}`;
    },
  };
}

/** No-op painter that counts calls by op: on mobile each one is a native call. */
const callBy: Record<string, number> = {};
const counted = (op: string) => () => {
  callBy[op] = (callBy[op] ?? 0) + 1;
};
const backend: PixelBackend<unknown, number> = {
  createSurface(width, height): PixelSurface<unknown, number> {
    let sw = width, sh = height, frame = 0;
    return {
      get W() { return sw; },
      get H() { return sh; },
      resize(nw, nh) { sw = nw; sh = nh; },
      clear: counted("clear"),
      snapshot: () => ++frame,
      toImage: () => null,
      drawRect: counted("drawRect"),
      drawStrokeRect: counted("drawStrokeRect"),
      drawCircle: counted("drawCircle"),
      drawLine: counted("drawLine"),
      drawImage: counted("drawImage"),
      drawImageRect: counted("drawImageRect"),
      drawRGBA: counted("drawRGBA"),
      drawTintedImage: counted("drawTintedImage"),
      drawSprite: counted("drawSprite"),
      drawStack: counted("drawStack"),
      drawShadow: counted("drawShadow"),
      drawGlyphs: counted("drawGlyphs"),
      clipRect(_x, _y, _w, _h, fn) { fn(); },
    };
  },
  makeImage: () => ({}),
  makeAtlas: (model) => ({ model, image: {}, shadow: {} }),
};

const sim = new game.Sim({ width: W, height: H, hud: NO_HUD, inputMode: "touch", ...game.data() });
const ren = new game.Ren(backend, sim);
const scenario = SCENARIOS[arg] ?? SCENARIOS[name] ?? defaultScenario();
scenario.setup(sim);

const prof = new Profiler();
prof.enabled = true;
if ((ren as any).fb) (ren as any).fb.prof = prof;

const fb = (ren as any).fb;
if (record && !fb?.gpuRecordArr) throw new Error("GPU recording requires a 3D framebuffer");
if (resident) {
  fb.drawResidentRiver = () => {};
  fb.drawResidentMesh = () => true;
}
const times: number[] = [];
let stepTime = 0, callSum = 0;
const opSum: Record<string, number> = {};
const origStep = sim.step.bind(sim);
for (let i = 0; i < FRAMES; i++) {
  const s0 = performance.now();
  origStep();
  stepTime += performance.now() - s0;
  scenario.drive?.(sim, i);
  for (const k of Object.keys(callBy)) delete callBy[k];
  const t0 = performance.now();
  if (record) {
    fb.gpuOnly = true;
    fb.record = fb.gpuRecordArr;
    fb.record.length = 0;
  }
  ren.draw();
  times.push(performance.now() - t0);
  prof.frame();
  for (const [k, v] of Object.entries(callBy)) {
    opSum[k] = (opSum[k] ?? 0) + v;
    callSum += v;
  }
}
const sample = prof.sample();
times.sort((a, b) => a - b);
const avg = times.reduce((a, b) => a + b, 0) / times.length;
const pct = (p: number) => times[Math.min(times.length - 1, Math.floor(times.length * p))];
console.log(`STRESS ${arg}${resident ? " (resident)" : record ? " (record)" : ""} ${W}x${H} (${scenario.describe(sim)}): draw avg ${avg.toFixed(2)} ms · p50 ${pct(0.5).toFixed(2)} · p95 ${pct(0.95).toFixed(2)} · max ${times[times.length - 1].toFixed(2)} · sim ${(stepTime / FRAMES).toFixed(2)} ms · ${(callSum / FRAMES).toFixed(0)} painter calls/frame`);
const counts = Object.entries(sample.counts).sort((a, b) => b[1] - a[1]);
if (counts.length) console.log(`  engine/frame: ${counts.map(([k, v]) => `${k}=${v.toFixed(v < 20 ? 1 : 0)}`).join(" ")}`);
const spans = Object.entries(sample.spans).sort((a, b) => b[1] - a[1]);
if (spans.length) console.log(`  spans ms/frame: ${spans.map(([k, v]) => `${k}=${v.toFixed(2)}`).join(" ")}`);
console.log(`  painter/frame: ${Object.entries(opSum).map(([k, v]) => `${k}=${(v / FRAMES).toFixed(1)}`).join(" ")}`);
