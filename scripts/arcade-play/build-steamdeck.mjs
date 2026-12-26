#!/usr/bin/env node
/**
 * Cross-builds a standalone, offline Linux x86_64 AppImage of A Little Fire
 * for Steam Deck (SteamOS Desktop + Gaming Mode). Runs on a Mac: `sips` makes the icons.
 *
 * Usage:
 *   npm run arcade:build-steamdeck
 *   npm run arcade:build-steamdeck -- --relay wss://example.net    (with friends: prototypes/little-fire-relay/)
 *
 * Output:
 *   dist-steamdeck/A-Little-Fire-x86_64.AppImage
 *   dist-steamdeck/steam-artwork/    the icon and library pictures, to set by hand: Steam gives a game added by hand none
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const outRoot = join(root, "dist-steamdeck");
const appDir = join(outRoot, "app");
const webDir = join(appDir, "web");

const rootPkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const electronPkg = JSON.parse(
  readFileSync(join(root, "node_modules/electron/package.json"), "utf8"),
);
const electronVersion = electronPkg.version;

// Clean previous staging
rmSync(appDir, { recursive: true, force: true });
mkdirSync(webDir, { recursive: true });

// 1. Export the standalone static web bundle into dist-steamdeck/app/web
console.log("1/3 Exporting A Little Fire web bundle...");
execFileSync(process.execPath, [join(here, "export-little-fire.mjs"), "--out", webDir, ...process.argv.slice(2)], {
  cwd: root,
  stdio: "inherit",
});

// 2. Write the minimal Electron wrapper (offline app:// protocol + fullscreen 1280x800 + Quit IPC)
console.log("2/3 Staging Electron shell...");

const mainCjs = `"use strict";
const { app, BrowserWindow, clipboard, ipcMain, protocol } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
app.commandLine.appendSwitch("ignore-gpu-blocklist");
if (process.argv.includes("--angle-vulkan")) {
  app.commandLine.appendSwitch("use-gl", "angle");
  app.commandLine.appendSwitch("use-angle", "vulkan");
  app.commandLine.appendSwitch("enable-features", "Vulkan");
}

const benchArg = process.argv.find((a) => a === "--bench" || a.startsWith("--bench="));
const benchScene = benchArg ? (benchArg.includes("=") ? benchArg.split("=")[1] : "night") : null;

protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
};

const webRoot = path.join(__dirname, "web");
const storePath = path.join(app.getPath("userData"), "store.json");

function loadStore() {
  try {
    return JSON.parse(fs.readFileSync(storePath, "utf8"));
  } catch {
    return {};
  }
}

let storeCache = null;
function getStore() {
  if (!storeCache) storeCache = loadStore();
  return storeCache;
}

function saveStore(data) {
  storeCache = data;
  try {
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    const tmp = storePath + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(data), "utf8");
    fs.renameSync(tmp, storePath);
    return true;
  } catch {
    return false;
  }
}

function createWindow() {
  const win = new BrowserWindow({
    title: "A Little Fire",
    icon: path.join(webRoot, "icon.png"),
    width: 1280,
    height: 800,
    fullscreen: true,
    autoHideMenuBar: true,
    backgroundColor: "#121016",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  win.setMenuBarVisibility(false);
  const query = benchScene ? \`?bench=\${encodeURIComponent(benchScene)}\` : "";
  win.loadURL(\`app://little-fire/index.html\${query}\`);
  if (benchScene) {
    win.webContents.on("console-message", (_ev, level, msg) => {
      if (level >= 2) process.stderr.write(\`[renderer] \${msg}\\n\`);
    });
    win.webContents.on("did-finish-load", () => {
      process.stdout.write("[deck-bench] GPU features (post-load): " + JSON.stringify(app.getGPUFeatureStatus()) + "\\n");
    });
  }

  win.webContents.on("before-input-event", (event, input) => {
    if (input.type === "keyDown" && (input.key === "F11" || (input.alt && input.key === "Enter"))) {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    }
  });
}

app.whenReady().then(() => {
  protocol.handle("app", (request) => {
    const url = new URL(request.url);
    let rel = decodeURIComponent(url.pathname);
    if (rel === "/" || rel === "") rel = "/index.html";
    const filePath = path.resolve(webRoot, "." + rel);
    if (!filePath.startsWith(webRoot) || !fs.existsSync(filePath)) {
      return new Response("Not found", { status: 404 });
    }
    const ext = path.extname(filePath).toLowerCase();
    return new Response(fs.readFileSync(filePath), {
      headers: { "content-type": MIME[ext] || "application/octet-stream" },
    });
  });

  ipcMain.on("quit", () => app.quit());
  ipcMain.on("copy", (_event, text) => clipboard.writeText(String(text)));
  ipcMain.on("bench-report", (_event, text) => {
    process.stdout.write(String(text) + "\\n");
  });
  ipcMain.on("bench-save", (event, name, dataUrl) => {
    try {
      const dir = "/tmp/deck-shots";
      fs.mkdirSync(dir, { recursive: true });
      const safeName = path.basename(String(name));
      const b64 = String(dataUrl).replace(/^data:image\\/png;base64,/, "");
      fs.writeFileSync(path.join(dir, safeName), Buffer.from(b64, "base64"));
      event.returnValue = true;
    } catch (err) {
      process.stderr.write(\`[deck-bench] failed to save \${String(name)}: \${err instanceof Error ? err.message : String(err)}\\n\`);
      event.returnValue = false;
    }
  });
  ipcMain.on("bench-done", (_event, code) => {
    app.exit(typeof code === "number" ? code : 0);
  });
  ipcMain.on("store-get", (event, key) => {
    const s = getStore();
    event.returnValue = Object.prototype.hasOwnProperty.call(s, key) ? s[key] : null;
  });
  ipcMain.on("store-set", (event, key, value) => {
    const s = getStore();
    if (value === null || value === undefined) delete s[key];
    else s[key] = value;
    event.returnValue = saveStore(s);
  });
  createWindow();
});

app.on("window-all-closed", () => app.quit());
`;

const preloadCjs = `"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("__littleFireApp", {
  quit: () => ipcRenderer.send("quit"),
  // Where a friend's browser finds the game: this app's own address means nothing there.
  site: "https://ddutchie.github.io/little-fire/",
  copy: (text) => ipcRenderer.send("copy", text),
  get: (key) => ipcRenderer.sendSync("store-get", key),
  set: (key, value) => ipcRenderer.sendSync("store-set", key, value),
  report: (text) => ipcRenderer.send("bench-report", text),
  save: (name, dataUrl) => ipcRenderer.sendSync("bench-save", name, dataUrl),
  done: (code) => ipcRenderer.send("bench-done", code),
});
`;

const appPkg = {
  name: "a-little-fire",
  productName: "A Little Fire",
  version: rootPkg.version ?? "1.0.0",
  description: "Procedural 3D voxel survival roguelike",
  author: "Gerard Slee",
  main: "main.cjs",
};

// The sizes Linux desktops look for: many pass over one as large as the original.
const iconDir = join(outRoot, "icons");
mkdirSync(iconDir, { recursive: true });
for (const size of [48, 64, 128, 256, 512]) {
  execFileSync("sips", ["-z", String(size), String(size), join(webDir, "icon.png"), "--out", join(iconDir, `${size}x${size}.png`)], { stdio: "ignore" });
}

const builderConfig = {
  appId: "com.ddutchie.little-fire",
  productName: "A Little Fire",
  electronVersion,
  npmRebuild: false,
  nodeGypRebuild: false,
  directories: {
    app: appDir,
    output: outRoot,
  },
  files: ["main.cjs", "preload.cjs", "package.json", "web/**/*", "!**/node_modules/**"],
  asar: true,
  linux: {
    target: [{ target: "AppImage", arch: ["x64"] }],
    category: "Game",
    icon: iconDir,
    artifactName: "A-Little-Fire-${arch}.AppImage",
    // SteamOS AppImage squashfs mounts don't allow setuid chrome-sandbox
    executableArgs: ["--no-sandbox"],
  },
};

writeFileSync(join(appDir, "main.cjs"), mainCjs, "utf8");
writeFileSync(join(appDir, "preload.cjs"), preloadCjs, "utf8");
writeFileSync(join(appDir, "package.json"), JSON.stringify(appPkg, null, 2) + "\n", "utf8");

const configPath = join(outRoot, "electron-builder.json");
writeFileSync(configPath, JSON.stringify(builderConfig, null, 2) + "\n", "utf8");

// 3. Build Linux x86_64 AppImage with electron-builder
console.log(`3/3 Packaging Linux x86_64 AppImage (Electron ${electronVersion})...`);
const builderBin = join(root, "node_modules/.bin/electron-builder");
execFileSync(builderBin, ["--linux", "AppImage", "--x64", "--config", configPath, "--publish", "never"], {
  cwd: appDir,
  stdio: "inherit",
});

const artwork = join(outRoot, "steam-artwork");
cpSync(join(root, "prototypes/little-fire-steam/artwork"), artwork, { recursive: true });
copyFileSync(join(webDir, "icon.png"), join(artwork, "steam-icon.png"));

const artifact = join(outRoot, "A-Little-Fire-x86_64.AppImage");
const sizeMb = (statSync(artifact).size / (1024 * 1024)).toFixed(1);
console.log(`\nBuilt Steam Deck AppImage (${sizeMb} MB):\n  ${artifact}`);
console.log(`\nOn Steam Deck:\n  1. Copy the AppImage to the Deck (e.g. ~/Games/A-Little-Fire-x86_64.AppImage)`);
console.log(`  2. chmod +x ~/Games/A-Little-Fire-x86_64.AppImage`);
console.log(`  3. Right-click -> "Add to Steam" and launch in Gaming Mode`);
console.log(`  4. Set its icon and pictures from ${artwork}\n`);
