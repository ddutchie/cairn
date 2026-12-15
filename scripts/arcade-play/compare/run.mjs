// From the repo root: node scripts/arcade-play/compare/run.mjs [title|day|dusk|night|river|hearth|coals] [extra ticks]
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildSync } from "esbuild";
import { chromium } from "playwright";

const [, , scene, ticks = "0"] = process.argv;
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
    const prefix = join(out, [captureWeather, captureScene, ticks].filter(Boolean).join("-"));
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
    // Inspection-only harness: the log line below is the result. Known systematic
    // deltas: Metal-only u[7].w branches (river-quad reconstruction in
    // surfaceRiver, squared sunTransmission, finer grain) have no WebGL
    // counterpart, so the river scene in particular never reaches zero.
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
    console.log(prefix, info.tick, info.phase, "camera matched, mean RGB error", diff.meanAbs.toFixed(2));
  }
} finally {
  await browser?.close();
  rmSync(dir, { recursive: true, force: true });
}
