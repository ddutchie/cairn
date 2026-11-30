/**
 * Cairn — System tray setup
 *
 * Creates the menu bar / system tray icon, badge, and context menu.
 * Returns an `updateBadge` function the caller can use to push new unread counts.
 */

import { app, Tray, Menu, nativeImage } from "electron";
import path from "path";
import { openQuickCapture, type MainWindowGetter } from "./quick-capture";

const isDev = !app.isPackaged;

export interface TrayHandle {
  tray: Tray;
  updateBadge: (count: number) => void;
}

export function createTray(getWin: MainWindowGetter): TrayHandle {
  const showMain = () => { const w = getWin(); if (w && !w.isDestroyed()) { w.show(); w.focus(); } };
  const trayIconDir = isDev
    ? path.join(__dirname, "..", "..", "public")
    : path.join(process.resourcesPath, "app.asar", "out");

  let trayImage: ReturnType<typeof nativeImage.createFromPath>;
  if (process.platform === "darwin") {
    const templatePath = path.join(trayIconDir, "trayTemplate.png");
    trayImage = nativeImage.createFromPath(templatePath);
    trayImage.setTemplateImage(true);
  } else if (process.platform === "win32") {
    // Use .ico on Windows — it embeds 16/32/48 px sizes so the tray icon stays
    // sharp at 100%, 125%, and 150% DPI scaling (common on laptop displays).
    const iconPath = path.join(trayIconDir, "tray.ico");
    trayImage = nativeImage.createFromPath(iconPath);
  } else {
    const iconPath = path.join(trayIconDir, "icon.png");
    trayImage = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
  }

  const tray = new Tray(trayImage);
  tray.setToolTip("Cairn");

  function buildMenu(count: number) {
    return Menu.buildFromTemplate([
      {
        label: count > 0
          ? `${count} item${count > 1 ? "s" : ""} awaiting attention (notifications + approvals)`
          : "Nothing awaiting attention",
        enabled: false,
      },
      { type: "separator" },
      {
        label: "Open Cairn",
        click: showMain,
      },
      {
        label: "Quick capture…",
        // Display hint only. GTK tray menus have no accelerator group, so Linux
        // logs a GTK_IS_ACCEL_GROUP assertion for any accelerator here (#347).
        ...(process.platform === "linux" ? {} : { accelerator: "CommandOrControl+Shift+Space", registerAccelerator: false }),
        click: () => openQuickCapture(getWin),
      },
      { type: "separator" },
      { label: "Quit", click: () => app.quit() },
    ]);
  }

  tray.setContextMenu(buildMenu(0));

  tray.on("click", showMain);

  /**
   * Set the dock/tray attention badge. This is the COMBINED attention count
   * (unread notifications + pending approvals) pushed by the notification
   * poller; it does NOT broadcast `mcp:unread-count` — the poller sends the
   * notifications-only count separately so the in-app bell badge stays accurate.
   */
  function updateBadge(count: number) {
    tray.setContextMenu(buildMenu(count));
    if (process.platform === "darwin") {
      app.setBadgeCount(count);
    }
  }

  return { tray, updateBadge };
}
