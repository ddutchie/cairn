/**
 * Cairn — IPC handler registry (orchestrator).
 *
 * Previously a 1054-line god-file mixing 7 domains + 3 large inline templates
 * (the PDF HTML template, the OG scraper, and the `db:flow:node:summarize` BFS).
 * Split per-domain in P2 of the cleanup plan — this file now just calls each
 * module's `registerXxxHandlers()` function.
 *
 * Public exports preserved for `main.ts`:
 *   - `DbContext` (re-exported from `./result-helpers`)
 *   - `registerIpcHandlers(ctx)` — db + chat + flow + ai + llama + graph channels.
 *     Registered from `main.ts:188`.
 *   - `registerAppHandlers(ctx, userDataPath, updateTrayBadge, onReinitialise, onBadgeClear)`
 *     — app-level channels (workspace setup, theme, PDF, URL fetch,
 *     migrations, settings, updater). Registered from `main.ts:286`.
 *
 * Channel naming convention: "db:<entity>:<action>" for DB CRUD; "app:<feature>"
 * for app-level; "<feature>:<action>" for everything else (`llama:*`,
 * `ai:*`, `updater:*`, `mcp:*`).
 */

import { app, dialog } from "electron";
import fs from "fs";
import path from "path";

import { registerContractHandle } from "./registry";
import { handle, type DbContext } from "./result-helpers";
export { type DbContext } from "./result-helpers";

// Per-domain registrars
import { registerDbHandlers } from "./db-handlers";
import { registerChatDbHandlers } from "./chat-db-handlers";
import { registerChatSessionHandlers } from "./chat-session";
import { registerSessionHandlers } from "./session-handlers";
import { registerFlowHandlers } from "./flow-handlers";
import { registerAiHandlers } from "./ai-handlers";
import { registerCaptureHandlers } from "./capture-handlers";
import { registerAiPrivacyHandlers } from "./ai-privacy-handlers";
import { registerNoteWriteHandlers } from "./note-write-handlers";
import { registerGraphHandlers } from "./graph-handlers";
import { registerEmbeddingsHandlers } from "./embeddings-handlers";
import { registerRuntimeHandlers } from "./runtime-handlers";
import { registerArcadeHandlers } from "./arcade-handlers";
import { registerVoiceHandlers } from "./voice-handlers";
import { registerChatHandler } from "./chat-handlers";
import { registerPdfExportHandler } from "./pdf-export";
import { registerMarkdownExportHandler } from "./markdown-export";
import { registerUrlMetadataHandler } from "./url-metadata-handlers";
import { registerMigrationHandlers } from "./migration-handlers";
import { registerSettingsHandlers } from "./settings-handlers";
import { registerUserStyleHandlers } from "./user-style-handlers";
import { registerUsageHandlers } from "./usage-handlers";
import { initUsageRecorder } from "../lib/usage-recorder";
import { runStartupHygiene } from "../lib/db-hygiene";
import { markUpdaterQuitRequested } from "../lib/updater-quit";

import { readWorkspaceConfig, writeWorkspaceConfig, listKnownWorkspaces, rememberWorkspaceName, forgetWorkspace, getDbPathForWorkspace } from "../workspace-config";
import { markMcpNotificationsRead } from "../db/queries";
import * as q from "../db/queries";
import { deleteNoteFile, importVaultProjects, previewVaultImport, saveImportExclusions, setImportUnmanaged, syncNotesFromDisk, rollbackImport } from "../notes-files";
import { commitWithNoteFile } from "../lib/note-commit";
import { suppressNextChange } from "../file-watcher";
import { getProjectName } from "./result-helpers";
import { broadcastEvent } from "./registry";
import { getDropboxStatus, signInWithDropbox, signOutOfDropbox } from "../lib/dropbox-account";
import { forgetS3Bucket, getS3Status, saveS3Bucket } from "../lib/s3-account";

/**
 * Register the DB + chat + flow + ai + llama + graph IPC handlers.
 * Called from main.ts once the DB context is established.
 */
