#!/usr/bin/env node
"use strict";

/**
 * Matrix bench for the standalone macOS Little Fire prototype (Apple TV stand-in).
 *
 * Runs the already-built `/tmp/cairn-little-fire-tv-prototype` binary once per
 * config with `--perf-log --gpu-timers`, time-boxes each run, and parses the
 * once-a-second Metal reports plus `GPU passes (ms/frame)` lines into a
 * comparison table. Full `--bench-cave` / `--bench-night N` summaries need
 * minutes per run; the default sample mode kills each run after `--duration`
 * and uses the steady-state per-second reports instead.
 *
 * Usage:
 *   node scripts/bench-little-fire-tv.mjs --list
 *   node scripts/bench-little-fire-tv.mjs --tiers a19 --duration 60
 *   node scripts/bench-little-fire-tv.mjs --tiers a19,a15,a12 --ablate
 *   node scripts/bench-little-fire-tv.mjs --scenario cave --full --tiers a19
 *
 * Each run opens the prototype window; runs are sequential. `--full` waits for
 * the BENCH summary (`--bench-exit`) instead of time-boxing.
 *
 * Output: tmp/little-fire-tv-bench/<timestamp>/summary.md + per-run logs.
 */

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const ROOT = path.resolve(__dirname, "..");
const OUT_BIN = path.join(os.tmpdir(), "cairn-little-fire-tv-prototype");
const GAME_JS = path.join(ROOT, "mobile/modules/native-arcade/ios/NativeGame.js");
const AUDIO_DIR = path.join(ROOT, "prototypes/little-fire-tv/AudioAssets");

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.findIndex((a) => a === name || a.startsWith(name + "="));
  if (i < 0) return def;
  const a = args[i];
  return a.includes("=") ? a.slice(name.length + 1) : args[i + 1] ?? def;
};
const has = (name) => args.includes(name);

const SCENARIO = opt("--scenario", "night8"); // night8 | cave
const TIERS = (opt("--tiers", "a19") || "a19").split(",").map((s) => s.trim()).filter(Boolean);
const DURATION = parseInt(opt("--duration", "60"), 10);
const WARMUP = parseInt(opt("--warmup", "15"), 10);
const FULL = has("--full");
const ABLATE = has("--ablate");
const LIST_ONLY = has("--list");
const DO_BUILD = !has("--no-build");
const OUT_DIR = opt("--out", path.join(ROOT, "tmp", "little-fire-tv-bench", new Date().toISOString().replace(/[:.]/g, "-")));
const EXTRA = (opt("--extra", "") || "").split(/\s+/).filter(Boolean);
const ONLY = (opt("--only", "") || "").split(",").map((s) => s.trim()).filter(Boolean);

// One flag per run on top of the tier baseline. Each maps to a timed GPU pass.
const ABLATIONS = [
  { name: "no-rt-gi", flags: ["--no-rt-gi"] },
  { name: "no-rt-shadows", flags: ["--no-rt-shadows"] },
  { name: "no-ssgi", flags: ["--no-ssgi"] },
  { name: "no-ssr", flags: ["--no-ssr"] },
  { name: "no-ao", flags: ["--no-ao"] },
  { name: "no-fog", flags: ["--no-fog"] },
  { name: "no-bloom", flags: ["--no-bloom"] },
  { name: "no-dof", flags: ["--no-dof"] },
  { name: "no-grass", flags: ["--no-grass"] },
  { name: "no-point-shadows", flags: ["--no-point-shadows"] },
  { name: "no-taa", flags: ["--no-taa"] },
];

function scenarioFlags() {
  if (SCENARIO === "cave") return ["--bench-cave"];
  const m = /^night(\d+)$/.exec(SCENARIO) || ["", "8"];
  return ["--bench-night", m[1] || "8"];
}

function buildMatrix() {
  const runs = [];
  for (const tier of TIERS) {
    runs.push({ name: `${tier}/baseline`, flags: ["--tier", tier] });
    if (ABLATE && tier === TIERS[0]) {
      const list = ONLY.length ? ABLATIONS.filter((a) => ONLY.includes(a.name)) : ABLATIONS;
      for (const a of list) runs.push({ name: `${tier}/${a.name}`, flags: ["--tier", tier, ...a.flags] });
    }
  }
  return runs;
}

