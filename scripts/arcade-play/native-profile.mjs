#!/usr/bin/env node
/**
 * Profile the native game script (NativeGame.js) as the phone and Apple TV run it: in JavaScriptCore's own
 * interpreter, no JIT, on this Mac. Plays `--bench-night` and reports each frame's time, the renderer's spans
 * and the functions the time went to.
 *
 *   node scripts/arcade-play/native-profile.mjs [--day 8] [--frames 1800] [--skip 400] [--realm niflheim]
 *     [--weather storm] [--sample] [--hash] [--tree <function>] [--lines] [--src <dir>]
 *
 * `--sample` lists functions by their own time and by all the time under them (it slows the run by about a tenth);
 * `--tree f` lists what f calls, `--lines` the hottest lines. `--hash` hashes everything handed to Metal under a fixed clock and random numbers, so an
 * optimisation can show it changed nothing. `--src` profiles another checkout, for before and after.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc";
const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const at = argv.indexOf(`--${name}`);
  return at < 0 ? fallback : argv[at + 1];
};
const has = (name) => argv.includes(`--${name}`);
const root = resolve(opt("src", join(dirname(fileURLToPath(import.meta.url)), "../..")));
const settings = {
  day: Number(opt("day", 8)), frames: Number(opt("frames", 1800)), skip: Number(opt("skip", 400)),
  realm: opt("realm", ""), weather: opt("weather", ""), sample: has("sample"), hash: has("hash"), tree: opt("tree", ""),
};

/** Runs inside jsc, after the game bundle. */
function drive(o) {
  const g = globalThis;
  const game = g.nativeGame;
  const none = { top: 0, bottom: 0, left: 0, right: 0, topLeft: 0, topRight: 0, bottomLeft: 0, bottomRight: 0 };
  game.boot(JSON.stringify({ id: "little-fire", width: 640, height: 360, best: 0, inputMode: "pointer", standalone: true,
    controller: "remote", hud: none, data: { projects: [] }, fx: { crisp: 0, perfOverlay: !o.hash } }));
  if (o.realm) game.setRealm(o.realm, "melee");
  else game.startNightBench(o.day, 1);
  if (o.weather) game.setWeather(o.weather);
  // The terrain worker has its own thread on the device: here it runs between frames, off the clock.
  const worker = createGlobalObject();
  worker.eval ? worker.eval(game.terrainWorkerSource) : worker.Function(game.terrainWorkerSource)();
  const queue = [];
  g.nativeTerrainRequest = (work) => queue.push(work);
  game.enableBackgroundTerrain();
  game.resize(640, 360, 0, 0, 0, 0, 3);

  let hash = 0x811c9dc5;
  const mix = (v) => { hash = Math.imul(hash ^ v, 0x01000193) >>> 0; };
  const word = new Float64Array(1), words = new Int32Array(word.buffer);
  const text = (s) => { for (let i = 0; i < s.length; i++) mix(s.charCodeAt(i)); };
  const eat = (v) => {
    if (v == null) { mix(1); return; }
    if (typeof v === "number") { word[0] = v; mix(words[0]); mix(words[1]); return; }
    if (typeof v === "string") { text(v); return; }
    if (typeof v === "boolean") { mix(v ? 3 : 2); return; }
    if (v instanceof ArrayBuffer) v = new Uint8Array(v);
    if (ArrayBuffer.isView(v)) {
      const odd = v.byteOffset % 4 || v.byteLength % 4;
      const bytes = odd ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : new Int32Array(v.buffer, v.byteOffset, v.byteLength / 4);
      mix(bytes.length);
      for (let i = 0; i < bytes.length; i++) mix(bytes[i]);
      return;
    }
    if (Array.isArray(v)) { mix(v.length); v.forEach(eat); return; }
    for (const k of Object.keys(v)) {
      if (k === "profile" || k === "benchNote" || /M[sS]$/.test(k)) continue;
      text(k);
      eat(v[k]);
    }
  };
  const marks = [];
  const times = [], spans = new Float64Array(32);
  const each = [];
  for (let i = 0; i < o.frames + o.skip; i++) {
    g.tickClock?.();
    const t = preciseTime();
    const out = game.frame(1, 0, true, true, true, true, true, 0, true, 0, false);
    const ms = (preciseTime() - t) * 1000;
    if (o.hash) {
      eat(out);
      if (i % 200 === 199) marks.push((hash >>> 0).toString(16));
    } else if (i >= o.skip) {
      times.push(ms);
      out.profile?.forEach((v, k) => { spans[k] += v; });
      each.push({ ms, i, profile: Array.from(out.profile) });
    }
    while (queue.length) {
      const reply = worker.buildTerrainJSON(queue.shift());
      game.terrainReady(reply);
    }
    if (i % 12 === 0 && !o.hash) gc();
  }
  const traces = o.sample ? samplingProfilerStackTraces() : null;
  // The slowest frames, whose average shows what a missed frame is made of.
  const slow = each.sort((a, b) => b.ms - a.ms).slice(0, Math.ceil(each.length / 50));
  return { hash: o.hash ? marks : null, times, spans: Array.from(spans), slow, traces };
}