export function registerIpcHandlers(ctx: DbContext): void {
  // Point the LLM usage recorder at the current DB (swapped on workspace change).
  initUsageRecorder(ctx.db);
  registerDbHandlers(ctx);
  registerChatHandler(ctx);
  registerChatDbHandlers(ctx);
  registerChatSessionHandlers(ctx);
  registerUserStyleHandlers(ctx);
  registerSessionHandlers(ctx);
  registerFlowHandlers(ctx);
  registerAiHandlers(ctx);
  registerCaptureHandlers(ctx);
  registerAiPrivacyHandlers();
  registerNoteWriteHandlers(ctx);
  registerGraphHandlers(ctx);
  registerEmbeddingsHandlers(ctx);
  registerRuntimeHandlers(ctx);
  registerArcadeHandlers();
  registerVoiceHandlers();
  registerUsageHandlers(ctx);

  // DB file-size hygiene: switch to incremental auto-vacuum + reclaim bloat
  // (re-armed on every registration, including after a workspace re-init).
  runStartupHygiene(ctx.db);
}

/**
 * Register app-level IPC handlers (workspace setup, theme, PDF,
 * URL fetch, migrations, settings, updater). Called from main.ts after the
 * workspace is selected.
 */
export function registerAppHandlers(
  ctx: DbContext,
  userDataPath: string,
  updateTrayBadge: (count: number) => void,
  onReinitialise?: (newWorkspacePath: string) => Promise<void>,
  /** Called when the badge is cleared from the renderer — resets poller count too. */
  onBadgeClear?: () => void,
): void {
  // ── Workspace folder selection / setup ────────────
  registerContractHandle("app:selectWorkspaceFolder", async () => {
    return handle(async () => {
      const result = await dialog.showOpenDialog({
        // title renders on all platforms; message is macOS-only and silently ignored on Windows
        title: "Select a folder where Cairn will store your notes and database.",
        buttonLabel: "Use This Folder",
        properties: ["openDirectory", "createDirectory"],
      });
      if (result.canceled || result.filePaths.length === 0) return null;
      return result.filePaths[0];
    });
  });

  registerContractHandle("app:getWorkspacePath", () => handle(() =>
    readWorkspaceConfig(userDataPath)?.workspacePath ?? null
  ));

  registerContractHandle("app:needsWorkspaceSetup", () => handle(() =>
    readWorkspaceConfig(userDataPath) === null
  ));

  // Dev-mode flag for dev-gated UI (MCP engine-path spike toggle). True when
  // running unpackaged (local dev / dev build); always false in the release.
  registerContractHandle("app:isDev", () => handle(() => !app.isPackaged));

  // Merge a partial update into theme.json without clobbering the other keys.
  // theme.json holds BOTH `theme` and `accent` so the boot splash can restore
  // them; writing one setting must preserve the other (see app:setTheme /
  // app:setAccent below).
  const mergeThemeFile = (patch: Record<string, unknown>) => {
    const themeFile = path.join(userDataPath, "theme.json");
    let existing: Record<string, unknown> = {};
    try {
      if (fs.existsSync(themeFile)) existing = JSON.parse(fs.readFileSync(themeFile, "utf8"));
    } catch {
      // ignore malformed file — overwrite below
    }
    fs.writeFileSync(themeFile, JSON.stringify({ ...existing, ...patch }), "utf8");
  };

  registerContractHandle("app:setTheme", (_e, theme) => handle(() => {
    mergeThemeFile({ theme });
    // On Windows, update the native title bar overlay to match the new theme.
    // Use --surface values (not backgroundColor) to match TitleBar's bg-[var(--surface)].
    // height:39 not 40 — Windows 1px window border makes 40 clip the border-b below the bar.
    if (process.platform === "win32") {
      const activeWin = ctx.getWin();
      if (activeWin && !activeWin.isDestroyed()) {
        const surface = theme === "light" ? "#ffffff" : "#141414";
        activeWin.setTitleBarOverlay({ color: surface, symbolColor: "#888888", height: 39 });
      }
    }
  }));

  registerContractHandle("app:setAccent", (_e, accent) => handle(() => {
    // Persist the accent id alongside the theme so the next boot's splash can
    // render the right accent. Merge into the existing theme.json.
    mergeThemeFile({ accent });
  }));

  registerContractHandle("app:initWorkspace", (_e, { workspacePath: newPath, excludedFolders }) => handle(async () => {
    // Complete the filesystem setup BEFORE persisting the workspace path: if
    // mkdir / exclusion config / re-init fails, the old workspace stays the
    // active one rather than committing a half-initialised path.
    fs.mkdirSync(newPath, { recursive: true });
    if (Array.isArray(excludedFolders)) saveImportExclusions(newPath, excludedFolders);
    if (onReinitialise) {
      await onReinitialise(newPath);
    }
    writeWorkspaceConfig(userDataPath, newPath);
    return { ok: true };
  }));

  // ── Known workspaces (Settings → General switcher) ──────────────────────
  // Every folder opened through app:initWorkspace / app:switchWorkspace / a
  // sync join is remembered in workspace-config.json, so switching back needs
  // no folder dialog. Each folder keeps its own cairn.db; nothing is merged.
  registerContractHandle("app:listWorkspaces", () => handle(() => {
    // Record the open workspace's current name so the list shows it after a rename.
    const open = q.getAllWorkspaces(ctx.db)[0];
    if (open?.name) rememberWorkspaceName(userDataPath, ctx.workspacePath, open.name);
    return listKnownWorkspaces(userDataPath).map((w) => ({
      path: w.path,
      name: w.name ?? null,
      lastOpenedAt: w.lastOpenedAt ?? null,
      current: path.resolve(w.path) === path.resolve(ctx.workspacePath),
      exists: fs.existsSync(getDbPathForWorkspace(w.path)),
    }));
  }));

  registerContractHandle("app:switchWorkspace", (_e, { workspacePath: target }) => handle(async () => {
    // Only an existing workspace: an empty folder goes through app:initWorkspace
    // (onboarding / Open folder), which sets up a new one.
    if (!fs.existsSync(getDbPathForWorkspace(target))) {
      throw new Error("That folder no longer holds a Cairn workspace. It may have been moved or deleted.");
    }
    // Without the swap, persisting the folder would only change the next launch.
    if (!onReinitialise) throw new Error("Switching workspaces isn't available yet.");
    const previous = ctx.workspacePath;
    // Keep the outgoing workspace's latest name (it may have been renamed since
    // the list was read), so the list shows it correctly after the switch.
    try {
      const outgoing = q.getAllWorkspaces(ctx.db)[0];
      if (outgoing?.name) rememberWorkspaceName(userDataPath, previous, outgoing.name);
    } catch {
      /* the name is only a label; switching matters more */
    }
    await onReinitialise(target);
    try {
      writeWorkspaceConfig(userDataPath, target);
    } catch (err) {
      // Next launch would still open the previous workspace, so go back to it now.
      await onReinitialise(previous);
      throw err;
    }
    return { ok: true as const };
  }));

  registerContractHandle("app:forgetWorkspace", (_e, { workspacePath: target }) => handle(() => {
    forgetWorkspace(userDataPath, target);
    return { ok: true as const };
  }));

  // Re-scan the current workspace for on-disk projects and notes. Used by the
  // onboarding wizard AFTER the workspace record is created (the first scan in
  // reinitialise runs before createWorkspace, so it can't auto-create projects
  // yet — this catches the vault's folders once a workspace exists). Also useful
  // as a manual "refresh from disk" action. Returns the number of projects the
  // scan auto-created from folders.
  //
  // workspaceId identifies the workspace that owns ctx.workspacePath so
  // discovered projects attach to it — the caller (onboarding) knows the id of
  // the workspace it just created. When omitted, importVaultProjects falls back
  // to the oldest workspace.
  registerContractHandle("app:rescanWorkspace", (_e, { workspaceId, excludedFolders, reimport }: { workspaceId?: string; excludedFolders?: string[]; reimport?: boolean } = {}) => handle(() => {
    if (Array.isArray(excludedFolders)) saveImportExclusions(ctx.workspacePath, excludedFolders);
    // The user reviewed the preview and asked for this import, which overrides
    // an earlier "undo import" on this folder. Background scans never pass this.
    if (reimport) setImportUnmanaged(ctx.workspacePath, false);
    // Snapshot the live project ids BEFORE the scan so we can report exactly
    // which projects the import newly created (for the onboarding summary).
    const beforeIds = new Set(
      (ctx.db.prepare("SELECT id FROM projects WHERE archived_at IS NULL").all() as { id: string }[])
        .map((r) => r.id),
    );
    // Run the discovery pass once and capture its count. syncNotesFromDisk below
    // also calls importVaultProjects, but by then every folder already maps to a
    // project so it short-circuits before any tree walk (idempotent no-op) — it
    // then imports the notes into those projects.
    const created = importVaultProjects(ctx.db, ctx.workspacePath, workspaceId);
    syncNotesFromDisk(ctx.db, ctx.workspacePath, workspaceId);

    // Report the newly-created projects with their imported note counts so the
    // onboarding wizard can show "we found these projects" instead of prompting
    // to create one.
    const createdProjects = (
      ctx.db.prepare("SELECT id, name FROM projects WHERE archived_at IS NULL ORDER BY created_at").all() as
        { id: string; name: string }[]
    )
      .filter((p) => !beforeIds.has(p.id))
      .map((p) => ({
        id: p.id,
        name: p.name,
        noteCount: (ctx.db.prepare(
          "SELECT COUNT(*) AS n FROM notes WHERE project_id = ? AND type = 'note' AND archived_at IS NULL AND deleted_at IS NULL",
        ).get(p.id) as { n: number }).n,
      }));

    const activeWin = ctx.getWin();
    if (activeWin && !activeWin.isDestroyed()) {
      activeWin.webContents.send("db:changed");
    }
    return { projectsCreated: created, createdProjects };
  }));

  // Undo an import: remove the projects it created (and their notes) WITHOUT
  // tombstoning them to sync peers, strip Cairn frontmatter from the adopted
  // files (preserving the user's own), and mark the vault un-managed so nothing
  // is re-adopted. Offered on the rescan result, immediately after import.
  registerContractHandle("app:rollbackImport", (_e, { projectIds }: { projectIds?: string[] } = {}) => handle(() => {
    const removedNotes = rollbackImport(ctx.db, ctx.workspacePath, projectIds ?? []);
    const activeWin = ctx.getWin();
    if (activeWin && !activeWin.isDestroyed()) {
      activeWin.webContents.send("db:changed");
    }
    return { removedNotes, ok: true };
  }));

  // Read-only recursive preview of a folder before onboarding adopts it. No
  // frontmatter or config is written until rescanWorkspace is confirmed.
  registerContractHandle("app:probeWorkspaceFolder", (_e, { folder }) => handle(() => {
    // A blank/non-string folder must not reach previewVaultImport — its
    // path.join("", ".obsidian") would resolve against the process CWD and could
    // misreport an unrelated directory as a vault. Return a literal empty preview.
    if (!folder || typeof folder !== "string") {
      return { isObsidianVault: false, vaultName: "Notes", noteCount: 0, skippedCount: 0, projects: [], excludedFolders: [] };
    }
    return previewVaultImport(folder);
  }));

  // ── App paths (for MCP config generation) ─────────
  registerContractHandle("app:mcpServerPath", () => handle(() => {
    const appPath = app.getAppPath();
    const unpackedPath = appPath.replace(/\.asar$/, ".asar.unpacked");
    // Every packaged app ships exactly ONE MCP binary for its arch, named
    // canonically per platform (the afterPack hook renames the arch-specific
    // macOS build to `cairn-mcp`). So this is a straight platform switch.
    const binaryName = process.platform === "win32" ? "cairn-mcp.exe"
      : process.platform === "linux" ? "cairn-mcp-linux"
        : "cairn-mcp";
    return path.join(unpackedPath, "dist-mcp", binaryName);
  }));

  // ── Latest changelog ───────────────────────────────
  registerContractHandle("app:latestChangelog", () => handle(() => {
    // In dev, app.getAppPath() points to dist-electron/ — walk up to repo root instead.
    // In packaged builds, changelogs/ is bundled inside the asar alongside dist-electron/.
    const changelogsDir = app.isPackaged
      ? path.join(app.getAppPath(), "changelogs")
      : path.join(__dirname, "..", "changelogs");
    if (!fs.existsSync(changelogsDir)) return null;
    const files = fs.readdirSync(changelogsDir)
      .filter((f) => /^v\d+\.\d+\.\d+\.md$/.test(f));
    if (files.length === 0) return null;
    // Sort by semver descending and pick the highest
    files.sort((a, b) => {
      const parse = (f: string) => f.replace(/^v/, "").replace(/\.md$/, "").split(".").map(Number);
      const [aMaj, aMin, aPatch] = parse(a);
      const [bMaj, bMin, bPatch] = parse(b);
      return bMaj - aMaj || bMin - aMin || bPatch - aPatch;
    });
    return fs.readFileSync(path.join(changelogsDir, files[0]), "utf8");
  }));

  // ── Reset all data — wipe every table then relaunch ──────────────────────
  registerContractHandle("app:reset", () => handle(() => {
    const tables = [
      "chat_threads", "mcp_notifications",
      // People layer (synced tables + device-local caches).
      "note_mentions", "meeting_attendees", "person_edges", "meetings", "people", "note_action_items", "person_profile_cache",
      "task_cards", "board_columns", "notes", "tags", "projects", "workspaces",
    ];
    for (const t of tables) {
      ctx.db.prepare(`DELETE FROM ${t}`).run();
    }
    app.relaunch();
    app.quit();
  }));

  // ── Relaunch (used after workspace init to re-open DB at correct path) ──
  registerContractHandle("app:relaunch", () => handle(() => {
    app.relaunch();
    app.quit();
  }));

  // ── Auto-updater install ───────────────────────────
  registerContractHandle("updater:install", () => handle(() => {
    // Dynamically require to avoid issues in dev where autoUpdater isn't active.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { autoUpdater } = require("electron-updater");
    // Flag first so main.ts's before-quit gate takes the updater fast path
    // instead of vetoing the staged install.
    markUpdaterQuitRequested();
    autoUpdater.quitAndInstall();
  }));

  // ── MCP notification handler ───────────────────────
  registerContractHandle("mcp:markNotificationsRead", () => handle(() => {
    markMcpNotificationsRead(ctx.db);
    updateTrayBadge(0);
    onBadgeClear?.();
  }));

  // ── Delegated registrars ──────────────────────────
  // PDF export + URL metadata (each module owns its own channel registration).
  registerPdfExportHandler(ctx);
  registerMarkdownExportHandler(ctx);
  registerUrlMetadataHandler();

  // Migration tool (Obsidian → Cairn import).
  registerMigrationHandlers(ctx);

  // Cached AI/agent/theme/fontScale settings.
  registerSettingsHandlers();

  // Desktop sync (folder connect + manual sync). Registered here so it shares
  // the app DB context. Drain/periodic triggers are wired in main.ts.
  // Lazy require with no static type reference: electron/sync/* imports the
  // repo-root shared engine, outside this tsconfig's rootDir. A `typeof import`
  // would still pull it into the program, so we keep it fully dynamic; esbuild
  // resolves the require at build time.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const syncHandlers = require("../sync/sync-handlers");
  syncHandlers.registerSyncHandlers(
    {
      // Live getter, not a snapshot — `reinitialise()` swaps ctx.db on workspace
      // change and a captured handle would keep reading the abandoned DB.
      get db() { return ctx.db; },
      getWin: ctx.getWin,
      // Apply a conflict resolution to the DB row AND its .md file, mirroring the
      // db:note:update / db:note:delete handlers (echo-suppressed so the file
      // watcher doesn't re-import our own write).
      conflictDeps: {
        updateNoteBody: (id: string, title: string, content: string) => {
          suppressNextChange(id);
          commitWithNoteFile(
            ctx.db,
            ctx.workspacePath,
            () => q.updateNote(ctx.db, id, { title, content }),
            (note) => ({ ...note, projectName: getProjectName(ctx.db, note.projectId) }),
          );
        },
        deleteNoteRow: (id: string) => {
          const note = q.getNoteById(ctx.db, id);
          suppressNextChange(id);
          q.deleteNote(ctx.db, id);
          if (note) {
            deleteNoteFile(ctx.workspacePath, getProjectName(ctx.db, note.projectId), id);
          }
        },
      },
      broadcastDbChanged: () => broadcastEvent("db:changed", null),
      // Joining a workspace from the sync folder swaps onto a new local folder.
      getWorkspacePath: () => ctx.workspacePath,
      reinitialise: async (workspacePath: string) => {
        if (!onReinitialise) throw new Error("Switching workspaces isn't available yet.");
        await onReinitialise(workspacePath);
      },
      persistWorkspace: (workspacePath: string) => writeWorkspaceConfig(userDataPath, workspacePath),
      // The Dropbox sign-in lives in electron/lib (keychain, browser, loopback).
      dropbox: {
        status: getDropboxStatus,
        signIn: signInWithDropbox,
        signOut: signOutOfDropbox,
      },
      // The S3 bucket and keys live in electron/lib (keychain).
      s3: {
        status: getS3Status,
        save: saveS3Bucket,
        forget: forgetS3Bucket,
      },
    },
    registerContractHandle,
    handle,
  );
}
