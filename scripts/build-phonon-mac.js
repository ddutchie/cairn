#!/usr/bin/env node
"use strict";

/**
 * Builds cairn-phonon, the natural voice helper for Macs with Apple silicon
 * (electron/voice/phonon/main.swift), into electron-native/arm64/cairn-phonon.
 *
 * Phonon's Swift wrapper and its compiled core come from Phonon's own release,
 * the same pinned version the iPhone app uses (mobile/vendor/phonon-tts.podspec),
 * each checked against its SHA-256 and cached in .cache/phonon/<tag>/.
 *
 * Phonon ships no Intel build, so this does nothing for x64 or off macOS; the
 * app then uses Kokoro. Usage: node scripts/build-phonon-mac.js [--arch arm64|x64] [--force]
 */

const { execFileSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const TAG = "v0.8.4"; // PHONON_TAG in shared/voice/phonon.ts
const CORE = {
  url: `https://github.com/gradium-ai/xn-ptts/releases/download/${TAG}/PhononCore.xcframework.zip`,
  sha256: "35967282fa62a821244b09665e09ea2deb9a1994a5cfecd49b7e926c49780dac",
};
const WRAPPER = {
  url: `https://raw.githubusercontent.com/gradium-ai/xn-ptts/${TAG}/ios/PhononTTS/Sources/PhononTTS/Phonon.swift`,
  sha256: "25ff84e310ec66127c9dde5bb3ecb5c0d5bea03ebda0fa3fcd34bf22c6440abc",
};

const args = process.argv.slice(2);
const archIdx = args.indexOf("--arch");
const arch = archIdx >= 0 ? args[archIdx + 1] : process.arch;
const force = args.includes("--force");

if (process.platform !== "darwin" || arch !== "arm64") {
  console.log(`[phonon] skipping: Phonon needs macOS on Apple silicon (here ${process.platform}/${arch})`);
  process.exit(0);
}

const CACHE = path.join(ROOT, ".cache", "phonon", TAG);
const SOURCE = path.join(ROOT, "electron", "voice", "phonon", "main.swift");
const OUT = path.join(ROOT, "electron-native", "arm64", "cairn-phonon");

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function fetchChecked({ url, sha256: want }, dest) {
  if (fs.existsSync(dest) && sha256(dest) === want) return;
  console.log(`[phonon] downloading ${url}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  execFileSync("curl", ["-fsSL", "--retry", "3", "-o", `${dest}.part`, url], { stdio: "inherit" });
  const got = sha256(`${dest}.part`);
  if (got !== want) {
    fs.rmSync(`${dest}.part`, { force: true });
    throw new Error(`[phonon] ${path.basename(url)} didn't match its checksum (got ${got})`);
  }
  fs.renameSync(`${dest}.part`, dest);
}

const coreZip = path.join(CACHE, "PhononCore.xcframework.zip");
const wrapper = path.join(CACHE, "Phonon.swift");
const lib = path.join(CACHE, "PhononCore.xcframework", "macos-arm64");

fetchChecked(CORE, coreZip);
fetchChecked(WRAPPER, wrapper);
if (!fs.existsSync(path.join(lib, "libptts_ffi.a"))) {
  execFileSync("unzip", ["-q", "-o", coreZip, "-d", CACHE], { stdio: "inherit" });
}

const newest = Math.max(...[SOURCE, wrapper, path.join(lib, "libptts_ffi.a")].map((f) => fs.statSync(f).mtimeMs));
if (!force && fs.existsSync(OUT) && fs.statSync(OUT).mtimeMs >= newest) {
  console.log(`[phonon] up to date: ${path.relative(ROOT, OUT)}`);
  process.exit(0);
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
console.log(`[phonon] building ${path.relative(ROOT, OUT)}`);
execFileSync(
  "xcrun",
  [
    "swiftc", "-O",
    "-target", "arm64-apple-macos15.0",
    "-o", OUT,
    wrapper, SOURCE,
    "-I", path.join(lib, "Headers"),
    "-L", lib, "-lptts_ffi",
    "-framework", "CoreML", "-framework", "Accelerate", "-framework", "CoreVideo", "-framework", "AVFoundation",
  ],
  { stdio: "inherit" },
);
// Signed ad hoc so it runs in development; electron-builder re-signs it with the app.
execFileSync("codesign", ["--force", "-s", "-", "-i", "com.cairn.app.phonon", OUT], { stdio: "inherit" });
console.log("[phonon] done");