const prelude = `
globalThis.nativeLockedGraphics = true;
globalThis.nativeArcadePost = () => {};
globalThis.nativeTerrainRequest = () => {};
${settings.hash ? `
let clock = 1000, seed = 12345;
globalThis.tickClock = () => { clock += 1000 / 60; };
globalThis.performance = { now: () => clock };
Date.now = () => 1.7e12 + clock;` : `
let seed = 12345;
globalThis.performance = { now: () => preciseTime() * 1000 };`}
Math.random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
globalThis.gc ??= () => {};
`;

const dir = mkdtempSync(join(tmpdir(), "cairn-native-profile-"));
let result, source = [];
try {
  const built = await build({
    entryPoints: [join(root, "mobile/modules/native-arcade/js/NativeGame.js")], bundle: true, format: "iife", write: false,
    alias: { "@cairn/shared": join(root, "shared") }, logLevel: "error",
  });
  const file = join(dir, "game.js"), driver = join(dir, "drive.js");
  source = (prelude + built.outputFiles[0].text).split("\n");
  writeFileSync(file, source.join("\n"));
  writeFileSync(driver, `print("RESULT" + JSON.stringify((${drive})(${JSON.stringify(settings)})));`);
  const run = spawnSync(JSC, ["--useJIT=false", ...(settings.sample ? ["--useSamplingProfiler=true"] : []), file, driver],
    { encoding: "utf8", maxBuffer: 2 ** 30 });
  const line = run.stdout.split("\n").find((l) => l.startsWith("RESULT"));
  if (!line) throw new Error(`jsc failed (${run.status})\n${run.stdout.slice(-1500)}\n${run.stderr.slice(-1500)}`);
  result = JSON.parse(line.slice(6));
} finally {
  rmSync(dir, { recursive: true, force: true });
}

if (result.hash) {
  console.log(`hash ${result.hash.at(-1)}  (every 200 frames: ${result.hash.join(" ")})`);
} else {
  const sorted = [...result.times].sort((a, b) => a - b), n = sorted.length;
  const at = (p) => sorted[Math.min(n - 1, Math.floor(n * p))].toFixed(2);
  console.log(`${n} frames · mean ${(sorted.reduce((a, b) => a + b, 0) / n).toFixed(2)} ms · p50 ${at(0.5)} · p95 ${at(0.95)} · p99 ${at(0.99)} · max ${at(1)}`);
  const names = ["sim", "setup", "terrain", "camp", "props", "actors", "effects", "world overlay", "HUD", "terrain pack", "?", "land cache", "blobs",
    "rocks", "scatter", "grass", "decor", "trees", "drops", "overlay", "hud", "land material", "land coverage", "foes", "wildlife", "fx", "hero", "tent", "fire", "village", "npcs", "torches"];
  const list = (spans) => spans.map((v, i) => [names[i] ?? `#${i}`, v]).filter(([, v]) => v > 0.02).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(" · ");
  const { slow } = result;
  console.log("spans: " + list(result.spans.map((v) => v / n)));
  console.log(`slowest ${slow.length}: ` + list(result.spans.map((_, i) => slow.reduce((sum, f) => sum + (f.profile[i] ?? 0), 0) / slow.length)));
  console.log("worst: " + slow.slice(0, 6).map((f) => `frame ${f.i} ${f.ms.toFixed(1)} ms (${list(f.profile.map((v) => (v > 0.6 ? v : 0)))})`).join("\n       "));
}
if (result.traces) {
  const own = new Map(), under = new Map(), callees = new Map();
  const add = (map, k) => map.set(k, (map.get(k) ?? 0) + 1);
  let total = 0;
  // A sample's line is where the function was, not where it starts: only nameless functions keep it.
  const label = (f) => f.name && f.name !== "(anonymous)" ? f.name : `(line ${f.line}) ${source[f.line - 1]?.trim().slice(0, 40) ?? ""}`;
  const lines = new Map();
  for (const { frames } of result.traces.traces ?? result.traces) {
    const names = frames.map(label);
    // Only frames: not the boot, the terrain worker or this driver's own work.
    if (!names.some((k) => k === "frame")) continue;
    total++;
    add(own, names[0]);
    if (frames[0].line > 0 && frames[0].line < 4e9) add(lines, `${frames[0].line} ${names[0]}  ${source[frames[0].line - 1]?.trim().slice(0, 110) ?? ""}`);
    for (const k of new Set(names)) add(under, k);
    if (settings.tree) {
      const i = names.findIndex((k) => k === settings.tree);
      if (i >= 0) add(callees, i ? names[i - 1] : "(itself)");
    }
  }
  const top = (map, count) => [...map].sort((a, b) => b[1] - a[1]).slice(0, count).map(([k, v]) => `${((v / total) * 100).toFixed(1).padStart(5)}%  ${k}`);
  const a = top(own, 60), b = top(under, 110);
  console.log(`${total} samples\nOWN TIME${" ".repeat(42)}WITH EVERYTHING UNDER IT`);
  for (let i = 0; i < Math.max(a.length, b.length); i++) console.log((a[i] ?? "").padEnd(50) + (b[i] ?? ""));
  if (has("lines")) console.log(`\nHOTTEST LINES\n${top(lines, 45).join("\n")}`);
  if (settings.tree) console.log(`\nUNDER ${settings.tree}\n${top(callees, 30).join("\n")}`);
}
