/**
 * Cairn — Electron main process
 *
 * Orchestrates startup:
 * 1. Register the app:// protocol + CSP
 * 2. Resolve workspace folder
 * 3. Initialise SQLite
 * 4. Register IPC handlers
 * 5. Create BrowserWindow
 * 6. Set up auto-updater (prod only)
 * 7. Start file watcher for external .md edits
 * 8. Create system tray
 * 9. Start MCP notification poller
 */

import "./user-data-override";
import { app, BrowserWindow, shell, protocol } from "electron";
import path from "path";
import fs from "fs";
import { autoUpdater } from "electron-updater";
import { initDb, ELECTRON_BINDING } from "./db/client";
import { configureSqlWorker, stopSqlWorker } from "./mcp/tools/sql-runner";
import { closeOnFailure } from "./db/close-on-failure";
import { registerIpcHandlers, registerAppHandlers } from "./ipc/handlers";
import { broadcastEvent, sendIpcEvent, setWriteObserver } from "./ipc/registry";
import { registerAgentHandlers } from "./ipc/agent-handlers";
import { registerSpellcheckHandlers } from "./ipc/spellcheck-handlers";
import { registerToolsHandlers } from "./ipc/tools-handlers";
import { registerToolBuilderHandlers } from "./ipc/tool-builder-handlers";
import { registerCommunityRegistryHandlers } from "./ipc/community-registry-handlers";
import { registerGitHandlers } from "./ipc/git-handlers";
import { registerPeopleHandlers } from "./ipc/people-handlers";
import { tickMeetingPreps } from "./lib/people/prep-watch";
import { registerSessionRuntimeHandlers } from "./ipc/session-runtime-handlers";
import { setDebugLogRoot, dlog } from "./lib/debug-log";
import { readWorkspaceConfig, getDbPathForWorkspace } from "./workspace-config";
import { startFileWatcher, suppressNextChange } from "./file-watcher";
import { indexNotesPeople } from "./db/people-indexing";
import { FrontmatterRetryQueue, meetingNotesForSync, refreshMeetingFrontmatter } from "./people-files";
import {
  syncNotesFromDisk,
  writeNoteFile,
  deleteNoteFile,
  hardDeleteNoteFile,
  deleteProjectNotesDir,
  setPathRemover,
  reconcileProjectFolders,
} from "./notes-files";
import type { RowOutOfScope } from "./sync/desktop-sync";
import { markMcpNotificationsRead, getNoteByIdIncludingTombstoned, findNestedConflictCopies, reconcileInterruptedCodingSessions, changeFeedHead, recordOwnWrite, pruneChangeFeed, noteChangeBaseHead, discardNoteChangeBasesSince, pruneNoteChangeBases } from "./db/queries";
import { recoverInterruptedRuns } from "./db/automation-queries";
import { getProjectName } from "./ipc/result-helpers";
import { setupProtocol, registerAssetProtocol, setAssetWorkspacePath } from "./lib/protocol";
import { createTray } from "./lib/tray";
import { killTrackedBashProcesses } from "./lib/proc";
import { startMcpNotificationPoller } from "./lib/mcp-poller";
import { HeartbeatScheduler } from "./lib/heartbeat-scheduler";
import { runAutomation } from "./lib/heartbeat-runner";
import { shutdownEngine } from "./ipc/engine-bridge";
import { dispose as disposeEmbeddingsWorker } from "./embeddings/client";
import { stopVoiceWorker } from "./voice/worker-client";
import { killPhonon } from "./voice/phonon";
import * as runtime from "./runtime/client";
import { BootSplash } from "./splash/bootsplash";
import { runBootSequence } from "./splash/boot-sequence";
import { registerChatPopoutHandlers } from "./chat-popout";
import { registerVoiceOverlayHandlers } from "./voice-overlay";
import { initUsageRecorder } from "./lib/usage-recorder";
import { isUpdaterQuitRequested } from "./lib/updater-quit";
import { errMsg } from "./host-shared/errors";
import type { SyncStatus } from "../shared/types/sync";
import { registerQuickCapture } from "./lib/quick-capture";
import { getDropboxStore } from "./lib/dropbox-account";
import { getS3Store } from "./lib/s3-account";
import { createWindow, isMainWindow } from "./main-window";
import { registerDeepLinks, markRendererReadyForDeepLinks } from "./deep-links";

const isDev = !app.isPackaged;
let shutdownStarted = false;
// Final Device Sync publish started by the sync wiring's before-quit listener;
// the shutdown gate waits for it alongside the agent host.
let quitSyncWork: Promise<void> | null = null;
let shutdownComplete = false;

if (isDev) {
  process.stdin.on("data", (data) => {
    if (data.toString().trim() === "cairn:quit") app.quit();
  });
}

registerDeepLinks(isDev);

app.setName("Cairn");

// Windows: required for Toast notifications to show with the correct app identity.
// Must be called before app.whenReady() and must match the appId in electron-builder.yml.
if (process.platform === "win32") {
  app.setAppUserModelId("com.cairn.app");
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false },
  },
  {
    scheme: "asset",
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false },
  },
]);