function parseReportLine(line, samples) {
  // "Metal · 640×360 · 59.8 scene fps"
  let m = /Metal · (\d+)×(\d+) · ([\d.]+) scene fps/.exec(line);
  if (m) {
    samples.push({ fps: parseFloat(m[3]), w: +m[1], h: +m[2], order: samples.length });
    return;
  }
  const cur = samples[samples.length - 1];
  if (!cur) return;
  // "P95 JS build 1.23 · upload 0.45 · GPU 6.78 ms"
  m = /P95 JS build ([\d.]+)(?: \([^)]*\))? · upload ([\d.]+) · GPU ([\d.]+) ms/.exec(line);
  if (m) {
    cur.jsP95 = parseFloat(m[1]);
    cur.uploadP95 = parseFloat(m[2]);
    cur.gpuP95 = parseFloat(m[3]);
    return;
  }
  // "GPU passes (ms/frame): scene 4.12 · bloom 0.31 · ..."
  m = /GPU passes \(ms\/frame\): (.*)/.exec(line);
  if (m) {
    cur.passes = {};
    for (const cell of m[1].split("·")) {
      const pm = /^\s*(.+?)\s+([\d.]+)\s*$/.exec(cell);
      if (pm) cur.passes[pm[1]] = parseFloat(pm[2]);
    }
  }
}

function summarize(samples) {
  const steady = samples.filter((s) => s.order * 1 >= WARMUP && s.fps != null);
  const use = steady.length ? steady : samples;
  const med = (vs) => {
    const o = vs.filter((v) => v != null).sort((a, b) => a - b);
    return o.length ? o[Math.floor(o.length / 2)] : 0;
  };
  const passMeans = {};
  const passCounts = {};
  for (const s of use) {
    for (const [k, v] of Object.entries(s.passes || {})) {
      passMeans[k] = (passMeans[k] || 0) + v;
      passCounts[k] = (passCounts[k] || 0) + 1;
    }
  }
  for (const k of Object.keys(passMeans)) passMeans[k] /= passCounts[k];
  return {
    n: use.length,
    fps: med(use.map((s) => s.fps)),
    jsP95: med(use.map((s) => s.jsP95)),
    uploadP95: med(use.map((s) => s.uploadP95)),
    gpuP95: med(use.map((s) => s.gpuP95)),
    passes: passMeans,
  };
}

