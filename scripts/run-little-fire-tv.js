#!/usr/bin/env node
"use strict";

/**
 * Build and launch the standalone macOS Apple TV / GameController prototype for
 * A Little Fire. Reuses the shared Metal + RT + MetalFX + JSC engine directly
 * from `mobile/modules/native-arcade/ios/` and adds `GCController` support.
 *
 * Usage:
 *   node scripts/run-little-fire-tv.js               # build (if needed) and launch
 *   node scripts/run-little-fire-tv.js --build-only  # compile only
 *   node scripts/run-little-fire-tv.js --force       # force recompile
 *   node scripts/run-little-fire-tv.js --app         # build the signed app instead, which can play with friends
 *   node scripts/run-little-fire-tv.js --phone=<device>  # build the iPhone app, install and open it (--phone only builds)
 *   node scripts/run-little-fire-tv.js --testflight  # upload the iPhone, Apple TV and Mac apps for internal testers
 *                                                    # (--testflight=tv for one of phone, tv, mac; with --build-only, stop before the upload)
 *   node scripts/run-little-fire-tv.js -- --no-rt    # pass args to the game (A12-style low path)
 */

const { execFileSync, spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");

if (process.platform !== "darwin") {
  console.error("[little-fire-tv] macOS is required to run the native Metal prototype.");
  process.exit(1);
}

const args = new Set(process.argv.slice(2));
// Anything after `--` goes to the game, e.g. `-- --no-rt` (A12-style low path) or `-- --perf-log`.
const dashDash = process.argv.indexOf("--");
const gameArgs = dashDash >= 0 ? process.argv.slice(dashDash + 1) : [];
const buildOnly = args.has("--build-only");
const force = args.has("--force");

const GAME_JS = path.join(ROOT, "mobile/modules/native-arcade/ios/NativeGame.js");
const SWIFT_SOURCES = [
  path.join(ROOT, "mobile/modules/native-arcade/ios/NativeRayScene.swift"),
  path.join(ROOT, "mobile/modules/native-arcade/ios/NativeGPUTimers.swift"),
  path.join(ROOT, "mobile/modules/native-arcade/ios/NativeGameScript.swift"),
  path.join(ROOT, "mobile/modules/native-arcade/ios/NativeGameView.swift"),
  path.join(ROOT, "mobile/modules/native-arcade/ios/NativeGameShaders.swift"),
  path.join(ROOT, "prototypes/little-fire-tv/GameControllerDriver.swift"),
  path.join(ROOT, "prototypes/little-fire-tv/GameLink.swift"),
  path.join(ROOT, "prototypes/little-fire-tv/Couch.swift"),
  path.join(ROOT, "prototypes/little-fire-tv/SaveStore.swift"),
  path.join(ROOT, "prototypes/little-fire-tv/SoundEngine.swift"),
  path.join(ROOT, "prototypes/little-fire-tv/PerfOverlay.swift"),
  path.join(ROOT, "prototypes/little-fire-tv/main.swift"),
];

const OUT_BIN = path.join(os.tmpdir(), "cairn-little-fire-tv-prototype");

function newestMtime(files) {
  let max = 0;
  for (const f of files) {
    const t = fs.statSync(f).mtimeMs;
    if (t > max) max = t;
  }
  return max;
}

// 1. Ensure NativeGame.js bundle and pre-baked Nordic AudioAssets are up to date.
execFileSync(process.execPath, [path.join(ROOT, "mobile/scripts/gen-native-arcade.js")], {
  stdio: "inherit",
});
execFileSync(process.execPath, [path.join(ROOT, "scripts/bake-little-fire-audio.mjs")], {
  stdio: "inherit",
});

// Game Center only answers a signed app with its own identifier, so games with friends need the real thing.
const phone = process.argv.find(arg => /^--phone(=|$)/.test(arg));
const testflight = process.argv.find(arg => /^--testflight(=|$)/.test(arg));
if (args.has("--app") || phone || testflight) {
  // The xcodeproj gem comes with CocoaPods.
  const pods = fs.globSync("/opt/homebrew/Cellar/cocoapods/*/libexec").at(-1);
  const out = path.join(os.tmpdir(), "cairn-little-fire-apps");
  const project = execFileSync("/opt/homebrew/opt/ruby/bin/ruby", [path.join(ROOT, "prototypes/little-fire-tv/make-project.rb"), out],
    { encoding: "utf8", env: { ...process.env, GEM_HOME: pods } }).trim().split("\n").at(-1);
  const build = (scheme, destination) => {
    // Each its own build folder, so both can build at once.
    const derived = path.join(out, scheme);
    execFileSync("xcodebuild", ["-quiet", "-project", project, "-scheme", scheme, "-configuration", "Release",
      "-destination", destination, "-derivedDataPath", derived, "-allowProvisioningUpdates", "build"], { stdio: "inherit" });
    return path.join(derived, "Build/Products", scheme === "ALittleFireMac" ? "Release" : "Release-iphoneos", `${scheme}.app`);
  };
  if (testflight) {
    const apps = {
      phone: { project, scheme: "ALittleFirePhone", platform: "iOS", profile: "A Little Fire App Store" },
      tv: { project: path.join(ROOT, "prototypes/little-fire-tv/ALittleFireTV.xcodeproj"), scheme: "ALittleFireTV", platform: "tvOS", profile: "A Little Fire TV App Store" },
      mac: { project, scheme: "ALittleFireMac", platform: "macOS", profile: "A Little Fire Mac App Store" },
    };
    const only = testflight.split("=")[1];
    if (only && !apps[only]) throw new Error(`--testflight=${only}: expected one of ${Object.keys(apps).join(", ")}`);
    // Xcode's own account, or else a key from App Store Connect.
    const { ASC_KEY_ID: key, ASC_ISSUER_ID: issuer } = process.env;
    const access = key && issuer ? ["-authenticationKeyID", key, "-authenticationKeyIssuerID", issuer,
      "-authenticationKeyPath", path.join(os.homedir(), `.appstoreconnect/private_keys/AuthKey_${key}.p8`)] : [];
    for (const { project, scheme, platform, profile } of only ? [apps[only]] : Object.values(apps)) {
      const archive = path.join(out, `${scheme}.xcarchive`);
      execFileSync("xcodebuild", ["-quiet", "-project", project, "-scheme", scheme, "-configuration", "Release", "-destination", `generic/platform=${platform}`,
        "-derivedDataPath", path.join(out, scheme), "-archivePath", archive, "-allowProvisioningUpdates", "archive"], { stdio: "inherit" });
      const options = path.join(out, `${scheme}-testflight.plist`);
      // Xcode picks the next free build number itself.
      const wanted = { method: "app-store-connect", destination: buildOnly ? "export" : "upload", teamID: "DA48HNTSEZ", testFlightInternalTestingOnly: true,
        // A key may not use Apple's own copy of the certificate, so it signs with this Mac's and a profile made for it.
        ...(access.length ? { signingStyle: "manual", signingCertificate: "Apple Distribution", provisioningProfiles: { "com.cairn.alittlefire": profile },
          ...(platform === "macOS" && { installerSigningCertificate: "3rd Party Mac Developer Installer" }) }
          : { signingStyle: "automatic" }) };
      execFileSync("plutil", ["-convert", "xml1", "-o", options, "-"], { input: JSON.stringify(wanted) });
      execFileSync("xcodebuild", ["-exportArchive", "-archivePath", archive, "-exportOptionsPlist", options,
        "-exportPath", path.join(out, `${scheme}-testflight`), "-allowProvisioningUpdates", ...access], { stdio: "inherit" });
    }
    return;
  }
  if (phone) {
    const app = build("ALittleFirePhone", "generic/platform=iOS"), device = phone.split("=")[1];
    console.log(`[little-fire-tv] built ${app}`);
    if (device && !buildOnly) {
      const devicectl = (...rest) => execFileSync("xcrun", ["devicectl", "device", ...rest], { stdio: "inherit" });
      devicectl("install", "app", "--device", device, app);
      devicectl("process", "launch", "--terminate-existing", "--device", device, "com.cairn.alittlefire", ...gameArgs);
    }
    return;
  }
  // Game Center refused an app run from the temporary folder.
  const app = path.join(os.homedir(), "Applications/A Little Fire.app");
  fs.mkdirSync(path.dirname(app), { recursive: true });
  const built = build("ALittleFireMac", `platform=macOS,arch=${process.arch === "x64" ? "x86_64" : "arm64"}`);
  fs.rmSync(app, { recursive: true, force: true });
  execFileSync("ditto", [built, app]);
  console.log(`[little-fire-tv] built ${app}`);
  if (!buildOnly) spawn(path.join(app, "Contents/MacOS/ALittleFireMac"), gameArgs, { stdio: "inherit" }).on("exit", code => process.exit(code ?? 0));
  return;
}

// 2. Compile the standalone Swift prototype if out of date.
const needBuild = force || !fs.existsSync(OUT_BIN) || fs.statSync(OUT_BIN).mtimeMs < newestMtime([...SWIFT_SOURCES, __filename]);
if (needBuild) {
  const sdk = execFileSync("xcrun", ["--sdk", "macosx", "--show-sdk-path"], { encoding: "utf8" }).trim();
  const swiftArch = process.arch === "x64" ? "x86_64" : "arm64";
  const target = `${swiftArch}-apple-macosx14.0`;
  const moduleCache = path.join(os.tmpdir(), "cairn-swift-module-cache");
  fs.mkdirSync(moduleCache, { recursive: true });

  console.log(`[little-fire-tv] compiling macOS Metal prototype (${target})...`);
  execFileSync(
    "swiftc",
    [
      "-O",
      "-module-name", "LittleFireTVPrototype",
      "-sdk", sdk,
      "-target", target,
      "-module-cache-path", moduleCache,
      "-framework", "AppKit",
      "-framework", "AVFoundation",
      "-framework", "Foundation",
      "-framework", "GameController",
      "-framework", "GameKit",
      "-framework", "JavaScriptCore",
      "-framework", "Metal",
      "-framework", "MetalFX",
      "-framework", "QuartzCore",
      "-o", OUT_BIN,
      ...SWIFT_SOURCES,
    ],
    { stdio: "inherit" },
  );
  // Without this entitlement macOS makes JavaScriptCore interpret the game, at about four times the cost.
  const entitlements = path.join(os.tmpdir(), "cairn-little-fire-tv.entitlements");
  fs.writeFileSync(
    entitlements,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>com.apple.security.cs.allow-jit</key><true/></dict></plist>
`,
  );
  execFileSync("codesign", ["--force", "--sign", "-", "--entitlements", entitlements, OUT_BIN], { stdio: "inherit" });
  console.log(`[little-fire-tv] built ${OUT_BIN}`);
} else {
  console.log(`[little-fire-tv] up to date (${OUT_BIN})`);
}

if (buildOnly) process.exit(0);

const AUDIO_DIR = path.join(ROOT, "prototypes/little-fire-tv/AudioAssets");
console.log("[little-fire-tv] launching...");
const child = spawn(OUT_BIN, ["--script", GAME_JS, "--audio-dir", AUDIO_DIR, ...gameArgs], { stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 0));