app.whenReady().then(async () => {
  const outDir = path.join(__dirname, "../out");
  setupProtocol(outDir);

  // Route deleted note files/folders to the OS trash (Finder/Explorer) so a
  // user can restore them, instead of a permanent fs delete. shell.trashItem is
  // async + main-process-only; we fire-and-forget (the DB row is already gone)
  // and fall back to a hard delete if trashing fails (e.g. no desktop trash).
  setPathRemover((targetPath) => {
    shell.trashItem(targetPath).catch(() => {
      try { fs.rmSync(targetPath, { recursive: true, force: true }); } catch { /* ignore */ }
    });
  });

  const userDataPath = app.getPath("userData");

  // ── Diagnostic log ──────────────────────────────────────────────────────
  // Point the persistent debug log at <userData>/logs before anything that
  // might want to log. In a packaged app there is no attached terminal, so this
  // file is the only record of turn timings and abnormal turn endings.
  setDebugLogRoot(userDataPath);
  dlog("main", "app starting", { userDataPath, version: app.getVersion(), electron: process.versions.electron, platform: process.platform, arch: process.arch });

  // ── Session log roots ───────────────────────────────────────────────────
  // Chats/sessions live in the engine's JSONL logs under userData, NOT in
  // Cairn's SQLite (the DB is for MCP/tool access only). `sessions` holds the
  // retired harness's logs, read once to import old history; `sessions-native`
  // is where the engine writes.
  const sessionRoot = path.join(userDataPath, "sessions");
  const nativeRoot = path.join(userDataPath, "sessions-native");
  fs.mkdirSync(nativeRoot, { recursive: true });
  // Writability probe: record up front whether the directory itself accepts
  // fsync'd writes — this separates "OS/volume won't let us write here"
  // (permissions, AV locks, read-only profile) from a failure further down.
  try {
    const probe = path.join(nativeRoot, `.write-probe-${process.pid}.tmp`);
    const handle = fs.openSync(probe, "w");
    try {
      fs.writeFileSync(handle, "probe");
      fs.fsyncSync(handle);
    } finally {
      fs.closeSync(handle);
    }
    const roundTrip = fs.readFileSync(probe, "utf-8") === "probe";
    fs.rmSync(probe, { force: true });
    dlog("main", "session root writability probe", { nativeRoot, writable: roundTrip });
    if (!roundTrip) dlog("main", "session root probe round-trip mismatch — session writes may not persist", { nativeRoot });
  } catch (err) {
    dlog("main", "session root is NOT writable — chat history will not persist across restarts", {
      nativeRoot,
      error: errMsg(err),
    });
  }

  // Session-log retention (§ H16 from the pre-merge review): retired-harness
  // session logs accumulate indefinitely — a heavy user (~20 sessions/day)
  // grows GBs per year with no ceiling. Sweep at boot + every 24h thereafter.
  // Default budget 90 days; overridable via CAIRN_SESSION_MAX_AGE_DAYS env
  // var (mostly for tests / power users). The sweep is best-effort:
  // fs failures are logged and don't block boot.
  try {
    const { pruneSessionLogs, pruneAttachments } = await import("./lib/artifact-hygiene");
    const runSessionSweep = () => {
      try {
        const res = pruneSessionLogs(sessionRoot);
        if (res.removed > 0) {
          const mb = (res.bytesFreed / (1024 * 1024)).toFixed(1);
          console.log(`[session-hygiene] removed ${res.removed}/${res.scanned} old sessions (${mb} MB freed)`);
        }
        const att = pruneAttachments(path.join(userDataPath, "attachments"));
        if (att.removed > 0) {
          const mb = (att.bytesFreed / (1024 * 1024)).toFixed(1);
          console.log(`[session-hygiene] removed ${att.removed}/${att.scanned} old attachments (${mb} MB freed)`);
        }
      } catch (err) {
        console.warn("[session-hygiene] sweep failed:", (err as Error)?.message ?? err);
      }
    };
    // Defer boot sweep so it doesn't compete with the splash animation.
    setTimeout(runSessionSweep, 30_000);
    // Every 24h thereafter.
    setInterval(runSessionSweep, 24 * 60 * 60 * 1000).unref();
  } catch {
    // artifact-hygiene import is optional at this early stage; the sweep
    // just doesn't run and the app boots as before.
  }

  // ── Resolve workspace path ────────────────────────────────────────────
  const config = readWorkspaceConfig(userDataPath);
  const initialWorkspacePath = config
    ? config.workspacePath
    : path.join(userDataPath, "cairn"); // fallback while onboarding

  if (config) fs.mkdirSync(initialWorkspacePath, { recursive: true });

  // Register the asset:// protocol handler once. The workspace path it reads
  // is updated via setAssetWorkspacePath() — no re-registration needed.
  registerAssetProtocol();
  setAssetWorkspacePath(initialWorkspacePath);

  const initialDbPath = getDbPathForWorkspace(initialWorkspacePath);
  const initialDb = initDb(initialDbPath);
  // query_db runs its SQL in a separate process that is killed if a query runs too long,
  // so a slow query can't block this process (better-sqlite3 can't interrupt a statement).
  configureSqlWorker({
    command: process.execPath,
    args: [path.join(__dirname, "mcp", "tools", "sql-worker-main.js")],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    nativeBinding: ELECTRON_BINDING,
  });

  // ── Mutable context — swapped in reinitialise() without relaunching ──
  // getWin is a lazy getter so it works even though win is assigned after ctx.
  let _win: import("electron").BrowserWindow | null = null;
  const ctx: import("./ipc/handlers").DbContext = {
    db: initialDb,
    workspacePath: initialWorkspacePath,
    getWin: () => _win,
  };

  // Register IPC handlers before boot sequence (boot calls reindexNotes,
  // runAllPendingMigrations, etc. which need handler-level model resolution).
  registerIpcHandlers(ctx);
  registerPeopleHandlers(ctx);
  registerAgentHandlers(ctx);
  registerSpellcheckHandlers();
  registerToolsHandlers(ctx);
  registerToolBuilderHandlers(ctx);
  registerCommunityRegistryHandlers();
  registerGitHandlers(ctx);
  registerSessionRuntimeHandlers(ctx);
  registerChatPopoutHandlers(ctx);
  registerVoiceOverlayHandlers();

  // ── Splash + boot sequence ────────────────────────────────────────────
  // Create the splash window immediately so the user sees something while
  // update check, migrations, reindex, and notes sync run. The main window
  // is only created after the boot sequence completes (or errors).
  const splash = new BootSplash();
  splash.create();

  // Emit real progress for the pre-boot work that happens between splash
  // creation and runBootSequence. Without these events the splash sits at
  // 0% with "Starting…" until the first boot step fires. We intentionally
  // omit pct — boot-sequence.ts owns the full 0-100% range and sending a
  //数值 here would cause a backwards jump when migrations starts at 0%.
  splash.progress({ step: "migrations", label: "Opening database…" });

  // Resolve workspace ID from DB (may not exist on first launch / onboarding).
  const wsRow = initialDb.prepare(
    "SELECT id FROM workspaces ORDER BY created_at LIMIT 1",
  ).get() as { id?: string } | undefined;
  const workspaceId = wsRow?.id ?? "";

  splash.progress({ step: "migrations", label: "Registering handlers…" });

  let bootErrors: string[] = [];
  try {
    const result = await runBootSequence(splash, {
      db: initialDb,
      workspacePath: initialWorkspacePath,
      workspaceId,
      isDev,
    });
    bootErrors = result.errors;
  } catch (err) {
    bootErrors.push(errMsg(err));
  }

  // ── Create main window ─────────────────────────────────────────────────
  const win = createWindow(isDev);
  _win = win;

  // Close splash after the main window has finished loading its first page.
  // The main window is created hidden (show: false) so only the splash is
  // visible during boot. Once the renderer has painted, we send the final
  // "Ready" progress, wait 200ms for the CSS transition to animate, then
  // show the main window and close the splash.
  let splashClosed = false;
  const closeSplash = () => {
    // Idempotent: both did-finish-load and the 6s fallback call this, and the
    // window/splash may already be destroyed by the time a timer fires.
    if (splashClosed) return;
    splashClosed = true;
    try {
      splash.progress({ step: "done", label: "Ready", pct: 100 });
    } catch { /* splash already destroyed */ }
    setTimeout(() => {
      try {
        if (!win.isDestroyed()) win.show();
      } catch { /* window destroyed */ }
      try {
        splash.close();
      } catch { /* splash already destroyed */ }
    }, 200);
  };
  win.webContents.once("did-finish-load", () => {
    closeSplash();
    // Renderer is now loaded and its IPC listeners (incl. onOauthCallback) are
    // attached — safe to deliver any deep link that arrived during boot
    // (macOS open-url cold start, or a cairn:// URL in our own launch argv on
    // Windows/Linux).
    markRendererReadyForDeepLinks();
  });
  setTimeout(() => {
    closeSplash();
  }, 6000);

  // ── File watcher for external .md edits ──────────────────────────────
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  function notifyDbChanged() {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      if (!win.isDestroyed()) win.webContents.send("db:changed");
    }, 300);
  }

  startFileWatcher(initialWorkspacePath, initialDb, notifyDbChanged);

  // ── Reinitialise without relaunching ─────────────────────────────────
  // Called by app:initWorkspace when the user picks a workspace folder for
  // the first time. Swaps the DB and file watcher in place so the onboarding
  // wizard can continue without a full app restart.
  async function reinitialise(newWorkspacePath: string): Promise<void> {
    fs.mkdirSync(newWorkspacePath, { recursive: true });

    // Open the new DB
    const newDbPath = getDbPathForWorkspace(newWorkspacePath);
    const newDb = initDb(newDbPath);

    // Recover any notes on disk not yet in SQLite before swapping context. If
    // that fails, close the new database so the caller can clean up its files.
    closeOnFailure(newDb, () => syncNotesFromDisk(newDb, newWorkspacePath));

    // Swap context — all handlers read from ctx at call time
    ctx.db = newDb;
    ctx.workspacePath = newWorkspacePath;

    // The usage recorder holds its own module-level handle (it's called from
    // deep inside the streaming loop, with no ctx in scope), so it must be
    // re-pointed explicitly. Everything else in electron/ipc/* reads ctx.db at
    // call time, and the MCP poller re-targets itself from ctx on its next tick.
    initUsageRecorder(newDb);

    // Re-arm DB hygiene (auto-vacuum + periodic reclaim) for the new DB.
    const { runStartupHygiene } = await import("./lib/db-hygiene");
    runStartupHygiene(newDb);

    // Recover runs left in-flight by a previous process on this workspace.
    try { recoverInterruptedRuns(newDb); } catch { /* non-critical */ }

    // Restart file watcher on the new path
    startFileWatcher(newWorkspacePath, newDb, notifyDbChanged);

    // Point the asset:// handler at the new workspace (no re-registration needed)
    setAssetWorkspacePath(newWorkspacePath);

    // Sync status is held per process, not per database: start it over for the
    // workspace now open, or it shows the last one's state and last sync time.
    // (resetSyncStatus is bound below with the sync wiring; reinitialise only
    // runs from IPC, after that.)
    try {
      resetSyncStatus(newDb);
    } catch (err) {
      console.error("[sync] status refresh after workspace swap:", err);
    }

    // Tell the renderer to re-hydrate from the new DB
    if (!win.isDestroyed()) {
      win.webContents.send("db:changed");
    }
  }

  // ── Auto-updater (prod only) ──────────────────────────────────────────
  // The initial update check runs in the boot sequence (above). Here we only
  // register the event handlers for the in-app notification UI and set up the
  // 4-hour poller for updates released during the session.
  if (!isDev) {
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.on("update-available", (info) => {
      if (!win.isDestroyed()) sendIpcEvent(win.webContents, "updater:update-available", {
        version: info.version,
        // A string, or (with fullChangelog) one entry per version since the current one.
        releaseNotes: Array.isArray(info.releaseNotes)
          ? info.releaseNotes.map((n) => n.note).filter(Boolean).join("\n\n") || null
          : info.releaseNotes ?? null,
      });
    });

    autoUpdater.on("update-downloaded", () => {
      if (!win.isDestroyed()) sendIpcEvent(win.webContents, "updater:update-downloaded");
    });

    autoUpdater.on("error", (err) => {
      console.error("[updater]", err.message);
    });

    // Poll for updates every 4 hours (initial check was done in boot sequence).
    setInterval(() => autoUpdater.checkForUpdates().catch(() => {}), 4 * 60 * 60 * 1000);
  }

  // ── System tray ───────────────────────────────────────────────────────
  // The first window can be closed on macOS (the app stays alive) and the
  // dock recreates it via the activate handler — resolve lazily so the tray
  // and the global shortcut keep reaching a live window.
  const getMainWindow = (): BrowserWindow | null => {
    if (!win.isDestroyed()) return win;
    const open = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && isMainWindow(w));
    return open[0] ?? createWindow(isDev);
  };
  const { updateBadge } = createTray(getMainWindow);
  registerQuickCapture(getMainWindow);

  // ── Change-feed attribution ───────────────────────────────────────────
  // Record which renderer window produced each db:* write's feed rows, so the
  // change feed can skip them for that window (it already holds them).
  // Only quick handlers are attributed: a slow one (LLM summarize, reindex…)
  // spans time in which MCP/sync may also write, and claiming that whole range
  // as "own" would hide those changes from the window. Unattributed = treated
  // as external, which at worst costs one redundant row refresh.
  const OWN_WRITE_MAX_MS = 250;
  // The same window also discards any "what's new" baselines its own write
  // created (note_change_base) — your own edit isn't news.
  setWriteObserver({
    begin: () => ({ feed: changeFeedHead(ctx.db), base: noteChangeBaseHead(ctx.db) }),
    end: (token, senderId, elapsedMs) => {
      if (senderId === undefined) return;
      const { feed, base } = token as { feed: number; base: number };
      // Baselines: always discard what a renderer write created, however long
      // it took — highlighting your own save as "what's new" is worse than
      // occasionally missing a concurrent agent edit.
      discardNoteChangeBasesSince(ctx.db, base);
      if (elapsedMs > OWN_WRITE_MAX_MS) return;
      recordOwnWrite(ctx.db, feed, changeFeedHead(ctx.db), senderId);
    },
  });
  try { pruneNoteChangeBases(ctx.db); } catch { /* housekeeping only */ }

  // ── MCP notification poller ───────────────────────────────────────────
  const poller = startMcpNotificationPoller({
    getDb: () => ctx.db,
    getDbPath: () => getDbPathForWorkspace(ctx.workspacePath),
    win,
    updateBadge,
    onDbChanged: notifyDbChanged,
    // Only UI-visible changes (the change-feed head) reach the renderer; writes
    // to sync bookkeeping, usage, automation runs, embeddings… are ignored.
    getChangeHead: () => {
      pruneChangeFeed(ctx.db);
      return changeFeedHead(ctx.db);
    },
  });

  // ── Heartbeat scheduler (scheduled / recurring background automations) ──
  // Drives the `automations` table while the app is open. The runner is the
  // headless data-only knowledge agent (no bash / file-edit), so a background
  // run's blast radius stays bounded to Cairn entities. ctx.db is re-read on
  // every tick so a workspace reinitialise is transparent. Stopped on quit so
  // no background turns fire during teardown.
  //
  // Recover runs left in-flight by a previous process (crash / quit mid-turn /
  // dev reload): a stuck 'running' row would otherwise block the automation
  // forever via the scheduler's skip-on-overlap guard.
  try {
    const recovered = recoverInterruptedRuns(ctx.db);
    if (recovered > 0) console.log(`[heartbeat] recovered ${recovered} interrupted automation run(s)`);
  } catch (err) {
    console.warn("[heartbeat] failed to recover interrupted runs:", err);
  }

  // Coding sessions default to 'running' on creation and only flip to 'exited'
  // on a clean close, so a crash / quit / dev reload mid-session leaves a stale
  // 'running' row the session browser would paint as "active" forever. Flip any
  // orphaned rows to 'exited' — the loop set in the main process is the only
  // source of truth for genuinely-live sessions.
  try {
    const reconciled = reconcileInterruptedCodingSessions(ctx.db);
    if (reconciled > 0) console.log(`[session] reconciled ${reconciled} interrupted coding session(s)`);
  } catch (err) {
    console.warn("[session] failed to reconcile interrupted coding sessions:", err);
  }
  const heartbeatScheduler = new HeartbeatScheduler({
    dbGetter: () => ctx.db,
    runner: (run, automation) => runAutomation(
      {
        db: ctx.db,
        workspacePath: ctx.workspacePath,
        send: (channel, payload) => broadcastEvent(channel, payload),
      },
      run,
      automation,
    ),
    // The People layer starts a prep brief ahead of a 1:1 on the calendar (no-op while the preview is off).
    onTick: (_db, now) => {
      tickMeetingPreps({ db: ctx.db, workspacePath: ctx.workspacePath, send: (channel, payload) => broadcastEvent(channel, payload) }, now);
    },
    log: (msg) => console.log(msg),
  });
  heartbeatScheduler.start();

  // Shared reset — marks all notifications read + zeroes the badge. Called from
  // the renderer's "mark all read" (via the IPC handler's onBadgeClear). Unlike
  // before, window focus does NOT auto-clear — unread persists until the user
  // dismisses it in the notification center, so the sidebar bell stays accurate.
  function clearBadge() {
    markMcpNotificationsRead(ctx.db);
    updateBadge(0);
    poller.resetCount();
    if (!win.isDestroyed()) sendIpcEvent(win.webContents, "mcp:unread-count", 0);
  }

  // Register app:* and mcp:* IPC handlers (now that updateBadge is available)
  registerAppHandlers(ctx, userDataPath, updateBadge, reinitialise, clearBadge);

  // ── Desktop sync drain/sync wiring ───────────────────────────────────────
  // The sync engine + folder connect live in electron/sync. Here we drive it:
  //  - drain staged writes frequently (cheap; coalesces bursts),
  //  - periodically full-sync as the primary + safety-net path,
  //  - drain + sync on resume-from-sleep / window focus / before quit,
  // so nothing sits un-synced (JS timers pause during sleep — see the P1 note).
  // Writes from every path (renderer IPC, MCP, file-watcher) land in
  // sync_pending via the capture triggers, so a periodic drain catches them all
  // regardless of source — no per-write hook needed.
  // desktop-sync lives under electron/sync/** which is EXCLUDED from the
  // electron tsconfig (it's type-checked via tsconfig.shared.json to import the
  // repo-root shared engine). So it must be require()'d here, not statically
  // imported — the one remaining runtime require in this file.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const desktopSync = require("./sync/desktop-sync");
  const drainDesktop: (db: unknown) => number = desktopSync.drainDesktop;
  const syncDesktop: (db: unknown, projectNote?: (noteId: string, op: "put" | "delete") => void) => Promise<{ seeded: number; drained: number; peerOpsApplied: number; peerOpsRead: number; conflictCopies: number; connected: boolean; attachments?: { registered: number; published: number; fetched: number; pending: number; collisions: number } }> = desktopSync.syncDesktop;
  // True when the workspace syncs anywhere: a folder, or a service like Dropbox.
  const isSyncConnected: (db: unknown) => boolean = desktopSync.isSyncConnected;
  const setSyncStatusListener: (fn: ((s: SyncStatus) => void) | null) => void = desktopSync.setSyncStatusListener;
  const refreshSyncStatus: (db: unknown) => void = desktopSync.refreshSyncStatus;
  const resetSyncStatus: (db: unknown) => void = desktopSync.resetSyncStatus;

  // Push every sync-status transition (idle/syncing/offline + pending/conflict
  // counts) to the renderer so the title-bar indicator stays live.
  setSyncStatusListener((status) => {
    if (!win.isDestroyed()) sendIpcEvent(win.webContents, "sync:status", status);
  });

  // Project an inbound (synced) note change onto disk so the .md file stays in
  // lock-step with cairn.db — the desktop's normal dual-write, applied to edits
  // that arrive from the phone. Echo-suppressed so the file-watcher doesn't
  // re-import our own write as an external edit and loop it back into the DB.
  function projectNoteToDisk(noteId: string, op: "put" | "delete") {
    // Read INCLUDING tombstones: on an inbound `delete` the row is soft-deleted
    // (deleted_at set), and getNoteById() now filters those out — using it here
    // would return null and skip removing the orphaned .md file. We still want
    // the live row's data for a `put`.
    const note = getNoteByIdIncludingTombstoned(ctx.db, noteId);
    if (!note) return;
    suppressNextChange(noteId);
    const projectName = getProjectName(ctx.db, note.projectId);
    if (op === "delete" || note.deletedAt || note.archivedAt) {
      deleteNoteFile(ctx.workspacePath, projectName, note.id);
    } else {
      writeNoteFile(ctx.workspacePath, { ...note, projectName });
    }
    // NOTE: on a synced delete we intentionally do NOT physically delete the DB
    // row. The engine keeps it tombstoned (deleted_at set); getNotes() and the
    // other live reads filter `deleted_at IS NULL`, so it disappears from the UI
    // just the same. Physically deleting it here was a mistake: it left the row
    // absent, so every subsequent peer `delete` op re-applied (insertTombstoneShell
    // re-creates a shell → applied=true) and this projector re-ran, and the
    // physical delete fired the capture trigger OUTSIDE the engine's suppression
    // window — re-staging the delete on every sync (the "sent=31 never settles"
    // loop). Keeping the tombstone lets the staleness guard stop the re-apply.
  }
  // Register once so both the periodic loop and the manual sync:now IPC handler
  // re-emit .md files for inbound note changes.
  desktopSync.setNoteFileProjector(projectNoteToDisk);
  // Per-project sync: when this computer stops keeping some rows (a note moved
  // to a project it doesn't sync, or projects left out in Settings), remove
  // their files. The rows are already gone, so the watcher can't read this as a
  // delete. Note files are removed outright: each is a copy of a note the
  // other devices hold. Left-out project folders then go to the OS trash, since
  // they can still hold files Cairn doesn't sync.
  desktopSync.setScopeFileCleaner((rows: readonly RowOutOfScope[]) => {
    const droppedProjects = new Map<string, string>();
    for (const r of rows) {
      if (r.entity === "projects" && typeof r.row.name === "string") droppedProjects.set(r.entity_id, r.row.name);
    }
    const remainingNames = (ctx.db.prepare("SELECT name FROM projects").all() as Array<{ name: string }>).map((p) => p.name);
    for (const r of rows) {
      if (r.entity !== "notes") continue;
      const projectId = typeof r.row.project_id === "string" ? r.row.project_id : "";
      const projectName = droppedProjects.get(projectId) ?? getProjectName(ctx.db, projectId);
      suppressNextChange(r.entity_id);
      hardDeleteNoteFile(ctx.workspacePath, projectName, r.entity_id);
    }
    for (const name of droppedProjects.values()) deleteProjectNotesDir(ctx.workspacePath, name, remainingNames);
  });
  desktopSync.setAttachmentWorkspaceProvider(() => ctx.workspacePath);
  // A workspace set to sync through a service gets this computer's account for it (null when signed out).
  desktopSync.setServiceStoreProvider((service: string) =>
    service === "dropbox" ? getDropboxStore() : service === "s3" ? getS3Store() : null,
  );
  // People layer: keep meeting notes' attendees/date frontmatter in line with
  // attendee rows that arrived from other devices (no-op while the flag is off).
  // Notes whose write failed (or whose file wasn't there yet) are retried on
  // later ticks with growing gaps and never dropped (FrontmatterRetryQueue).
  const frontmatterRetries = new FrontmatterRetryQueue();
  desktopSync.setAppliedRowsHook((applied: readonly { entity: string; entity_id: string; op?: string }[]) => {
    // A project renamed on another device (the phone edits projects too): the
    // notes folder is keyed by the project name, so move it now rather than at
    // the next launch. Same heal the rename handler and boot run; a no-op when
    // every folder already matches.
    if (applied.some((a) => a.entity === "projects" && a.op !== "delete")) {
      try {
        reconcileProjectFolders(ctx.db, ctx.workspacePath);
      } catch (err) {
        console.error("[sync] project folder reconcile failed:", err);
      }
    }
    // Notes pulled from other devices: index their mentions, owned checklist
    // items and body meeting lines (database rows only, nothing is rewritten, so
    // it can't echo back). No-op while the flag is off.
    indexNotesPeople(ctx.db, applied.filter((a) => a.entity === "notes" && a.op !== "delete").map((a) => a.entity_id));
    const noteIds = frontmatterRetries.next(meetingNotesForSync(ctx.db, applied));
    if (noteIds.length === 0) return;
    const { failed } = refreshMeetingFrontmatter(ctx.db, ctx.workspacePath, noteIds, suppressNextChange);
    frontmatterRetries.report(noteIds, failed);
  });

  // Clean up NESTED conflict-copy junk (`…_conflict_…_conflict_…`) left by the
  // old "conflict copy of a conflict copy" bug — an exploding pile that churned
  // as perpetual pending deletes ("N pending never settles"). Tombstoning MUST
  // go through the sync engine (fresh HLC) so the delete wins over the peer's
  // re-broadcast and BOTH devices converge; a raw physical delete would be
  // re-created from the peer's oplog. Best-effort; also drops their .md.
  //
  // Runs AFTER a sync has imported peer ops (not just at startup), because the
  // junk often lives only in the PEER's oplog and doesn't exist locally until
  // it's pulled in — a startup-only pass would miss it this session. Loops (with
  // a safety cap) so a batch that surfaces mid-session still converges. Returns
  // how many it tombstoned.
  function cleanupNestedConflictCopies(): number {
    let total = 0;
    try {
      if (!isSyncConnected(ctx.db)) return 0; // no peer to converge with
      // Each pass tombstones the current candidates (which then drop out of the
      // deleted_at-filtered finder); a handful of passes covers anything that
      // becomes visible as prior tombstones settle. Cap guards against a bug.
      for (let pass = 0; pass < 5; pass++) {
        const nested = findNestedConflictCopies(ctx.db);
        if (nested.length === 0) break;
        const n = desktopSync.tombstoneNotesViaSync(ctx.db, nested.map((r: { id: string }) => r.id));
        for (const r of nested) {
          try {
            deleteNoteFile(ctx.workspacePath, getProjectName(ctx.db, r.projectId), r.id);
          } catch { /* file may already be gone */ }
        }
        total += n;
      }
      if (total > 0) {
        console.log(`[sync] Tombstoned ${total} nested conflict-copy note(s) (junk cleanup).`);
      }
    } catch (err) {
      console.error("[sync] Nested conflict-copy cleanup failed:", err);
    }
    return total;
  }

  // One full sync at a time: the 30s interval, window focus and power resume
  // can all fire while a round is still awaiting folder I/O. Overlapping rounds
  // are safe (engine work is transactional) but duplicate the read/write of the
  // whole oplog, so a request that lands mid-round joins it instead — the next
  // tick picks up anything it would have seen. The exception is quit: nothing
  // comes after it, so it queues one more round to publish edits drained after
  // the in-flight round started. Returns a promise the quit gate can await.
  let fullSyncInFlight: Promise<void> | null = null;
  let fullSyncRerun = false;
  function runFullSync(reason: string): Promise<void> {
    if (fullSyncInFlight) {
      if (reason === "before-quit") fullSyncRerun = true;
      return fullSyncInFlight;
    }
    fullSyncInFlight = (async () => {
      try {
        do {
          fullSyncRerun = false;
          await runFullSyncOnce(reason);
        } while (fullSyncRerun);
      } finally {
        fullSyncInFlight = null;
      }
    })();
    return fullSyncInFlight;
  }
  async function runFullSyncOnce(reason: string) {
    try {
      if (!isSyncConnected(ctx.db)) {
        // Device Sync not enabled: do nothing. We deliberately DON'T drain here —
        // building the oplog while disconnected is wasted work and grows
        // sync_oplog for users who never sync. sync_pending simply accumulates
        // (cheap: entity/id/op rows) and is superseded by backfill() on first
        // connect, which seeds the whole workspace from current table state.
        return;
      }
      const r = await syncDesktop(ctx.db);
      // After peer ops are imported, sweep any nested conflict-copy junk that
      // arrived from the peer (it only exists locally once pulled in). If it
      // tombstoned anything, publish those deletes so the peer converges too.
      const cleaned = r.peerOpsApplied > 0 ? cleanupNestedConflictCopies() : 0;
      if (cleaned > 0) await syncDesktop(ctx.db);
      // Only log when something real happened (seeded / sent / actually applied).
      // A converged sync that merely READS the peer snapshot (peerOpsRead > 0 but
      // peerOpsApplied === 0) is silent — that steady read is normal, not a loop.
      const att = r.attachments;
      if (att && (att.registered || att.published || att.fetched || att.collisions)) {
        console.log(`[sync] ${reason}: attachments registered=${att.registered} published=${att.published} fetched=${att.fetched} pending=${att.pending} collisions=${att.collisions}`);
      }
      if (r.seeded || r.drained || r.peerOpsApplied) {
        console.log(`[sync] ${reason}: seeded=${r.seeded} sent=${r.drained} applied=${r.peerOpsApplied} (read=${r.peerOpsRead}) conflicts=${r.conflictCopies}`);
        // If peers changed our data, tell the renderer to re-hydrate.
        if (r.peerOpsApplied > 0 && !win.isDestroyed()) win.webContents.send("db:changed");
      }
    } catch (err) {
      console.error(`[sync] ${reason} failed:`, err);
    }
  }

  // Wire the background-sync lifecycle (timers + power/focus/quit listeners) in
  // one place so the bookkeeping is isolated from the surrounding window setup.
  async function wireBackgroundSync(): Promise<void> {
    // Frequent cheap drain (turns staged writes into oplog ops) — only while a
    // sync folder is connected. When disabled, skip it so the oplog isn't built.
    const drainInterval = setInterval(() => {
      try {
        if (!isSyncConnected(ctx.db)) return;
        const drained = drainDesktop(ctx.db);
        if (drained > 0) {
          // Reflect the updated pending/conflict counts in the title-bar indicator.
          refreshSyncStatus(ctx.db);
        }
      } catch (err) { console.error("[sync] drain:", err); }
    }, 5_000);
    if (typeof drainInterval.unref === "function") drainInterval.unref();
    // Full folder sync (publish + reconcile peers) as the primary + safety net.
    const syncInterval = setInterval(() => runFullSync("periodic"), 30_000);

    // Resume from sleep / focus / quit — timers may have been paused.
    const { powerMonitor } = await import("electron");
    powerMonitor.on("resume", () => runFullSync("resume"));
    win.on("focus", () => runFullSync("focus"));
    let quitSyncStarted = false;
    app.on("before-quit", () => {
      // before-quit fires again on the re-quit after the shutdown gate below;
      // publish once. The gate awaits `quitSyncWork` (bounded by its timeout),
      // so the last edits actually reach the sync folder before exit.
      if (!quitSyncStarted) {
        quitSyncStarted = true;
        try {
          if (isSyncConnected(ctx.db)) { drainDesktop(ctx.db); quitSyncWork = runFullSync("before-quit"); }
        } catch { /* ignore */ }
      }
      // Stop the heartbeat scheduler so no background automation fires during teardown.
      try { heartbeatScheduler.stop(); } catch { /* ignore */ }
      clearInterval(drainInterval);
      clearInterval(syncInterval);
    });

    // Initial sync shortly after boot (lets the workspace settle first).
    setTimeout(() => runFullSync("startup"), 3_000);
    // Publish the initial status immediately so the indicator reflects
    // connected/disabled + any existing conflict copies on launch.
    try { refreshSyncStatus(ctx.db); } catch { /* ignore */ }
  }
  await wireBackgroundSync();

  // The LAN "Mobile Access" server is gone; drop its PIN and session tokens from disk.
  for (const file of ["mobile-config.json", "mobile-sessions.json"]) {
    fs.rm(path.join(userDataPath, file), { force: true }, () => {});
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(isDev);
  });
});

