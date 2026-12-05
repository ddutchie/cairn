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

/** Games one window may run at once (each holds a Metal view and GPU memory). */
const MAX_HANDLES_PER_SENDER = 4;
/** The boot payload carries the workspace snapshot; anything bigger is a bug. */
const MAX_BOOT_JSON = 8 * 1024 * 1024;
/** Commands are small JSON messages; saves ride the other way. */
const MAX_COMMAND_JSON = 1024 * 1024;
/** Frames beyond this are nonsense for any display. */
const MAX_FRAME_DIM = 32768;

function isCoord(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= MAX_FRAME_DIM;
}

function isSize(v: unknown): v is number {
  return isCoord(v) && v >= 0;
}

function assertRect(r: { x: unknown; y: unknown; width: unknown; height: unknown }): void {
  if (!isCoord(r.x) || !isCoord(r.y) || !isSize(r.width) || !isSize(r.height)) {
    throw new Error("Invalid arcade frame.");
  }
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
      assertRect(req);
      if (typeof req.bootJson !== "string" || req.bootJson.length > MAX_BOOT_JSON) {
        throw new Error("Invalid arcade boot payload.");
      }
      if ((handlesBySender.get(sender.id)?.size ?? 0) >= MAX_HANDLES_PER_SENDER) {
        throw new Error("Too many arcade games open in this window.");
      }
      let createdHandle = 0;
      // An error raised while create() is still running has no handle yet:
      // hold it and deliver it once the handle exists.
      let earlyError: string | null = null;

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
          if (createdHandle === 0) {
            earlyError = message;
            return;
          }
          if (!sender.isDestroyed()) {
            sender.send("arcade:error", { handle: createdHandle, message });
          }
        },
      });

      if (createdHandle === 0) throw new Error(earlyError ?? "Native Metal arcade failed to start.");
      trackHandle(sender, createdHandle);
      if (earlyError != null) {
        const message = earlyError;
        const h = createdHandle;
        // After this reply, so the renderer already knows the handle.
        setImmediate(() => {
          if (!sender.isDestroyed()) sender.send("arcade:error", { handle: h, message });
        });
      }
      return { handle: createdHandle };
    }),
  );

  registerContractHandle("arcade:setFrame", (event, req) =>
    handle<void>(() => {
      if (!ownsHandle(event.sender, req.handle)) return;
      assertRect(req);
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
      if (typeof req.json !== "string" || req.json.length > MAX_COMMAND_JSON) return;
      loadAddon()?.command(req.handle, req.json);
    }),
  );

  registerContractHandle("arcade:key", (event, req) =>
    handle<void>(() => {
      if (!ownsHandle(event.sender, req.handle)) return;
      if (typeof req.code !== "string" || req.code.length > 32) return;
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
