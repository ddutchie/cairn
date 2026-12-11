/**
 * The floating voice window. While Cairn is out of the way during a voice
 * conversation (minimised, hidden, or another app is in front), a small
 * see-through window sits in the bottom-right corner of the screen with the
 * voice pill and what is being said. The conversation itself
 * keeps running in the main window; this only shows it and passes clicks back.
 */
import { app, BrowserWindow, screen, type WebContents } from "electron";
import path from "path";
import { isMainWindow } from "./main-window";
import { handle } from "./ipc/result-helpers";
import { registerContractHandle, sendIpcEvent } from "./ipc/registry";
import { isAllowedNavigationUrl } from "./lib/window-nav-guard";
import type { VoiceOverlayState } from "../shared/voice/overlay";

const WIDTH = 360;
const HEIGHT = 380;
const MARGIN = 12;

let overlay: BrowserWindow | null = null;
/** The floating window's page is ready, so showing it won't flash a blank frame. */
let drawn = false;
/** Long enough after the page asks for its state to have drawn it. */
const DRAW_MS = 120;
/** How long another app has to be in front before the window appears, so a quick switch doesn't flash it. */
const SWITCH_MS = 500;
/** If the page never says it's ready, show the window anyway. */
const FALLBACK_MS = 5_000;
/** The main window holding the conversation, while one is on. */
let owner: BrowserWindow | null = null;
let latest: VoiceOverlayState | null = null;
let unwatch: (() => void) | null = null;
let switching: ReturnType<typeof setTimeout> | null = null;
/** Another app has been in front for long enough, and still is. */
let switched = false;

function createOverlay(): BrowserWindow {
  const { workArea } = screen.getDisplayMatching(owner!.getBounds());
  const win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    x: workArea.x + workArea.width - WIDTH - MARGIN,
    y: workArea.y + workArea.height - HEIGHT - MARGIN,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    // Clicking it must not pull focus away from whatever the user is working in.
    focusable: false,
    acceptFirstMouse: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  win.setAlwaysOnTop(true, "floating");
  if (process.platform === "darwin") win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  // The empty parts let clicks through to what's behind. Linux can't forward the
  // pointer, so there the window has to take them.
  if (process.platform !== "linux") win.setIgnoreMouseEvents(true, { forward: true });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event, url) => {
    if (!isAllowedNavigationUrl(url)) event.preventDefault();
  });
  void win.loadURL(app.isPackaged ? "app://./voice-overlay/index.html" : "http://localhost:3000/voice-overlay");
  drawn = false;
  win.webContents.once("did-finish-load", () => setTimeout(() => markDrawn(win), FALLBACK_MS));
  win.on("closed", () => {
    if (overlay === win) overlay = null;
  });
  return win;
}

function markDrawn(win: BrowserWindow): void {
  if (overlay !== win || drawn) return;
  drawn = true;
  sync();
}

/** Minimised or hidden: show at once. Another app in front: show shortly. Otherwise Cairn is being used. */
function whereIsCairn(win: BrowserWindow): "gone" | "behind" | "front" {
  const gone = win.isMinimized() || !win.isVisible();
  // Using any Cairn window counts, such as a popped-out chat while the main one is
  // minimised. The floating one never takes focus, and a window on its way down can
  // still report it.
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && !(gone && focused === win)) return "front";
  return gone ? "gone" : "behind";
}

function show(): void {
  if (!overlay) overlay = createOverlay();
  else if (drawn && !overlay.isVisible()) overlay.showInactive();
}

function cancelSwitch(): void {
  if (switching) clearTimeout(switching);
  switching = null;
  switched = false;
}

/** Show the floating window only while the user is somewhere else. */
function sync(): void {
  if (!owner || owner.isDestroyed() || !latest) return;
  const where = whereIsCairn(owner);
  if (where === "front") {
    cancelSwitch();
    overlay?.hide();
  } else if (where === "gone" || switched || overlay?.isVisible()) {
    show();
  } else if (!switching) {
    switching = setTimeout(() => {
      switching = null;
      // Remembered, so a window that is still loading shows as soon as it's drawn.
      switched = true;
      sync();
    }, SWITCH_MS);
  }
}

