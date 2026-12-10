#!/usr/bin/env node
/**
 * Hash-gated build-time audio baker for A Little Fire (macOS & Apple TV).
 *
 * Computes a SHA-256 fingerprint of all procedural music & soundscape sources.
 * When unchanged, exits immediately (~15 ms). When changed (or `--force`),
 * renders all 14 stereo 44.1 kHz Nordic music tracks, 7 stingers, and 17 stereo
 * ambience beds via Node + encodes them to `.m4a` (AAC) with Apple `afconvert`
 * into `prototypes/little-fire-tv/AudioAssets/`.
 *
 * Usage:
 *   node scripts/bake-little-fire-audio.mjs
 *   node scripts/bake-little-fire-audio.mjs --force
 */
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "..");
const OUT_DIR = path.join(ROOT, "prototypes/little-fire-tv/AudioAssets");
const MANIFEST = path.join(OUT_DIR, "manifest.json");
const force = process.argv.includes("--force");

const SOURCE_FILES = [
  "shared/arcade/pixel/music-synth.ts",
  "shared/arcade/little-fire/music.ts",
  "shared/arcade/pixel/ambience.ts",
  "shared/arcade/pixel/loudness.ts",
  "shared/arcade/pixel/synth.ts",
  "scripts/audio-bake/render-all.ts",
  "scripts/bake-little-fire-audio.mjs",
];

function computeHash() {
  const h = crypto.createHash("sha256");
  for (const rel of SOURCE_FILES) {
    h.update(rel);
    h.update(fs.readFileSync(path.join(ROOT, rel)));
  }
  return h.digest("hex").slice(0, 12);
}

const version = computeHash();

if (!force && fs.existsSync(MANIFEST)) {
  try {
    const prev = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
    if (prev.version === version && prev.files?.every((f) => fs.existsSync(path.join(OUT_DIR, f)))) {
      console.log(`[audio-bake] up to date (${version}, ${prev.files.length} assets)`);
      process.exit(0);
    }
  } catch {
    // Corrupt manifest — rebuild
  }
}

if (process.platform !== "darwin") {
  console.warn("[audio-bake] skipping afconvert bake on non-macOS host");
  process.exit(0);
}

console.log(`[audio-bake] baking Nordic audio assets (version ${version})...`);
const bundlePath = path.join(ROOT, "node_modules/.cache/audio-bake.mjs");
fs.mkdirSync(path.dirname(bundlePath), { recursive: true });
// The root install has esbuild; on EAS only mobile/ is installed.
const esbuild = ["node_modules/.bin/esbuild", "mobile/node_modules/.bin/esbuild"]
  .map((rel) => path.join(ROOT, rel))
  .find((file) => fs.existsSync(file));
if (!esbuild) throw new Error("[audio-bake] esbuild is not installed");
execFileSync(
  esbuild,
  [
    path.join(ROOT, "scripts/audio-bake/render-all.ts"),
    "--bundle",
    "--platform=node",
    "--format=esm",
    "--log-level=warning",
    `--outfile=${bundlePath}`,
  ],
  { stdio: "inherit" },
);

const tmpWavDir = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-audio-bake-"));
try {
  execFileSync(process.execPath, [bundlePath, tmpWavDir], { stdio: "inherit" });

  // Clean and recreate output subdirectories.
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  for (const sub of ["music", "stingers", "ambience"]) {
    fs.mkdirSync(path.join(OUT_DIR, sub), { recursive: true });
  }

  const encodedFiles = [];
  let totalBytes = 0;

  const encodeDir = (sub, bitrate) => {
    const srcDir = path.join(tmpWavDir, sub);
    for (const file of fs.readdirSync(srcDir).sort()) {
      if (!file.endsWith(".wav")) continue;
      const base = file.slice(0, -4);
      const src = path.join(srcDir, file);
      const relOut = path.join(sub, `${base}.m4a`);
      const dst = path.join(OUT_DIR, relOut);
      execFileSync("afconvert", ["-f", "m4af", "-d", "aac", "-b", String(bitrate), src, dst]);
      totalBytes += fs.statSync(dst).size;
      encodedFiles.push(relOut);
    }
  };

  encodeDir("music", 128000);
  encodeDir("stingers", 128000);
  encodeDir("ambience", 96000);

  fs.writeFileSync(
    MANIFEST,
    JSON.stringify({ version, format: "m4a", rate: 44100, files: encodedFiles }, null, 2) + "\n",
  );
  console.log(
    `[audio-bake] wrote ${encodedFiles.length} assets to prototypes/little-fire-tv/AudioAssets/ ` +
      `(${(totalBytes / 1024 / 1024).toFixed(2)} MB total, version ${version})`,
  );
} finally {
  fs.rmSync(tmpWavDir, { recursive: true, force: true });
}