function runOne(run) {
  return new Promise((resolve) => {
    const benchFlags = FULL ? [...scenarioFlags(), "--bench-exit"] : scenarioFlags();
    const childArgs = [
      "--script", GAME_JS,
      "--audio-dir", AUDIO_DIR,
      "--perf-log", "--gpu-timers",
      ...benchFlags, ...run.flags, ...EXTRA,
    ];
    const log = [];
    const samples = [];
    let benchText = "";
    const child = spawn(OUT_BIN, childArgs, { stdio: ["ignore", "pipe", "pipe"] });
    let done = false;
    const finish = (why) => {
      if (done) return;
      done = true;
      try { child.kill("SIGTERM"); } catch { /* already out */ }
      setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* noop */ } }, 2000);
      resolve({ run, log: log.join("\n"), samples, benchText, why });
    };
    const onData = (d) => {
      for (const line of String(d).split("\n")) {
        if (!line.trim()) continue;
        log.push(line.length > 2000 ? line.slice(0, 2000) : line);
        parseReportLine(line, samples);
        if (/^BENCH /.test(line)) benchText = line;
        else if (benchText && /^\s*(\[|CPU|JS|\(bench|Slowest)/.test(line)) benchText += "\n" + line;
        if (FULL && /Slowest frame/.test(line)) setTimeout(() => finish("bench-done"), 1500);
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", () => finish("exit"));
    child.on("error", (e) => { log.push(`spawn error: ${e.message}`); finish("error"); });
    if (!FULL) setTimeout(() => finish("timeout"), DURATION * 1000);
    else setTimeout(() => finish("timeout"), Math.max(DURATION, 420) * 1000);
  });
}

async function main() {
  if (process.platform !== "darwin") {
    console.error("[bench-tv] macOS is required.");
    process.exit(1);
  }
  const matrix = buildMatrix();
  if (LIST_ONLY) {
    console.log(`Scenario: ${SCENARIO}  duration: ${FULL ? "full-bench" : DURATION + "s/run"}  warmup: ${WARMUP}s`);
    for (const r of matrix) console.log(`  ${r.name}: ${["--perf-log", "--gpu-timers", ...scenarioFlags(), ...r.flags].join(" ")}`);
    console.log(`\n${matrix.length} run(s) ≈ ${FULL ? "3-6 min each (full bench)" : `${matrix.length * DURATION}s wall-clock`} + build.`);
    return;
  }
  if (DO_BUILD) {
    console.log("[bench-tv] ensuring prototype is built...");
    execFileSync(process.execPath, [path.join(ROOT, "scripts/run-little-fire-tv.js"), "--build-only"], { stdio: "inherit" });
  }
  if (!fs.existsSync(OUT_BIN)) {
    console.error(`[bench-tv] binary missing: ${OUT_BIN}`);
    process.exit(1);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const rows = [];
  for (const run of matrix) {
    console.log(`\n[bench-tv] ${run.name} (${FULL ? "until BENCH summary" : DURATION + "s"}) ...`);
    // eslint-disable-next-line no-await-in-loop
    const res = await runOne(run);
    const sum = summarize(res.samples);
    rows.push({ run: run.name, ...sum });
    const base = run.name.replace(/\//g, "_");
    fs.writeFileSync(path.join(OUT_DIR, `${base}.log`), res.log + "\n" + (res.benchText ? "\n" + res.benchText + "\n" : ""));
    console.log(`  fps≈${sum.fps.toFixed(1)} gpuP95≈${sum.gpuP95.toFixed(2)}ms jsP95≈${sum.jsP95.toFixed(2)}ms (${sum.n} samples, ${res.why})`);
  }
  // Markdown summary with per-pass columns for the union of observed passes.
  const passNames = [...new Set(rows.flatMap((r) => Object.keys(r.passes)))].sort((a, b) =>
    (rows[0].passes[b] || 0) - (rows[0].passes[a] || 0));
  let md = `# Little Fire TV bench — ${SCENARIO} — ${new Date().toISOString()}\n\n`;
  md += `Mode: ${FULL ? "full bench to BENCH summary" : `sample ${DURATION}s/run, first ${WARMUP}s warmup`} · tiers: ${TIERS.join(", ")}${ABLATE ? " · ablate on " + TIERS[0] : ""}\n\n`;
  md += `| config | samples | fps | GPU p95 | JS p95 |` + passNames.map((p) => ` ${p} |`).join("") + "\n";
  md += `|---|---:|---:|---:|---:|` + passNames.map(() => "---:|").join("") + "\n";
  for (const r of rows) {
    md += `| ${r.run} | ${r.n} | ${r.fps.toFixed(1)} | ${r.gpuP95.toFixed(2)} | ${r.jsP95.toFixed(2)} |` +
      passNames.map((p) => ` ${(r.passes[p] ?? 0).toFixed(2)} |`).join("") + "\n";
  }
  if (rows.length > 1) {
    const b = rows[0];
    md += `\nDelta vs ${b.run} (GPU p95 ms):\n\n| config | ΔGPU | ΔJS |\n|---|---:|---:|\n`;
    for (const r of rows.slice(1)) {
      md += `| ${r.run} | ${(r.gpuP95 - b.gpuP95 >= 0 ? "+" : "") + (r.gpuP95 - b.gpuP95).toFixed(2)} | ${(r.jsP95 - b.jsP95 >= 0 ? "+" : "") + (r.jsP95 - b.jsP95).toFixed(2)} |\n`;
    }
  }
  md += `\nPer-run logs sit beside this file. Re-run with \`--full\` for BENCH phase summaries.\n`;
  fs.writeFileSync(path.join(OUT_DIR, "summary.md"), md);
  console.log(`\n[bench-tv] wrote ${OUT_DIR}/summary.md`);
}

main().catch((e) => { console.error(e); process.exit(1); });
