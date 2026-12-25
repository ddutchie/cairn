// Screenshots of A Little Fire from the shipping Metal view on this Mac, ray tracing included.
// From the repo root: node scripts/arcade-play/compare/metal.mjs <out dir> "<name> <scene> [launch flags]" …
//   e.g. … tmp/shots "wet night --wet-ground" "fall day --realm niflheim@F" "cave day --cave"
// Scenes are setupFireCapture's; the flags are CairnEDR's (`--no-rt` turns ray tracing off).
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const [dir, ...shots] = process.argv.slice(2);
if (!dir || !shots.length) throw new Error('Usage: metal.mjs <out dir> "<name> <scene> [flags]" …');
const out = resolve(dir), ios = "mobile/modules/native-arcade/ios";
mkdirSync(out, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), "fire-metal-")), runner = join(temp, "capture");
try {
  execFileSync("node", ["mobile/scripts/gen-native-arcade.js", "--check"], { stdio: "inherit" });
  execFileSync("swiftc", [...["RayScene", "GPUTimers", "GameScript", "GameShaders", "GameView"].map(n => `${ios}/Native${n}.swift`),
    "scripts/arcade-play/compare/main.swift", "-o", runner], { stdio: "inherit" });
  const none = { top: 0, bottom: 0, left: 0, right: 0, topLeft: 0, topRight: 0, bottomLeft: 0, bottomRight: 0 };
  for (const shot of shots) {
    const [name, captureScene, ...flags] = shot.split(/\s+/);
    const spec = { id: "little-fire", captureScene, captureTicks: 0, width: 233, height: 339, inputMode: "touch", best: 0,
      data: { projects: [] }, hud: none, fx: { crisp: 4, res3d: "full", upscale: false, taa: true, quality: "high", grain: false } };
    try {
      const { stdout } = await promisify(execFile)(runner, [join(out, `${name}.png`), `${ios}/NativeGame.js`, JSON.stringify(spec),
        "--capture", "90", "--quality", "high", "--crisp", "4", ...flags]);
      console.log(name, stdout.match(/Ray tracing: .*/)?.[0] ?? "");
    } catch (error) { console.error(name, "failed", error.code, `${error.stdout ?? ""}${error.stderr ?? ""}`.slice(-400)); process.exitCode = 1; }
  }
} finally { rmSync(temp, { recursive: true, force: true }); }
