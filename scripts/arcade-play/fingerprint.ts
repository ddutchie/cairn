/**
 * Determinism check for A Little Fire refactors. Plays 24 seeded autopilot
 * nights (3 classes × nights 2/4/5/6 × plain/upgraded; night 5 brings the
 * Cinder Titan) and one cavern per class (crawlers, nests, dormant foes, the
 * cavern boss). Hashes every foe and penguin, the hero, the fire and the score
 * on every tick, and counts each foe sound cue so you can see which behaviours
 * the run exercised.
 *
 * Then it renders two seeded evenings (late day into night, with penguins,
 * stalkers and the rest) through the software rasterizer and hashes the
 * framebuffer (`pixels`).
 *
 * `world` hashes the generated layout (trees, rocks, camps, bridges, roads,
 * decor, cave entrances) and a grid of terrain queries for five project sets.
 *
 * Last, `screens` covers what `pixels` doesn't: every 2D painter call and the
 * GPU draw records as well as the framebuffer, across the title, map, sheet,
 * cozy mode, knockdown, NPC visits, a cavern (with its map) and game over, for
 * each class; plus Tideglass and Wayfinder, which share the rig code.
 *
 *   npm run arcade:fingerprint
 *
 * A behaviour-preserving refactor must print the same `hash`, `pixels`,
 * `world` and `screens` (and cue counts) before and after. A changed `hash`
 * means the tick order, RNG draws or tuning moved; that is a gameplay change
 * and needs its own review. A changed `world` means generation drew from the RNG in a
 * different order. A changed `pixels` or `screens` means something draws
 * differently.
 */
import { DEMO_ARCADE_PROJECTS } from "@cairn/shared/arcade/pixel/arcade-data";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import { Autopilot, playCaveFixture, playNight, setupNight } from "@cairn/shared/arcade/little-fire/autopilot";
import { LittleFireRenderer } from "@cairn/shared/arcade/little-fire/render";
import type { PixelBackend, PixelSurface } from "@cairn/shared/arcade/pixel/painter";
import type { HeroClass } from "@cairn/shared/arcade/little-fire/models";
import { WORLD_R } from "@cairn/shared/arcade/little-fire/tuning";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";
import { TideglassRenderer } from "@cairn/shared/arcade/tideglass/render";
import { TideglassSim } from "@cairn/shared/arcade/tideglass/sim";
import { WayfinderRenderer } from "@cairn/shared/arcade/wayfinder/render";
import { WayfinderSim } from "@cairn/shared/arcade/wayfinder/sim";

// Wall clock and Math.random are pinned so audio stamps and any decorative
// randomness can't make two runs of the same code differ.
let clock = 1_000_000;
Date.now = () => clock;
let rngSeed = 7;
Math.random = () => (rngSeed = (rngSeed * 16807) % 2147483647) / 2147483647;

let h = 0x811c9dc5;
const mix = (n: number) => {
  h ^= Math.round(n * 1000) | 0;
  h = Math.imul(h, 0x01000193) >>> 0;
};
const cues = new Map<string, number>();
/** Distinct foes seen, per kind (id ranges repeat across runs, hence the run prefix). */
const seen = new Map<string, Set<string>>();
let run = 0;

for (const cls of ["range", "magic", "melee"] as HeroClass[]) {
  for (const day of [2, 4, 5, 6]) {
    for (const upgraded of [false, true]) {
      const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "touch", projects: DEMO_ARCADE_PROJECTS });
      const step = sim.step.bind(sim);
      run++;
      sim.step = () => {
        step();
        for (const c of sim.soundCues) if (c.event.startsWith("foe-")) cues.set(c.event, (cues.get(c.event) ?? 0) + 1);
        sim.soundCues.length = 0;
        for (const e of sim.enemies) { (seen.get(e.kind) ?? seen.set(e.kind, new Set()).get(e.kind)!).add(`${run}:${e.id}`); mix(e.id); mix(e.x); mix(e.y); mix(e.z); mix(e.hp); mix(e.yaw); }
        mix(sim.hero.x); mix(sim.hero.y); mix(sim.hero.hp); mix(sim.fire.fuel);
        for (const p of sim.penguins) { mix(p.id); mix(p.x); mix(p.y); mix(p.z); }
        mix(sim.score);
      };
      const r = playNight(sim, cls, day, upgraded, new Autopilot());
      console.log(`${cls.padEnd(5)} night ${day} ${upgraded ? "upgraded" : "plain   "} kills=${r.kills} minHp=${r.minHp} minFuel=${r.minFuel} score=${sim.score} ${r.endState}`);
      if (day === 2 && !upgraded && sim.state === "play") {
        const cave = playCaveFixture(sim, false);
        console.log(`${cls.padEnd(5)} cavern  ${cave.result} in ${cave.frames} ticks, hp=${sim.hero.hp} score=${sim.score}`);
      }
    }
  }
}
console.log("\nfoes seen:");
for (const [kind, ids] of [...seen].sort()) console.log(`  ${kind.padEnd(22)} ${ids.size}`);
console.log("\nfoe cues:");
for (const [event, n] of [...cues].sort()) console.log(`  ${event.padEnd(22)} ${n}`);
console.log(`\nhash ${h.toString(16)}`);

