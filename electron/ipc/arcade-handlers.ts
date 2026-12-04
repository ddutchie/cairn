/**
 * Cairn — Native Metal Arcade IPC handlers (macOS).
 *
 * Loads the optional Swift/Metal N-API addon (`electron-native/<arch>/cairn_native_arcade.node`)
 * on macOS and attaches `NativeGameView` as a subview of the requesting `BrowserWindow`.
 * On Linux, Windows, or macOS builds without the addon, `arcade:capabilities` returns
 * `{ metal: false, rayTracing: false }` and the renderer transparently falls back to WebGL2.
 */

import { app, BrowserWindow, type WebContents } from "electron";
import fs from "fs";
import { createRequire } from "module";
import path from "path";
import type { NativeArcadeCapabilities, NativeArcadePerfPayload } from "../../shared/types/arcade";
import { registerContractHandle } from "./registry";
import { handle } from "./result-helpers";

interface NativeArcadeAddon {
  capabilities: () => NativeArcadeCapabilities;
  create: (opts: {
    windowHandle: Buffer;
    scriptPath: string;
    bootJson: string;
    x: number;
    y: number;
    width: number;
    height: number;
    cap60?: boolean;
    onMessage?: (json: string) => void;
    onPerf?: (json: string) => void;
    onError?: (msg: string) => void;
  }) => number;
  setFrame: (handle: number, x: number, y: number, w: number, h: number, visible: boolean) => void;
  setRunning: (handle: number, running: boolean) => void;
  setCap60: (handle: number, cap60: boolean) => void;
  command: (handle: number, json: string) => void;
  key: (handle: number, code: string, down: boolean) => void;
  destroy: (handle: number) => void;
}

const nativeBaseDir = () =>
  app.isPackaged
    ? path.join(process.resourcesPath, "app.asar.unpacked", "electron-native")
    : path.join(__dirname, "..", "electron-native");

const addonPath = () => path.join(nativeBaseDir(), process.arch, "cairn_native_arcade.node");
const scriptPath = () => path.join(nativeBaseDir(), "NativeGame.js");

let cachedAddon: NativeArcadeAddon | null | undefined;
let cachedLoadError: string | null = null;

function loadAddon(): NativeArcadeAddon | null {
  if (cachedAddon !== undefined) return cachedAddon;
  if (process.platform !== "darwin") {
    cachedAddon = null;
    return null;
  }
  const binary = addonPath();
  const script = scriptPath();
  if (!fs.existsSync(binary) || !fs.existsSync(script)) {
    cachedAddon = null;
    return null;
  }
  try {
    const req = createRequire(__filename);
    cachedAddon = req(binary) as NativeArcadeAddon;
    return cachedAddon;
  } catch (err) {
    cachedLoadError = err instanceof Error ? err.message : String(err);
    console.warn(`[arcade] failed to load native Metal addon: ${cachedLoadError}`);
    cachedAddon = null;
    return null;
  }
}

/** Active native handles owned by each WebContents id, for cleanup on reload/close. */
const handlesBySender = new Map<number, Set<number>>();
const cleanupWired = new Set<number>();

function destroySenderHandles(senderId: number): void {
  const handles = handlesBySender.get(senderId);
  if (!handles || handles.size === 0) return;
  const addon = loadAddon();
  for (const h of handles) {
    try {
      addon?.destroy(h);
    } catch {
      // best-effort teardown
    }
  }
  handles.clear();
  handlesBySender.delete(senderId);
}

function trackHandle(sender: WebContents, h: number): void {
  const id = sender.id;
  let set = handlesBySender.get(id);
  if (!set) {
    set = new Set();
    handlesBySender.set(id, set);
  }
  set.add(h);

  if (!cleanupWired.has(id)) {
    cleanupWired.add(id);
    const cleanup = () => {
      destroySenderHandles(id);
      cleanupWired.delete(id);
    };
    sender.once("destroyed", cleanup);
    sender.on("render-process-gone", () => destroySenderHandles(id));
    sender.on("did-start-navigation", (_e, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) destroySenderHandles(id);
    });
  }
}

/** Whether `sender` created this handle: a window may only drive its own games. */
function ownsHandle(sender: WebContents, h: number): boolean {
  return handlesBySender.get(sender.id)?.has(h) ?? false;
}

export function registerArcadeHandlers(): void {
  registerContractHandle("arcade:capabilities", () =>
    handle<NativeArcadeCapabilities>(() => {
      const addon = loadAddon();
      if (!addon) return { metal: false, rayTracing: false };
      return addon.capabilities();
    }),
  );

  registerContractHandle("arcade:create", (event, req) =>
    handle<{ handle: number }>(() => {
      const addon = loadAddon();
      if (!addon) {
        throw new Error(cachedLoadError ?? "Native Metal arcade addon is not available on this platform.");
      }
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win || win.isDestroyed()) {
        throw new Error("No active BrowserWindow for arcade view.");
      }
      const sender = event.sender;
      let createdHandle = 0;

      createdHandle = addon.create({
        windowHandle: win.getNativeWindowHandle(),
        scriptPath: scriptPath(),
        bootJson: req.bootJson,
        x: req.x,
        y: req.y,
        width: req.width,
        height: req.height,
        cap60: req.cap60 ?? false,
        onMessage: (json) => {
          if (!sender.isDestroyed()) {
            sender.send("arcade:message", { handle: createdHandle, json });
          }
        },
        onPerf: (json) => {
          if (sender.isDestroyed()) return;
          try {
            const perf = JSON.parse(json) as NativeArcadePerfPayload;
            sender.send("arcade:perf", { handle: createdHandle, perf });
          } catch {
            // ignore malformed perf payload
          }
        },
        onError: (message) => {
          if (!sender.isDestroyed()) {
            sender.send("arcade:error", { handle: createdHandle, message });
          }
        },
      });

      trackHandle(sender, createdHandle);
      return { handle: createdHandle };
    }),
  );

  registerContractHandle("arcade:setFrame", (event, req) =>
    handle<void>(() => {
      if (!ownsHandle(event.sender, req.handle)) return;
      loadAddon()?.setFrame(req.handle, req.x, req.y, req.width, req.height, req.visible);
    }),
  );

  registerContractHandle("arcade:setRunning", (event, req) =>
    handle<void>(() => {
      if (!ownsHandle(event.sender, req.handle)) return;
      loadAddon()?.setRunning(req.handle, req.running);
    }),
  );

  registerContractHandle("arcade:setCap60", (event, req) =>
    handle<void>(() => {
      if (!ownsHandle(event.sender, req.handle)) return;
      loadAddon()?.setCap60(req.handle, req.cap60);
    }),
  );

  registerContractHandle("arcade:command", (event, req) =>
    handle<void>(() => {
      if (!ownsHandle(event.sender, req.handle)) return;
      loadAddon()?.command(req.handle, req.json);
    }),
  );

  registerContractHandle("arcade:key", (event, req) =>
    handle<void>(() => {
      if (!ownsHandle(event.sender, req.handle)) return;
      loadAddon()?.key(req.handle, req.code, req.down);
    }),
  );

  registerContractHandle("arcade:destroy", (event, req) =>
    handle<void>(() => {
      if (!ownsHandle(event.sender, req.handle)) return;
      handlesBySender.get(event.sender.id)?.delete(req.handle);
      loadAddon()?.destroy(req.handle);
    }),
  );
}
