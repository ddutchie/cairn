#!/usr/bin/env node
"use strict";

/**
 * Automated iOS device benchmark + Instruments (`xctrace`) runner for Little Fire
 * via the standalone CairnEDR prototype.
 *
 * Builds & installs CairnEDR for a connected physical iPhone (e.g. iPhone Duo),
 * captures per-second Metal telemetry + GPU pass timings, and optionally records
 * a `Game Performance` xctrace (GPU performance/clock state, thermal state,
 * compositor FPS, CPU%, and `.pointsOfInterest` signposts).
 *
 * Usage:
 *   node scripts/bench-little-fire-ios.mjs
 *   node scripts/bench-little-fire-ios.mjs --scenario cave-bench --60 --duration 20 --trace
 *   node scripts/bench-little-fire-ios.mjs --scenario cave --crisp 4 --60 --no-build --trace
 *   node scripts/bench-little-fire-ios.mjs --device <UDID> --scenario night8 --120
 *
 * Output: tmp/little-fire-ios-bench/<timestamp>/summary.md + console.log (+ game-performance.trace)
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

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.findIndex((a) => a === name || a.startsWith(name + "="));
  if (i < 0) return def;
  const a = args[i];
  return a.includes("=") ? a.slice(name.length + 1) : args[i + 1] ?? def;
};
const has = (name) => args.includes(name);

if (has("--help") || has("-h")) {
  console.log(`Usage: node scripts/bench-little-fire-ios.mjs [options]
  --scenario <cave-bench|cave|night8>  Scenario to run (default: cave-bench)
  --60 | --120                         Frame rate cap (default: --60)
  --crisp <1|2|3|4>                    Crisp multiplier (default: 3, TAAU 67%)
  --duration <sec>                     Console telemetry capture duration (default: 20)
  --trace                              Also record a Game Performance xctrace
  --trace-duration <sec>               xctrace recording length (default: 10)
  --device <UDID>                      Physical device UDID (auto-detected if omitted)
  --team <ID>                          Apple Development Team ID (read from Cairn.xcodeproj)
  --no-build                           Skip NativeGame.js + xcodebuild + install
  --label <name>                       Optional label for summary header (e.g. closed, unfolded)
  --out <dir>                          Output directory`);
  process.exit(0);
}

const SCENARIO = opt("--scenario", "cave-bench");
const RATE_FLAG = has("--120") ? null : "--60";
const CRISP = opt("--crisp", "");
const DURATION = parseInt(opt("--duration", "20"), 10);
const DO_TRACE = has("--trace");
const TRACE_DURATION = parseInt(opt("--trace-duration", "10"), 10);
const DO_BUILD = !has("--no-build");
const LABEL = opt("--label", "");
const OUT_DIR = opt(
  "--out",
  path.join(ROOT, "tmp", "little-fire-ios-bench", new Date().toISOString().replace(/[:.]/g, "-")),
);
const BUNDLE_ID = "dev.cairn.edr-prototype";
const DERIVED_DATA = path.join(os.tmpdir(), "cairn-edr-device-dd");

function detectDevice() {
  const explicit = opt("--device", "");
  if (explicit) return { udid: explicit, name: explicit };
  const out = execFileSync("xcrun", ["devicectl", "list", "devices"], { encoding: "utf8" });
  for (const line of out.split(/\r?\n/)) {
    if (!/\bphysical\b/.test(line) || !/\bconnected\b/.test(line)) continue;
    if (/Apple TV|Apple Watch/i.test(line)) continue;
    const m = line.match(/([0-9A-F]{8}-[0-9A-F]{16}|[0-9a-f]{40})\s+\(UDID\)/i);
    if (m) {
      const name = line.slice(0, line.indexOf(m[1])).trim().replace(/\s{2,}.*$/, "");
      return { udid: m[1], name };
    }
  }
  throw new Error("No connected physical iPhone found via `xcrun devicectl list devices`. Pass --device <UDID>.");
}

function detectTeam() {
  const explicit = opt("--team", "");
  if (explicit) return explicit;
  const pbx = path.join(ROOT, "mobile/ios/Cairn.xcodeproj/project.pbxproj");
  if (fs.existsSync(pbx)) {
    const m = fs.readFileSync(pbx, "utf8").match(/DEVELOPMENT_TEAM = ([A-Z0-9]+);/);
    if (m) return m[1];
  }
  throw new Error("Could not detect DEVELOPMENT_TEAM. Pass --team <ID>.");
}

function findCocoaPodsGemHome() {
  const cellar = "/opt/homebrew/Cellar/cocoapods";
  if (!fs.existsSync(cellar)) return process.env.GEM_HOME || "";
  const versions = fs.readdirSync(cellar).sort().reverse();
  for (const v of versions) {
    const libexec = path.join(cellar, v, "libexec");
    if (fs.existsSync(libexec)) return libexec;
  }
  return process.env.GEM_HOME || "";
}

function scenarioFlags() {
  const flags = ["--metal", "--fullscreen", "--gpu-timers", "--perf-log", "--muted"];
  if (SCENARIO === "cave-bench") flags.push("--bench-cave");
  else if (SCENARIO === "cave") flags.push("--cave");
  else {
    const m = /^night(\d+)$/.exec(SCENARIO);
    flags.push("--bench-night", m ? m[1] : "8");
  }
  if (RATE_FLAG) flags.push(RATE_FLAG);
  if (CRISP) flags.push("--crisp", CRISP);
  return flags;
}

function buildAndInstall(device, team) {
  console.log("[1/3] Rebuilding NativeGame.js...");
  execFileSync("node", [path.join(ROOT, "mobile/scripts/gen-native-arcade.js")], { stdio: "inherit", cwd: ROOT });

  console.log("[2/3] Generating CairnEDR.xcodeproj & building Release...");
  const gemHome = findCocoaPodsGemHome();
  const projPath = execFileSync("ruby", [path.join(ROOT, "mobile/prototypes/edr/make-project.rb")], {
    encoding: "utf8",
    cwd: ROOT,
    env: { ...process.env, ...(gemHome ? { GEM_HOME: gemHome } : {}) },
  }).trim();

  execFileSync(
    "xcodebuild",
    [
      "-project", projPath,
      "-scheme", "CairnEDR",
      "-configuration", "Release",
      "-destination", `id=${device.udid}`,
      "-derivedDataPath", DERIVED_DATA,
      `DEVELOPMENT_TEAM=${team}`,
      "-allowProvisioningUpdates",
      "build",
    ],
    { stdio: "inherit" },
  );

  console.log(`[3/3] Installing CairnEDR on ${device.name} (${device.udid})...`);
  const appPath = path.join(DERIVED_DATA, "Build/Products/Release-iphoneos/CairnEDR.app");
  execFileSync("xcrun", ["devicectl", "device", "install", "app", "--device", device.udid, appPath], {
    stdio: "inherit",
  });
}

function runConsoleCapture(device, flags, durationSec, logPath) {
  return new Promise((resolve, reject) => {
    console.log(`[bench] Launching ${BUNDLE_ID} (${flags.join(" ")}) for ${durationSec}s...`);
    const out = fs.createWriteStream(logPath);
    const child = spawn(
      "xcrun",
      ["devicectl", "device", "process", "launch", "--console", "--terminate-existing", "--device", device.udid, BUNDLE_ID, ...flags],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    child.stdout.pipe(out);
    child.stderr.pipe(out);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGINT");
      setTimeout(() => child.kill("SIGKILL"), 2000).unref();
    }, durationSec * 1000);
    child.on("error", (err) => {
      clearTimeout(timer);
      out.end();
      reject(err);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      out.end(() => {
        if (!timedOut && (code !== 0 || signal !== null)) {
          reject(new Error(`devicectl console capture exited prematurely (code=${code}, signal=${signal}); see ${logPath}`));
          return;
        }
        resolve();
      });
    });
  });
}

function parseConsoleLog(logPath) {
  const txt = fs.readFileSync(logPath, "utf8");
  const resMatch = txt.match(/Metal · (\d+×\d+)/);
  const taauMatch = txt.match(/(TAAU [^·]+|TAA [^·]+)/);
  const rawBlocks = txt.split(/Metal · \d+×\d+ · /).slice(1);
  // In cave-bench, focus on cave windows once entered; otherwise use all steady windows after the first.
  const caveBlocks = rawBlocks.filter((b) => b.includes("Terrain buffers 0 ·"));
  const blocks = SCENARIO.startsWith("cave") && caveBlocks.length > 0 ? caveBlocks : rawBlocks.slice(1);

  const pick = (re, idx = 1, toNum = parseFloat) =>
    blocks.map((b) => b.match(re)).filter(Boolean).map((m) => toNum(m[idx]));
  const avg = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
  const sum = (a) => a.reduce((s, v) => s + v, 0);
  const max = (a) => (a.length ? Math.max(...a) : 0);
  const min = (a) => (a.length ? Math.min(...a) : 0);

  const fps = pick(/([\d.]+) scene fps/);
  const js = pick(/P95 JS build ([\d.]+)/);
  const invoke = pick(/invoke ([\d.]+)/);
  const convert = pick(/convert ([\d.]+)/);
  const gpu = pick(/GPU ([\d.]+) ms/);
  const missed = pick(/(\d+) refreshes missed/, 1, (s) => parseInt(s, 10));
  const snr = pick(/script not ready (\d+)/, 1, (s) => parseInt(s, 10));
  const mtl = pick(/main thread late (\d+) ticks/, 1, (s) => parseInt(s, 10));
  const simM = pick(/Mean ms: sim ([\d.]+)/);
  const propsM = pick(/props ([\d.]+) · actors/);
  const hudM = pick(/HUD ([\d.]+) · blit/);
  const peakSim = pick(/Slowest JS frame [\d.]+ ms · sim ([\d.]+)/);
  const inst = pick(/Ray tracing (\d+) instances/, 1, (s) => parseInt(s, 10));

  // Aggregate per-pass GPU timings if present
  const passTotals = new Map();
  let passSamples = 0;
  for (const b of blocks) {
    const pm = b.match(/GPU passes \(ms\/frame\): ([^\r\n]+)/);
    if (!pm) continue;
    passSamples++;
    for (const part of pm[1].split("·")) {
      const kv = part.trim().match(/^(.+?)\s+([\d.]+)$/);
      if (kv) passTotals.set(kv[1], (passTotals.get(kv[1]) || 0) + parseFloat(kv[2]));
    }
  }
  const gpuPasses = [...passTotals.entries()]
    .map(([k, v]) => [k, v / Math.max(1, passSamples)])
    .sort((a, b) => b[1] - a[1]);

  return {
    resolution: resMatch ? resMatch[1] : "unknown",
    taau: taauMatch ? taauMatch[1].trim() : "unknown",
    windows: blocks.length,
    fpsMean: avg(fps),
    fpsMin: min(fps),
    missedPerSec: avg(missed),
    missedTotal: sum(missed),
    scriptNotReady: sum(snr),
    mainLate: sum(mtl),
    jsP95Mean: avg(js),
    invokeP95Mean: avg(invoke),
    convertP95Mean: avg(convert),
    gpuP95Mean: avg(gpu),
    gpuP95Max: max(gpu),
    simMean: avg(simM),
    simPeakMax: max(peakSim),
    propsMean: avg(propsM),
    hudMean: avg(hudM),
    instancesAvg: avg(inst),
    instancesMax: max(inst),
    gpuPasses,
  };
}

function runXctrace(device, flags, traceSec, outDir) {
  const tracePath = path.join(outDir, "game-performance.trace");
  console.log(`[xctrace] Recording ${traceSec}s Game Performance trace on ${device.name}...`);
  execFileSync(
    "xcrun",
    [
      "xctrace", "record",
      "--template", "Game Performance",
      "--device", device.udid,
      "--time-limit", `${traceSec}s`,
      "--output", tracePath,
      "--launch", "--", BUNDLE_ID, ...flags,
    ],
    { stdio: "inherit" },
  );

  const exportTable = (schema, file) => {
    const xmlPath = path.join(outDir, file);
    execFileSync(
      "xcrun",
      [
        "xctrace", "export",
        "--input", tracePath,
        "--xpath", `/trace-toc/run[@number="1"]/data/table[@schema="${schema}"]`,
        "--output", xmlPath,
      ],
      { stdio: "ignore" },
    );
    return xmlPath;
  };

  const gpuXml = exportTable("gpu-performance-state-intervals", "gpu-state.xml");
  const thermalXml = exportTable("device-thermal-state-intervals", "thermal.xml");
  const fpsXml = exportTable("displayed-surfaces-per-second", "fps.xml");
  const cpuXml = exportTable("ProcessCPUUsage", "cpu-proc.xml");
  const spXml = exportTable("OSSignpostIntervals", "signposts.xml");

  const py = `
import xml.etree.ElementTree as ET, collections, json, sys
def rows(p):
    root = ET.parse(p).getroot()
    id_map = {el.attrib["id"]: (el.attrib.get("fmt") or (el.text or "").strip()) for el in root.iter() if "id" in el.attrib}
    out = []
    for r in root.findall(".//row"):
        d = {}
        for c in r:
            d[c.tag] = id_map.get(c.attrib["ref"], c.attrib["ref"]) if "ref" in c.attrib else (c.attrib.get("fmt") or (c.text or "").strip())
        out.append(d)
    return out
gpu = dict(collections.Counter(r.get("gpu-performance-state") for r in rows(sys.argv[1])))
thermal = dict(collections.Counter(r.get("thermal-state") for r in rows(sys.argv[2])))
fps = [r.get("narrative") for r in rows(sys.argv[3])]
cp = sorted(float(r["system-cpu-percent"].rstrip("%")) for r in rows(sys.argv[4]) if "system-cpu-percent" in r)
sp = dict(collections.Counter(r.get("name") or r.get("signpost-name") for r in rows(sys.argv[5])))
print(json.dumps({
    "gpuStates": gpu,
    "thermalStates": thermal,
    "compositorFps": fps,
    "cpuMean": round(sum(cp)/len(cp), 1) if cp else 0,
    "cpuP50": round(cp[len(cp)//2], 1) if cp else 0,
    "cpuP95": round(cp[int(len(cp)*0.95)], 1) if cp else 0,
    "cpuMax": round(max(cp), 1) if cp else 0,
    "signposts": sp,
}))
`;
  const raw = execFileSync("python3", ["-c", py, gpuXml, thermalXml, fpsXml, cpuXml, spXml], { encoding: "utf8" });
  return { tracePath, ...JSON.parse(raw) };
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const device = detectDevice();
  const flags = scenarioFlags();

  if (DO_BUILD) {
    const team = detectTeam();
    buildAndInstall(device, team);
  }

  const logPath = path.join(OUT_DIR, "console.log");
  await runConsoleCapture(device, flags, DURATION, logPath);
  const stats = parseConsoleLog(logPath);
  if (stats.windows === 0) {
    throw new Error(`No usable telemetry windows captured in ${logPath}`);
  }

  let trace = null;
  if (DO_TRACE) {
    trace = runXctrace(device, flags, TRACE_DURATION, OUT_DIR);
  }

  const lines = [
    `# Little Fire iOS Benchmark${LABEL ? ` (${LABEL})` : ""}`,
    "",
    `- **Device:** ${device.name} (\`${device.udid}\`)`,
    `- **Scenario:** \`${SCENARIO}\` · \`${flags.join(" ")}\``,
    `- **Resolution / Mode:** \`${stats.resolution}\` · ${stats.taau} · ${stats.windows} windows`,
    "",
    "## Telemetry Summary",
    "",
    "| Metric | Value |",
    "| --- | --- |",
    `| Scene FPS (mean / min) | ${stats.fpsMean.toFixed(2)} / ${stats.fpsMin.toFixed(1)} fps |`,
    `| Missed refreshes | ${stats.missedPerSec.toFixed(2)}/s (total ${stats.missedTotal}: scriptNotReady ${stats.scriptNotReady}, mainLate ${stats.mainLate}) |`,
    `| JS Build P95 (invoke / convert) | ${stats.jsP95Mean.toFixed(2)} ms (${stats.invokeP95Mean.toFixed(2)} / ${stats.convertP95Mean.toFixed(2)} ms) |`,
    `| GPU P95 (mean / max) | ${stats.gpuP95Mean.toFixed(2)} / ${stats.gpuP95Max.toFixed(2)} ms |`,
    `| Sim (mean / peak max) | ${stats.simMean.toFixed(2)} / ${stats.simPeakMax.toFixed(2)} ms |`,
    `| Props / HUD (mean) | ${stats.propsMean.toFixed(2)} / ${stats.hudMean.toFixed(2)} ms |`,
    `| RT instances (avg / max) | ${stats.instancesAvg.toFixed(0)} / ${stats.instancesMax} |`,
  ];

  if (stats.gpuPasses.length) {
    lines.push("", "## GPU Passes (mean ms/frame)", "", stats.gpuPasses.map(([k, v]) => `- \`${k}\`: ${v.toFixed(2)} ms`).join("\n"));
  }

  if (trace) {
    lines.push(
      "",
      "## Instruments (`Game Performance` xctrace)",
      "",
      `- **GPU Performance State:** \`${JSON.stringify(trace.gpuStates)}\``,
      `- **Thermal State:** \`${JSON.stringify(trace.thermalStates)}\``,
      `- **Compositor FPS:** ${trace.compositorFps.join(" · ")}`,
      `- **Process CPU% (100% = 1 core):** mean ${trace.cpuMean}% · p50 ${trace.cpuP50}% · p95 ${trace.cpuP95}% · max ${trace.cpuMax}%`,
      `- **Signposts:** \`${JSON.stringify(trace.signposts)}\``,
      `- **Trace file:** \`${trace.tracePath}\``,
    );
  }

  const md = lines.join("\n") + "\n";
  const summaryPath = path.join(OUT_DIR, "summary.md");
  fs.writeFileSync(summaryPath, md);
  console.log("\n" + md);
  console.log(`Saved summary to ${summaryPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