// ── Pixels ──
const noop = () => {};
const backend = {
  createSurface(width: number, height: number): PixelSurface<unknown, number> {
    let sw = width, sh = height, frame = 0;
    return {
      get W() { return sw; },
      get H() { return sh; },
      resize(nw: number, nh: number) { sw = nw; sh = nh; },
      clear: noop, snapshot: () => ++frame, toImage: () => null,
      drawRect: noop, drawStrokeRect: noop, drawCircle: noop, drawLine: noop, drawImage: noop, drawImageRect: noop,
      drawRGBA: noop, drawTintedImage: noop, drawSprite: noop, drawStack: noop, drawShadow: noop, drawGlyphs: noop,
      clipRect(_x: number, _y: number, _w: number, _h: number, fn: () => void) { fn(); },
    } as PixelSurface<unknown, number>;
  },
  makeImage: () => ({}),
  makeAtlas: (model: unknown) => ({ model, image: {}, shadow: {} }),
} as unknown as PixelBackend<unknown, number>;

let px = 0x811c9dc5, frames = 0;
for (const [cls, day] of [["range", 4], ["melee", 2]] as const) {
  const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "touch", projects: DEMO_ARCADE_PROJECTS });
  const ren = new LittleFireRenderer(backend, sim);
  setupNight(sim, cls, day, true);
  sim.cycleTick -= 1500; // late afternoon, so penguins visit before the raid
  const bot = new Autopilot();
  for (let i = 0; i < 2400 && sim.state === "play"; i++) {
    bot.tick(sim);
    sim.step();
    sim.soundCues.length = 0;
    if (i % 4) continue;
    ren.draw(0);
    frames++;
    const buf = (ren as unknown as { fb: { buf32: Uint32Array } }).fb.buf32;
    for (let k = 0; k < buf.length; k += 7) {
      px ^= buf[k];
      px = Math.imul(px, 0x01000193) >>> 0;
    }
  }
}
console.log(`pixels ${px.toString(16)} (${frames} frames)`);

// Hashing helpers shared by `world` and `screens`.
let sh = 0x811c9dc5;
const text = (str: string) => {
  for (let i = 0; i < str.length; i++) sh = Math.imul(sh ^ str.charCodeAt(i), 0x01000193) >>> 0;
};
const f64 = new Float64Array(1), f64bits = new Uint32Array(f64.buffer);
const mixVal = (v: unknown, depth = 0): void => {
  if (typeof v === "number") {
    f64[0] = v;
    sh = Math.imul(sh ^ f64bits[0], 0x01000193) >>> 0;
    sh = Math.imul(sh ^ f64bits[1], 0x01000193) >>> 0;
  } else if (typeof v === "string") text(v);
  else if (typeof v === "boolean") mixVal(v ? 1 : 0);
  else if (v && typeof v === "object" && depth <= 4) {
    if (ArrayBuffer.isView(v)) {
      const a = v as unknown as ArrayLike<number>;
      for (let i = 0; i < a.length; i += 3) mixVal(a[i]);
    } else for (const k in v) mixVal((v as Record<string, unknown>)[k], depth + 1);
  }
};
/** A surface that hashes every painter call and its arguments. */
const tracing = {
  createSurface(width: number, height: number) {
    const base: Record<string, unknown> = {
      W: width, H: height, resize() {}, snapshot: () => 1, toImage: () => null,
      clipRect(x: number, y: number, w: number, hh: number, fn: () => void) { text(`clip${x},${y},${w},${hh}`); fn(); },
    };
    return new Proxy(base, {
      get: (t, k: string) => (k in t ? t[k] : (...a: unknown[]) => {
        // Class instances (the framebuffer, images) are hashed on their own or
        // are backend handles, so a call records only their class name.
        text(k + JSON.stringify(a, (_k, v) => (ArrayBuffer.isView(v) ? (v as Uint8Array).length
          : v && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) !== Object.prototype ? (v as object).constructor.name : v)));
      }),
    });
  },
  makeImage: () => ({}),
  makeAtlas: (model: unknown) => ({ model, image: {}, shadow: {} }),
} as unknown as PixelBackend<unknown, number>;