function begin(win: BrowserWindow): void {
  end();
  owner = win;
  // A minimised window is slowed to one timer a second; the conversation and the animation need more.
  win.webContents.setBackgroundThrottling(false);
  const onChange = () => sync();
  const onGone = () => end();
  win.on("minimize", onChange).on("restore", onChange).on("hide", onChange).on("show", onChange);
  win.once("closed", onGone);
  win.webContents.once("render-process-gone", onGone);
  // A reload ends the conversation without saying so. (Moving around inside the page, or a frame loading, doesn't.)
  const onNavigate = (details: { isMainFrame: boolean; isSameDocument: boolean }) => {
    if (details.isMainFrame && !details.isSameDocument) end();
  };
  win.webContents.on("did-start-navigation", onNavigate);
  unwatch = () => {
    win.removeListener("closed", onGone);
    if (win.isDestroyed()) return;
    win.removeListener("minimize", onChange).removeListener("restore", onChange).removeListener("hide", onChange).removeListener("show", onChange);
    win.webContents.removeListener("render-process-gone", onGone);
    win.webContents.removeListener("did-start-navigation", onNavigate);
    win.webContents.setBackgroundThrottling(true);
  };
}

function end(): void {
  cancelSwitch();
  unwatch?.();
  unwatch = null;
  owner = null;
  latest = null;
  const win = overlay;
  overlay = null;
  if (win && !win.isDestroyed()) win.destroy();
}

function openOwner(): void {
  if (!owner || owner.isDestroyed()) return;
  if (owner.isMinimized()) owner.restore();
  owner.show();
  owner.focus();
  // From another app, focusing the window alone doesn't bring Cairn forward.
  app.focus({ steal: true });
}

const fromOverlay = (sender: WebContents) => !!overlay && !overlay.isDestroyed() && sender === overlay.webContents;

export function registerVoiceOverlayHandlers(): void {
  // The main window reports its conversation; null when voice ends.
  registerContractHandle("voice:overlayState", (event, req) =>
    handle(() => {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win || !isMainWindow(win)) return { ok: true as const };
      if (!req.state) {
        if (win === owner) end();
        return { ok: true as const };
      }
      const isNew = win !== owner;
      if (isNew) begin(win);
      latest = req.state;
      if (overlay?.isVisible()) sendIpcEvent(overlay.webContents, "voice:overlay-state", latest);
      // Also catches a window that should be showing and isn't.
      else sync();
      return { ok: true as const };
    }),
  );

  registerContractHandle("voice:overlayReady", (event) =>
    handle(() => {
      if (!fromOverlay(event.sender)) return { state: null };
      const win = overlay!;
      setTimeout(() => markDrawn(win), DRAW_MS);
      return { state: latest };
    }),
  );

  registerContractHandle("voice:overlayAction", (event, req) =>
    handle(() => {
      if (!fromOverlay(event.sender) || !owner || owner.isDestroyed()) return { ok: true as const };
      const { action } = req;
      if (action === "open") openOwner();
      else if (action === "pointer-in" || action === "pointer-out") {
        if (process.platform !== "linux") overlay!.setIgnoreMouseEvents(action === "pointer-out", { forward: true });
      } else if (action === "interrupt" || action === "end") sendIpcEvent(owner.webContents, "voice:overlay-action", action);
      return { ok: true as const };
    }),
  );

  // Switching to another app, or back. A moment later, so focus moving between
  // Cairn's own windows has landed.
  const onFocusChange = () => setImmediate(sync);
  app.on("browser-window-blur", onFocusChange);
  app.on("browser-window-focus", onFocusChange);

  // Clicking the Dock icon should bring Cairn back even though this window is showing.
  app.on("activate", () => {
    if (owner && !owner.isDestroyed() && owner.isMinimized()) openOwner();
  });
}
