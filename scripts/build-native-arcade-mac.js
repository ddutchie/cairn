#!/usr/bin/env node
"use strict";

const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");

if (process.platform !== "darwin") {
  console.log(`[native-arcade-mac] skipping on ${process.platform}`);
  process.exit(0);
}

const args = process.argv.slice(2);
let arch = process.arch;
let force = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--arch" && args[i + 1]) {
    arch = args[++i];
  } else if (args[i] === "--force") {
    force = true;
  }
}

if (arch !== "arm64" && arch !== "x64") {
  console.error(`[native-arcade-mac] unsupported arch: ${arch}`);
  process.exit(1);
}

const swiftArch = arch === "x64" ? "x86_64" : "arm64";
const targetTriple = `${swiftArch}-apple-macosx14.0`;

const SWIFT_SOURCES = [
  path.join(ROOT, "mobile/modules/native-arcade/ios/NativeRayScene.swift"),
  path.join(ROOT, "mobile/modules/native-arcade/ios/NativeGPUTimers.swift"),
  path.join(ROOT, "mobile/modules/native-arcade/ios/NativeGameScript.swift"),
  path.join(ROOT, "mobile/modules/native-arcade/ios/NativeGameView.swift"),
  path.join(ROOT, "electron/native-arcade/MacArcadeBridge.swift"),
];
const C_SOURCE = path.join(ROOT, "electron/native-arcade/addon.c");
const GAME_JS_SRC = path.join(ROOT, "mobile/modules/native-arcade/ios/NativeGame.js");
const OUT_DIR = path.join(ROOT, "electron-native", arch);
const OUT_NODE = path.join(OUT_DIR, "cairn_native_arcade.node");
const GAME_JS_OUT = path.join(ROOT, "electron-native", "NativeGame.js");

function findNodeIncludeDir() {
  const candidates = [
    path.join(path.dirname(process.execPath), "..", "include", "node"),
    "/opt/homebrew/include/node",
    "/usr/local/include/node",
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "node_api.h"))) return dir;
  }
  throw new Error(
    `Could not locate node_api.h (searched: ${candidates.join(", ")})`,
  );
}

function getMacSdkPath() {
  return execFileSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], {
    encoding: "utf8",
  }).trim();
}

function newestMtime(files) {
  let max = 0;
  for (const f of files) {
    const t = fs.statSync(f).mtimeMs;
    if (t > max) max = t;
  }
  return max;
}

function stageGameJs() {
  if (!fs.existsSync(GAME_JS_SRC)) {
    console.log("[native-arcade-mac] NativeGame.js missing — generating...");
    execFileSync(process.execPath, [path.join(ROOT, "mobile/scripts/gen-native-arcade.js")], {
      stdio: "inherit",
    });
  }
  fs.mkdirSync(path.dirname(GAME_JS_OUT), { recursive: true });
  const needCopy =
    force ||
    !fs.existsSync(GAME_JS_OUT) ||
    fs.statSync(GAME_JS_SRC).mtimeMs > fs.statSync(GAME_JS_OUT).mtimeMs;
  if (needCopy) {
    fs.copyFileSync(GAME_JS_SRC, GAME_JS_OUT);
    console.log(`[native-arcade-mac] staged ${path.relative(ROOT, GAME_JS_OUT)}`);
  }
}

function main() {
  stageGameJs();

  const inputs = [...SWIFT_SOURCES, C_SOURCE, __filename];
  if (!force && fs.existsSync(OUT_NODE)) {
    if (fs.statSync(OUT_NODE).mtimeMs >= newestMtime(inputs)) {
      console.log(`[native-arcade-mac] up to date (${path.relative(ROOT, OUT_NODE)})`);
      return;
    }
  }

  const nodeInclude = findNodeIncludeDir();
  const sdk = getMacSdkPath();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-native-arcade-"));
  const addonObj = path.join(tmpDir, "addon.o");
  const moduleCache = path.join(os.tmpdir(), "cairn-swift-module-cache");
  fs.mkdirSync(moduleCache, { recursive: true });

  try {
    console.log(`[native-arcade-mac] building ${arch} (${targetTriple})...`);
    execFileSync(
      "clang",
      [
        "-c",
        "-O2",
        "-fPIC",
        "-target",
        targetTriple,
        "-isysroot",
        sdk,
        `-I${nodeInclude}`,
        C_SOURCE,
        "-o",
        addonObj,
      ],
      { stdio: "inherit" },
    );

    fs.mkdirSync(OUT_DIR, { recursive: true });
    execFileSync(
      "swiftc",
      [
        "-O",
        "-whole-module-optimization",
        "-parse-as-library",
        // Hides the game's own GFX menu: Cairn has its own graphics settings.
        "-D",
        "CAIRN_EMBEDDED",
        "-emit-library",
        "-module-name",
        "CairnNativeArcade",
        "-target",
        targetTriple,
        "-sdk",
        sdk,
        "-module-cache-path",
        moduleCache,
        ...SWIFT_SOURCES,
        addonObj,
        "-o",
        OUT_NODE,
        "-framework",
        "AppKit",
        "-framework",
        "Metal",
        "-framework",
        "QuartzCore",
        "-framework",
        "JavaScriptCore",
        "-framework",
        "Foundation",
        "-framework",
        "CoreGraphics",
        "-Xlinker",
        "-undefined",
        "-Xlinker",
        "dynamic_lookup",
      ],
      { stdio: "inherit" },
    );

    execFileSync(
      "codesign",
      ["--force", "-s", "-", "-i", `cairn-native-arcade-${arch}`, OUT_NODE],
      { stdio: "inherit" },
    );

    const sizeKB = Math.round(fs.statSync(OUT_NODE).size / 1024);
    console.log(`[native-arcade-mac] built ${path.relative(ROOT, OUT_NODE)} (${sizeKB} KB)`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main();