/** The framebuffer fields the GPU path records instead of rasterizing. */
interface GpuFb {
  buf32: Uint32Array;
  gpuOnly: boolean;
  record: unknown[] | null;
  gpuRecordArr: unknown[];
  gpuBlooms: unknown; gpuOverlays: unknown; gpuBillboards: unknown; gpuSpot: unknown;
  gpuGrass?: Float32Array; gpuGrassCount: number; gpuGrassWind: unknown;
  gpuStatic?: { version: number; records: unknown[] };
}
const draws: Record<string, number> = {};
const staticHashed = new WeakMap<object, number>();
let gpuFrames = 0;
/** Draw one frame in GPU-record mode and hash the framebuffer, every 4th frame's GPU records too (or this one's, with `allRecords`). */
const drawScreen = (name: string, ren: { draw(alpha?: number): unknown }, allRecords = false) => {
  clock += 16;
  const fb = (ren as unknown as { fb?: GpuFb }).fb;
  if (fb) {
    fb.gpuOnly = true;
    fb.record = fb.gpuRecordArr;
    fb.record.length = 0;
  }
  ren.draw(0);
  if (fb) {
    for (let k = 0; k < fb.buf32.length; k += 5) sh = Math.imul(sh ^ fb.buf32[k], 0x01000193) >>> 0;
    if (gpuFrames++ % 4 === 0 || allRecords) {
      mixVal(fb.record); mixVal(fb.gpuBlooms); mixVal(fb.gpuOverlays); mixVal(fb.gpuBillboards);
      // Every third blade, all six of its fields (x, y, z, scale, yaw, isReed).
      const grass = fb.gpuGrass;
      if (grass) for (let b = 0; b < fb.gpuGrassCount; b += 3) for (let k = b * 6; k < b * 6 + 6; k++) mixVal(grass[k]);
      mixVal(fb.gpuGrassCount); mixVal(fb.gpuGrassWind);
      mixVal(fb.gpuStatic?.version); mixVal(fb.gpuStatic?.records.length); mixVal(fb.gpuSpot);
      // Static terrain is uploaded once per version, so its records are hashed once per version too.
      const stat = fb.gpuStatic;
      if (stat && staticHashed.get(fb) !== stat.version) {
        staticHashed.set(fb, stat.version);
        for (const rec of stat.records) mixVal(rec);
      }
    }
  }
  draws[name] = (draws[name] ?? 0) + 1;
};
/** UI flags the screens toggle directly. */
type Screens = { showMap: boolean; showSheet: boolean; cozyMode: boolean; state: string };
const makeLf = () => {
  const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "touch", projects: DEMO_ARCADE_PROJECTS });
  return { sim, ui: sim as unknown as Screens, ren: new LittleFireRenderer(tracing, sim) };
};

// ── World ──
// Every generated layout and a terrain grid, for project sets that give 2, 3
// and 4 bridges and different seeds.
{
  type Layout = Record<"trees" | "rocks" | "npcs" | "bridges" | "roads" | "fences" | "decor" | "caveEntrances" | "zoneCenters" | "biomeQuadrants" | "rimNomad", unknown>;
  for (const n of [1, 2, 3, 4, DEMO_ARCADE_PROJECTS.length]) {
    const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "touch", projects: DEMO_ARCADE_PROJECTS.slice(0, n) });
    const w = sim as unknown as Layout;
    for (const k of ["trees", "rocks", "npcs", "bridges", "roads", "fences", "decor", "caveEntrances", "zoneCenters", "biomeQuadrants", "rimNomad"] as const) {
      text(k);
      for (const item of [w[k]].flat()) mixVal(item);
    }
    mixVal(sim.riverSide); mixVal(sim.seed);
    for (let y = -WORLD_R; y <= WORLD_R; y += 23) {
      for (let x = -WORLD_R; x <= WORLD_R; x += 23) {
        mixVal(sim.groundHeight(x, y)); mixVal(sim.surfaceZ(x, y)); text(sim.zoneAt(x, y));
        mixVal(sim.isWater(x, y)); mixVal(sim.isDirtPath(x, y)); mixVal(sim.canWalkTo(x, y));
      }
    }
  }
  console.log(`world ${sh.toString(16)}`);
  sh = 0x811c9dc5;
}

