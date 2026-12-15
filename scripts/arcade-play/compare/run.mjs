// From the repo root: node scripts/arcade-play/compare/run.mjs [title|day|dusk|night|river|hearth|coals] [extra ticks] [--record|--check]
// --record writes the observed meanAbs per scene to baselines.json; --check
// fails when a scene regresses past its baseline plus tolerance.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildSync } from "esbuild";
import { chromium } from "playwright";

const argv = process.argv.slice(2);
const record = argv.includes("--record");
const check = argv.includes("--check");
if (record && check) throw new Error("Use either --record or --check");
const [scene, ticks = "0"] = argv.filter(a => !a.startsWith("--"));
const captureWeather = process.env.CAPTURE_WEATHER;
if (captureWeather && (!["clear", "breeze", "mist", "ash", "squall", "storm", "snow", "blizzard"].includes(captureWeather) || scene === "title")) {
  throw new Error("Use a Little Fire weather preset in a gameplay scene");
}
const scenes = scene ? [scene] : [...(captureWeather ? [] : ["title"]), "day", "dusk", "night", "river"];
if (scenes.some(s => !["title", "day", "dusk", "night", "river", "hearth", "coals"].includes(s)) || !/^\d{1,4}$/.test(ticks)) {
  throw new Error("Expected title, day, dusk, night, river, hearth or coals and 0–9999 extra ticks");
}
const ios = "mobile/modules/native-arcade/ios";
const here = "scripts/arcade-play/compare";
// Mist eases 2% toward its target per draw. Let forced weather settle to within 3%.
const frames = captureWeather ? 180 : 40;
const scale = process.env.CAPTURE_SCALE === "4" ? 4 : 2;
const grain = process.env.CAPTURE_GRAIN === "1";
const quality = process.env.CAPTURE_QUALITY || "high";
if (!["low", "balanced", "high"].includes(quality)) throw new Error("Unknown CAPTURE_QUALITY");
const out = resolve(process.env.CAPTURE_DIR || `tmp/little-fire-sheets/parity/${quality}-${scale}x${grain ? "-grain" : ""}`);
mkdirSync(out, { recursive: true });
// Expected meanAbs per scene at the settings below. A scene with no entry
// fails --check: run with --record after a deliberate visual change.
// Known systematic deltas: Metal-only u[7].w branches (river-quad
// reconstruction in surfaceRiver, squared sunTransmission, finer grain) have
// no WebGL counterpart, so the river scene in particular never reaches zero.
const baselinesPath = join(here, "baselines.json");
const baselineSettings = { frames, scale, grain, quality };
const baselines = existsSync(baselinesPath) ? JSON.parse(readFileSync(baselinesPath, "utf8")) : { settings: baselineSettings, scenes: {} };
const settingsMatch = ["frames", "scale", "grain", "quality"].every(k => baselines.settings?.[k] === baselineSettings[k]);
if (check && !settingsMatch) {
  throw new Error(`--check settings differ from baselines.json ${JSON.stringify(baselines.settings)}; record a matching set first`);
}
const dir = mkdtempSync(join(tmpdir(), "fire-compare-"));
const runner = join(dir, "capture");
let browser;
try {
  execFileSync("node", ["mobile/scripts/gen-native-arcade.js", "--check"], { stdio: "inherit" });
  execFileSync("swiftc", [...["RayScene", "GPUTimers", "GameScript", "GameShaders", "GameView"].map(n => ios + "/Native" + n + ".swift"),
    here + "/main.swift", "-o", runner], { stdio: "inherit" });
  const web = buildSync({ entryPoints: [here + "/web.ts"], bundle: true, write: false, globalName: "fire",
    alias: { "@app": resolve("src"), "@cairn/shared": resolve("shared") } }).outputFiles[0].text;
  browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal"] });
  for (const captureScene of scenes) {
    const spec = { id: "little-fire", captureScene, captureWeather, captureTicks: Number(ticks), width: 233, height: 339,
      inputMode: "touch", best: 0, data: { projects: [] }, hud: { top: 0, bottom: 0, left: 0, right: 0,
        topLeft: 0, topRight: 0, bottomLeft: 0, bottomRight: 0 },
      fx: { crisp: scale, res3d: "full", upscale: false, taa: true, quality, grain } };
    const sceneKey = [captureWeather, captureScene, ticks].filter(x => x && x !== "0").join("-");
    const prefix = join(out, sceneKey);
    const page = await browser.newPage();
    await page.addScriptTag({ content: web });
    const { png, ...info } = await page.evaluate(([spec, frames]) => window.fire.capture(spec, frames), [spec, frames]);
    writeFileSync(prefix + "-web.png", Buffer.from(png.split(",")[1], "base64"));
    const metal = prefix + "-metal.png";
    const log = execFileSync(runner, [metal, ios + "/NativeGame.js", JSON.stringify(spec), "--capture", String(frames),
      "--quality", quality, "--crisp", String(scale)], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
    const state = JSON.parse(log.match(/Capture state (.*)/)?.[1] ?? "null");
    if (!state || state.tick !== info.tick || state.seed !== info.seed || state.phase !== info.phase ||
        state.weather !== info.weather || (captureWeather && state.weather !== captureWeather) ||
        info.camera.some((v, i) => !(Math.abs(v - state.camera[i]) < 1e-4))) {
      throw new Error("Capture mismatch " + JSON.stringify({ web: info, metal: state }));
    }
    const data = readFileSync(metal);
    if (info.width !== spec.width * scale || info.height !== spec.height * scale) {
      throw new Error(`Web capture dimensions differ (got ${info.width}x${info.height})`);
    }
    if (data.length < 24 || data.readUInt32BE(16) !== info.width || data.readUInt32BE(20) !== info.height) {
      throw new Error(`Capture dimensions differ (metal bytes: ${data.length})`);
    }
    const { pair, diff } = await page.evaluate(([a, b]) => window.fire.compare(a, b),
      [png, "data:image/png;base64," + data.toString("base64")]);
    await page.close();
    writeFileSync(prefix + "-pair.png", Buffer.from(pair.split(",")[1], "base64"));
    writeFileSync(prefix + ".json", JSON.stringify({ spec, frames, web: info, metal: state, diff }, null, 2));
    const meanAbs = Math.round(diff.meanAbs * 100) / 100;
    if (record) baselines.scenes[sceneKey] = { meanAbs };
    if (check) {
      const baseline = baselines.scenes[sceneKey]?.meanAbs;
      if (baseline === undefined) throw new Error(`No baseline for ${sceneKey}; run with --record first`);
      const allowed = baseline + Math.max(0.5, baseline * 0.1);
      console.log(prefix, info.tick, info.phase, "camera matched, mean RGB error", meanAbs.toFixed(2), `(baseline ${baseline.toFixed(2)}, allowed ${allowed.toFixed(2)})`);
      if (meanAbs > allowed) throw new Error(`Parity regression in ${sceneKey}: ${meanAbs.toFixed(2)} > ${allowed.toFixed(2)}`);
    } else {
      console.log(prefix, info.tick, info.phase, "camera matched, mean RGB error", meanAbs.toFixed(2));
    }
  }
  if (record) {
    baselines.settings = baselineSettings;
    writeFileSync(baselinesPath, JSON.stringify(baselines, null, 2) + "\n");
    console.log(`Recorded baselines for ${scenes.join(", ")} in ${baselinesPath}`);
  }
} finally {
  await browser?.close();
  rmSync(dir, { recursive: true, force: true });
}