// Synchronous child-process teardown shared by both quit paths: kill
// processes that would otherwise linger (and block the relaunching
// version's ports) without waiting on anything async.
function teardownChildProcesses(): void {
  // Kill any bash child processes that are still running so they don't linger
  killTrackedBashProcesses();
  // Terminate the embeddings worker child process (HTTP server) so it doesn't linger
  void disposeEmbeddingsWorker();
  // Terminate the unified runtime process (embeddings + LLM proxy)
  runtime.stopRuntimeSync();
  // Voice mode's speech and listening processes
  stopVoiceWorker();
  // query_db's SQL process
  stopSqlWorker();
  killPhonon();
}

app.on("before-quit", (event) => {
  if (shutdownComplete) return;
  if (isUpdaterQuitRequested()) {
    // Explicit update install (boot-sequence / updater:install): the
    // installer is staged and quitAndInstall already quit — never veto this
    // quit with preventDefault, just run the sync teardown and exit fast.
    // (The passive autoInstallOnAppQuit path needs no flag: electron-updater
    // hooks the later `quit` event, so the async gate below runs first and
    // the install proceeds on the re-quit.)
    teardownChildProcesses();
    shutdownComplete = true;
    return;
  }
  event.preventDefault();
  if (shutdownStarted) return;
  shutdownStarted = true;
  void (async () => {
    try {
      // Let the other before-quit listeners (registered later, e.g. the Device
      // Sync final publish) run first so their work can be awaited below.
      await new Promise((resolve) => setImmediate(resolve));
      // Fail-open on a timer so a hung turn (or an unreachable sync folder)
      // can never wedge the quit: the dev supervisor uses the same 5s
      // force-kill window on restart.
      await Promise.race([
        Promise.all([Promise.resolve().then(shutdownEngine), quitSyncWork ?? Promise.resolve()]),
        new Promise((resolve) => setTimeout(resolve, 5000)),
      ]);
    } catch (err) {
      console.error("[main] agent host shutdown failed:", err);
    }
    teardownChildProcesses();
    shutdownComplete = true;
    app.quit();
  })();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