// ── Screens ──
{

  for (const cls of ["range", "magic", "melee"] as const) {
    const { sim, ui, ren } = makeLf();
    drawScreen("title", ren);
    setupNight(sim, cls, 2, true);
    const bot = new Autopilot();
    for (let i = 0; i < 400; i++) { bot.tick(sim); sim.step(); if (i % 40 === 0) drawScreen("night", ren); }
    ui.showMap = true; drawScreen("map", ren); ui.showMap = false;
    ui.showSheet = true; drawScreen("sheet", ren); ui.showSheet = false;
    ui.cozyMode = true; for (let i = 0; i < 60; i++) { sim.step(); if (i % 10 === 0) drawScreen("cozy", ren); } ui.cozyMode = false;
    sim.hero.knockdownTimer = 30; drawScreen("knockdown", ren); sim.hero.knockdownTimer = 0;
    for (const n of sim.npcs) {
      sim.hero.x = n.x + 12; sim.hero.y = n.y + 12; sim.hero.z = sim.surfaceZ(sim.hero.x, sim.hero.y);
      for (let i = 0; i < 30; i++) { sim.step(); if (i % 10 === 0) drawScreen("npc", ren); }
    }
    ui.state = "over"; drawScreen("over", ren);

    // A cavern, with its map and a knockdown, then the chest.
    const cave = makeLf();
    playNight(cave.sim, cls, 2, false, new Autopilot());
    if (cave.sim.state === "play") {
      const step = cave.sim.step.bind(cave.sim);
      let n = 0;
      let chest = false;
      cave.sim.step = () => {
        step();
        // The fixture picks a reward on the next tick, so play the chest opening
        // now (it eases in over 28 ticks), drawing every third tick and once fully open.
        if (cave.sim.caveChestOpen && !chest) {
          chest = true;
          let opened = 0;
          for (let i = 0; i < 30; i++) {
            step();
            if (i === 0) opened = cave.sim.animT;
            if (i % 3 === 0) drawScreen("chest", cave.ren);
          }
          // Hitstop or slow motion can hold the animation clock, so step on until it has
          // run 28+ ticks past the first draw, then hash that frame's records in full.
          for (let i = 0; i < 240 && cave.sim.animT - opened < 30; i++) step();
          if (cave.sim.animT - opened < 30) throw new Error("chest never finished opening");
          drawScreen("chest", cave.ren, true);
        }
        if (n <= 900) cave.sim.hero.hp = cave.sim.hero.maxHp;
        // HP stays pinned for the first 900 steps, so the cavern is seen; then the fixture plays out undrawn.
        if (n > 900) return;
        if (n++ % 15) return;
        drawScreen("cave", cave.ren);
        if (n % 300 !== 1) return;
        cave.ui.showMap = true; drawScreen("cave map", cave.ren); cave.ui.showMap = false;
        cave.sim.hero.knockdownTimer = 30; drawScreen("cave knockdown", cave.ren); cave.sim.hero.knockdownTimer = 0;
      };
      playCaveFixture(cave.sim, false);
      for (let i = 0; i < 40; i++) { step(); if (i % 4 === 0) drawScreen("after cave", cave.ren); }
    }
  }

  interface OtherSim { step(): void; down?(x: number, y: number): void; up?(): void }
  type OtherCtor = new (spec: object) => OtherSim;
  type OtherRen = new (backend: PixelBackend<unknown, number>, sim: OtherSim) => { draw(alpha?: number): unknown };
  for (const [name, Sim, Ren] of [["tideglass", TideglassSim, TideglassRenderer], ["wayfinder", WayfinderSim, WayfinderRenderer]] as const) {
    const sim = new (Sim as unknown as OtherCtor)({ width: 233, height: 339, hud: NO_HUD, inputMode: "touch", projects: DEMO_ARCADE_PROJECTS });
    const ren = new (Ren as unknown as OtherRen)(tracing, sim);
    drawScreen(name, ren);
    sim.down?.(116, 250); sim.up?.();
    for (let i = 0; i < 600; i++) {
      if (i % 90 === 0) { sim.down?.(40 + (i % 160), 120 + (i % 140)); sim.up?.(); }
      sim.step();
      if (i % 8 === 0) drawScreen(name, ren);
    }
  }
  const drawn = Object.entries(draws).map(([k, v]) => `${k} ${v}`).join(", ");
  console.log(`screens ${sh.toString(16)} (${drawn})`);
}
