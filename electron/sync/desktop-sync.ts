/**
 * Desktop sync manager.
 *
 * Instantiates the shared SyncEngine on the app DB and drives the synced-folder
 * round-trip (plan §3/§4) using the Node transport:
 *
 *   drainPending -> backfill (first run) -> write own oplog -> read peers ->
 *   applyRemote -> re-publish
 *
 * The sync folder is a user-chosen directory (typically iCloud Drive/…/Cairn)
 * shared with the mobile app. We ONLY read/write oplog-<deviceId>.ndjson files
 * there — never the binary cairn.db.
 *
 * Drain hooks (see wireDesktopSyncDrainTriggers in main.ts):
 *   - post-write (debounced) - primary
 *   - periodic setInterval    - safety net
 *   - powerMonitor 'resume' / window focus / before-quit - catch missed timers
 */

import type Database from "better-sqlite3";
import { SyncEngine, type OplogEntry } from "../../shared/sync/engine";
import { compareHlc } from "../../shared/sync/hlc";
import type { ProjectScope } from "../../shared/sync/scope";
import type { SyncableTable } from "../../shared/sync/schema";
import { publishOplog, readPeerOplogs, removeWorkspaceFromStore, clearRemovalMarker } from "../../shared/sync/store-transport";
import { FolderStore } from "../../shared/sync/folder-store";
import type { SyncStore } from "../../shared/sync/store";
import { inspectConflict, cleanConflictTitle } from "../../shared/sync/conflict";
import { errMsg } from "../host-shared/errors";
import { registerAttachments, syncAttachments, type AttachmentSyncResult } from "./attachments";
import type {
  ConflictCopy,
  DesktopSyncResult,
  SyncPendingBreakdown,
  SyncProjectScopeChange,
  SyncProjectScopeInfo,
  SyncServiceName,
  SyncState,
  SyncStatus,
} from "../../shared/types/sync";

export type { ConflictCopy, DesktopSyncResult, SyncState, SyncStatus };


/**
 * Callback that projects a synced note change back onto disk (.md dual-write).
 * main.ts supplies this (it owns workspacePath + the notes-io/file-watcher
 * modules); desktop-sync stays platform-light. `op` is 'put' (write/rewrite the
 * .md) or 'delete' (remove the .md).
 */
export type NoteFileProjector = (noteId: string, op: "put" | "delete") => void;

// A projector registered once by main.ts, so BOTH the periodic sync loop and
// the manual sync:now IPC handler re-emit .md files for inbound note changes
// without each caller having to thread the callback through.
let _projector: NoteFileProjector | null = null;
export function setNoteFileProjector(fn: NoteFileProjector | null): void {
  _projector = fn;
}

/**
 * Called after every sync tick with the rows it applied (possibly none), so
 * main.ts can bring the People layer's `attendees` / `date` frontmatter in line
 * and retry writes that failed (people-files.ts).
 */
export type AppliedRowsHook = (applied: readonly { entity: string; entity_id: string; op: string }[]) => void;
let _appliedHook: AppliedRowsHook | null = null;
export function setAppliedRowsHook(fn: AppliedRowsHook | null): void {
  _appliedHook = fn;
}

/** A row this computer stopped keeping because it's outside the projects it syncs. */
export interface RowOutOfScope {
  entity: SyncableTable;
  entity_id: string;
  /** The row as it was just before it was removed. */
  row: Record<string, unknown>;
}

/**
 * Removes the files of rows this computer stopped keeping: a note that moved to
 * a project it doesn't sync, or the projects it was just told to leave out.
 * Registered by main.ts, which owns the workspace folder and the file watcher.
 */
export type ScopeFileCleaner = (rows: readonly RowOutOfScope[]) => void | Promise<void>;
let _scopeFileCleaner: ScopeFileCleaner | null = null;
export function setScopeFileCleaner(fn: ScopeFileCleaner | null): void {
  _scopeFileCleaner = fn;
}

// Workspace folder that holds attachment binaries. Registered once by main.ts
// (it owns ctx.workspacePath, which can change on workspace switch) so BOTH the
// periodic loop and the manual sync:now handler sync images without threading it.
let _workspacePathProvider: (() => string | null) | null = null;
export function setAttachmentWorkspaceProvider(fn: (() => string | null) | null): void {
  _workspacePathProvider = fn;
}

// ── live status (pushed to the renderer title-bar indicator) ────────────────

let _status: SyncStatus = {
  state: "disabled",
  pending: 0,
  conflicts: 0,
  lastSyncAt: null,
  connected: false,
};
let _statusListener: ((s: SyncStatus) => void) | null = null;

/** main.ts registers one listener that broadcasts `sync:status` to windows. */
export function setSyncStatusListener(fn: ((s: SyncStatus) => void) | null): void {
  _statusListener = fn;
}

/** Current snapshot (used by the sync:status IPC handler for initial fetch). */
export function getSyncStatus(): SyncStatus {
  return _status;
}

/** Merge a partial update into the status and notify the listener if it changed. */
function updateStatus(db: Database.Database, patch: Partial<SyncStatus>): void {
  const next: SyncStatus = { ..._status, ...patch };
  // Always refresh the derived counters from the DB so they can't drift.
  try {
    next.pending = pendingCount(db);
    next.conflicts = conflictCount(db);
  } catch {
    /* db unavailable mid-teardown — keep prior counters */
  }
  const changed =
    next.state !== _status.state ||
    next.pending !== _status.pending ||
    next.conflicts !== _status.conflicts ||
    next.lastSyncAt !== _status.lastSyncAt ||
    next.connected !== _status.connected;
  _status = next;
  if (changed && _statusListener) _statusListener(_status);
}

/** Recompute + broadcast status from current DB state (folder connect/disconnect, post-write). */
export function refreshSyncStatus(db: Database.Database): void {
  const connected = isSyncConnected(db);
  updateStatus(db, {
    connected,
    state: connected ? (_status.state === "syncing" ? "syncing" : _status.state === "offline" ? "offline" : "idle") : "disabled",
  });
}

/**
 * Start the status over for a database that was just opened (workspace switch
 * or join). The status lives in this process, not in the database, so without
 * a reset the newly opened workspace would show the previous one's last sync
 * time and syncing/offline state.
 */
export function resetSyncStatus(db: Database.Database): void {
  const connected = isSyncConnected(db);
  updateStatus(db, { connected, state: connected ? "idle" : "disabled", lastSyncAt: null });
}

/** Count of local writes staged but not yet drained into the oplog. */
export function pendingCount(db: Database.Database): number {
  const row = db.prepare("SELECT COUNT(*) c FROM sync_pending").get() as { c: number } | undefined;
  return row?.c ?? 0;
}

/**
 * Diagnostic breakdown of what is currently staged in sync_pending, grouped by
 * (entity, op). Answers "why is my pending count non-zero / regenerating after
 * every sync?" — a persistent batch of the same rows points at a writer that
 * re-stages without the capture-trigger suppression (e.g. the file-watcher
 * re-importing .md files on a cloud-backed folder). Also returns the distinct
 * entity_ids per entity (capped) so a specific note/card can be traced.
 */
export function pendingBreakdown(db: Database.Database): SyncPendingBreakdown {
  const groups = db
    .prepare(
      `SELECT entity, op, COUNT(*) AS count
         FROM sync_pending
        GROUP BY entity, op
        ORDER BY count DESC`,
    )
    .all() as { entity: string; op: string; count: number }[];
  const total = groups.reduce((n, g) => n + g.count, 0);
  const sampleIds: Record<string, string[]> = {};
  for (const g of groups) {
    const ids = db
      .prepare("SELECT DISTINCT entity_id FROM sync_pending WHERE entity = ? LIMIT 20")
      .all(g.entity) as { entity_id: string }[];
    sampleIds[g.entity] = ids.map((r) => r.entity_id);
  }
  return { total, groups, sampleIds };
}

let _engine: SyncEngine | null = null;

/** Stable per-install device id (persisted in sync_state by the engine ctor). */
function ensureDeviceId(db: Database.Database): string {
  const row = db.prepare("SELECT value FROM sync_state WHERE key = 'device_id'").get() as
    | { value: string }
    | undefined;
  if (row?.value) return row.value;
  const id = `desktop_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
  db.prepare(
    "INSERT INTO sync_state (key, value) VALUES ('device_id', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(id);
  return id;
}

/** Get (or lazily create) the SyncEngine bound to the given DB. */
export function getDesktopEngine(db: Database.Database): SyncEngine {
  if (_engine && _engine.db === (db as unknown)) return _engine;
  const deviceId = ensureDeviceId(db);
  // better-sqlite3 satisfies the SyncDb adapter interface structurally.
  _engine = new SyncEngine(db as never, deviceId);
  return _engine;
}

/** Reset the cached engine (call when the workspace DB is swapped). */
export function resetDesktopEngine(): void {
  _engine = null;
}

/**
 * Tombstone the given note ids THROUGH the sync engine (delete-safe) so the
 * deletion propagates to peers with a fresh, winning HLC and both devices
 * converge. Used by the boot cleanup for nested conflict-copy junk: a raw
 * physical DELETE would be re-created on the next sync from the peer's oplog
 * (which still holds the row) — the engine tombstone + high HLC makes the delete
 * stick everywhere. Returns the count tombstoned.
 */
export function tombstoneNotesViaSync(db: Database.Database, ids: string[]): number {
  if (ids.length === 0) return 0;
  const engine = getDesktopEngine(db);
  let n = 0;
  for (const id of ids) {
    try {
      engine.remove("notes", id);
      n++;
    } catch {
      /* best-effort per id */
    }
  }
  return n;
}

const SOURCE_KEY = "source_workspace_id";

/**
 * The workspace this desktop syncs as its SOURCE. Each workspace folder has its
 * own cairn.db, so a database normally holds one workspace and that is the one
 * it publishes. A database that joined a workspace from the sync folder pins
 * its id (`source_workspace_id`), and the pin wins even before the first sync
 * has created the workspace row. That keeps a fresh join reading only that
 * workspace's files instead of every workspace in the folder.
 *
 * Without a pin it takes the first/oldest workspace (matching main.ts boot
 * resolution). Used as the `<workspaceId>` suffix on the oplog filename so many
 * devices AND workspaces can share one folder while each reader selects only
 * its workspace. Returns "" if there is no workspace yet (falls back to the
 * legacy unsuffixed name).
 */
export function getSourceWorkspaceId(db: Database.Database): string {
  const pinned = db.prepare("SELECT value FROM sync_state WHERE key = ?").get(SOURCE_KEY) as
    | { value?: string }
    | undefined;
  if (pinned?.value) return pinned.value;
  const row = db.prepare("SELECT id FROM workspaces ORDER BY created_at LIMIT 1").get() as
    | { id?: string }
    | undefined;
  return row?.id ?? "";
}

/** Pin the workspace this database publishes and reads in the sync folder. */
export function setSourceWorkspaceId(db: Database.Database, workspaceId: string): void {
  db.prepare(
    "INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(SOURCE_KEY, workspaceId);
}

// ── sync-folder persistence (in sync_state) ─────────────────────────────────

const FOLDER_KEY = "sync_folder_path";
const syncFolderCache = new WeakMap<Database.Database, string | null>();
/** Set instead of the folder when the workspace syncs through a service (Dropbox). */
const SERVICE_KEY = "sync_service";
const syncServiceCache = new WeakMap<Database.Database, SyncService | null>();

export function getSyncFolder(db: Database.Database): string | null {
  if (syncFolderCache.has(db)) {
    return syncFolderCache.get(db) ?? null;
  }
  const row = db.prepare("SELECT value FROM sync_state WHERE key = ?").get(FOLDER_KEY) as
    | { value: string }
    | undefined;
  const val = row?.value ?? null;
  syncFolderCache.set(db, val);
  return val;
}

/** Connect a folder. A workspace syncs through one place, so this replaces a Dropbox connection. */
export function setSyncFolder(db: Database.Database, folderPath: string): void {
  syncFolderCache.set(db, folderPath);
  syncServiceCache.set(db, null);
  db.transaction(() => {
    db.prepare("DELETE FROM sync_state WHERE key = ?").run(SERVICE_KEY);
    db.prepare(
      "INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(FOLDER_KEY, folderPath);
  })();
}

/** Disconnect: the workspace stops syncing, whether through a folder or a service. */
export function clearSyncFolder(db: Database.Database): void {
  syncFolderCache.set(db, null);
  syncServiceCache.set(db, null);
  db.prepare("DELETE FROM sync_state WHERE key IN (?, ?)").run(FOLDER_KEY, SERVICE_KEY);
}

// ── projects this computer syncs (per-project sync) ─────────────────────────

const SCOPE_KEY = "sync_project_scope";

/** The projects this computer syncs, or null for the whole workspace. */
export function getProjectScope(db: Database.Database): ProjectScope | null {
  const row = db.prepare("SELECT value FROM sync_state WHERE key = ?").get(SCOPE_KEY) as { value: string } | undefined;
  if (!row) return null;
  try {
    const parsed: unknown = JSON.parse(row.value);
    if (Array.isArray(parsed) && parsed.every((p) => typeof p === "string")) return { projects: parsed as string[] };
  } catch {
    /* unreadable: treat as the whole workspace, the safe side */
  }
  return null;
}

function saveProjectScope(db: Database.Database, scope: ProjectScope | null): void {
  if (!scope) {
    db.prepare("DELETE FROM sync_state WHERE key = ?").run(SCOPE_KEY);
    return;
  }
  db.prepare(
    "INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(SCOPE_KEY, JSON.stringify(scope.projects));
}

/**
 * The projects to choose from: those on this computer plus those the other
 * devices publish, so a project left out earlier can be added back.
 */
export async function listScopeProjects(db: Database.Database): Promise<SyncProjectScopeInfo> {
  const workspaceId = getSourceWorkspaceId(db);
  const scope = getProjectScope(db);
  const byId = new Map<string, { id: string; name: string; onThisComputer: boolean }>();
  const local = db
    .prepare("SELECT id, name, workspace_id FROM projects WHERE deleted_at IS NULL")
    .all() as Array<{ id: string; name: string; workspace_id: string }>;
  for (const p of local) {
    if (workspaceId && p.workspace_id !== workspaceId) continue;
    byId.set(p.id, { id: p.id, name: p.name, onThisComputer: true });
  }
  const store = getSyncStore(db);
  if (store) {
    const engine = getDesktopEngine(db);
    const latest = new Map<string, OplogEntry>();
    for (const e of await readPeerOplogs(store, engine.deviceId, workspaceId)) {
      if (e.entity !== "projects") continue;
      const prev = latest.get(e.entity_id);
      if (!prev || compareHlc(e.hlc, prev.hlc) > 0) latest.set(e.entity_id, e);
    }
    for (const [id, e] of latest) {
      if (byId.has(id) || e.op !== "put" || !e.payload || e.payload.deleted_at) continue;
      const name = typeof e.payload.name === "string" ? e.payload.name : "Untitled project";
      byId.set(id, { id, name, onThisComputer: false });
    }
  }
  const projects = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  return { scope: scope ? [...scope.projects] : null, projects };
}

/**
 * Choose which projects this computer syncs (null: the whole workspace).
 *
 * Narrowing removes the other projects, and the workspace-wide data (people,
 * teams, meetings, writing style), from this computer only: nothing is deleted
 * on other devices. Because this computer's copy goes away, the change is
 * refused unless another device already holds every one of those live rows at
 * least as new as this computer's version. It syncs first, so local edits are
 * published before that check.
 */
export function changeProjectScope(db: Database.Database, projects: string[] | null): Promise<SyncProjectScopeChange> {
  return withFolderLock(async () => {
    if (projects === null) {
      saveProjectScope(db, null);
      return { ok: true, removedProjects: 0 };
    }
    const store = getSyncStore(db);
    if (!store) return { ok: false, message: "Turn on sync for this workspace first, so your other devices keep what this computer leaves out." };
    const scope: ProjectScope = { projects: [...new Set(projects)] };

    // Publish what's waiting here, then see what the other devices hold.
    await syncDesktopLocked(db);
    const engine = getDesktopEngine(db);
    const held = new Map<string, string>();
    for (const e of await readPeerOplogs(store, engine.deviceId, getSourceWorkspaceId(db))) {
      const key = `${e.entity}\u0000${e.entity_id}`;
      const prev = held.get(key);
      if (!prev || compareHlc(e.hlc, prev) > 0) held.set(key, e.hlc);
    }
    const outside = engine.rowsOutsideScope(scope);
    const notHeld = outside.filter(({ entity, entity_id, row }) => {
      if (row.deleted_at) return false; // a tombstone holds nothing to lose
      const mine = typeof row.hlc === "string" ? row.hlc : null;
      const theirs = held.get(`${entity}\u0000${entity_id}`);
      return !theirs || (mine !== null && compareHlc(theirs, mine) < 0);
    });
    if (notHeld.length > 0) {
      return {
        ok: false,
        message:
          notHeld.length === 1
            ? "1 item outside those projects isn't on your other devices yet, so it would be lost from this computer. Let them sync, then try again."
            : `${notHeld.length} items outside those projects aren't on your other devices yet, so they would be lost from this computer. Let them sync, then try again.`,
      };
    }

    const { dropped } = engine.pruneToScope(scope);
    saveProjectScope(db, scope);
    if (dropped.length > 0 && _scopeFileCleaner) {
      try {
        await _scopeFileCleaner(dropped);
      } catch (err) {
        console.error("[sync] removing files of projects left out failed:", err);
      }
    }
    refreshSyncStatus(db);
    const removedProjects = dropped.filter((d) => d.entity === "projects" && !d.row.deleted_at).length;
    return { ok: true, removedProjects };
  });
}

// ── sync through a service (Dropbox) ─────────────────────────────────────────

/** Sync services a workspace can use instead of a folder. */
export type SyncService = SyncServiceName;

const SERVICE_LABELS: Record<SyncService, string> = { dropbox: "Dropbox", s3: "your S3 bucket" };

/** The service's name as the user sees it. */
export function serviceLabel(service: SyncService): string {
  return SERVICE_LABELS[service];
}

/** What to tell the user when a service isn't signed in or set up on this computer. */
export function serviceNotReadyMessage(service: SyncService): string {
  if (service === "dropbox") return "Sign in to Dropbox first.";
  if (service === "s3") return "Add your S3 bucket on this computer first.";
  return `Set up ${serviceLabel(service)} on this computer first.`;
}

function isSyncService(value: string | undefined): value is SyncService {
  return !!value && Object.prototype.hasOwnProperty.call(SERVICE_LABELS, value);
}

export function getSyncService(db: Database.Database): SyncService | null {
  if (syncServiceCache.has(db)) return syncServiceCache.get(db) ?? null;
  const row = db.prepare("SELECT value FROM sync_state WHERE key = ?").get(SERVICE_KEY) as
    | { value: string }
    | undefined;
  const val: SyncService | null = row && isSyncService(row.value) ? row.value : null;
  syncServiceCache.set(db, val);
  return val;
}

/** Sync this workspace through a service. Replaces a connected folder. */
export function setSyncService(db: Database.Database, service: SyncService): void {
  syncServiceCache.set(db, service);
  syncFolderCache.set(db, null);
  db.transaction(() => {
    db.prepare("DELETE FROM sync_state WHERE key = ?").run(FOLDER_KEY);
    db.prepare(
      "INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(SERVICE_KEY, service);
  })();
}

/** True when this workspace syncs anywhere (a folder or a service). */
export function isSyncConnected(db: Database.Database): boolean {
  return !!getSyncFolder(db) || !!getSyncService(db);
}

/**
 * Hands out the signed-in store for a service, or null when signed out. Set by
 * the main process, which owns the sign-in (electron/lib/dropbox-account.ts),
 * so this module stays free of Electron imports.
 */
export type ServiceStoreProvider = (service: SyncService) => SyncStore | null;
let _serviceStoreProvider: ServiceStoreProvider | null = null;
export function setServiceStoreProvider(fn: ServiceStoreProvider | null): void {
  _serviceStoreProvider = fn;
}

/** The signed-in store for a service, or null when signed out or not wired. */
export function getServiceStore(service: SyncService): SyncStore | null {
  return _serviceStoreProvider?.(service) ?? null;
}

const folderStores = new Map<string, FolderStore>();

/**
 * Where this workspace syncs, as a SyncStore, or null when sync isn't set up
 * or its service is signed out.
 */
export function getSyncStore(db: Database.Database): SyncStore | null {
  const service = getSyncService(db);
  if (service) return getServiceStore(service);
  const folder = getSyncFolder(db);
  if (!folder) return null;
  let store = folderStores.get(folder);
  if (!store) {
    store = new FolderStore(folder);
    folderStores.set(folder, store);
  }
  return store;
}

/**
 * Disconnect AND take this workspace out of the shared folder: deletes this
 * desktop's oplog + attachment blobs for it and leaves a removal marker so
 * phones stop publishing it and offer to delete their copy. Reconnecting the
 * same folder republishes everything and clears the marker, so it re-syncs.
 * The local workspace data is untouched. Returns whether anything was removed.
 */
export function removeWorkspaceFromSyncFolder(db: Database.Database): Promise<{ removed: boolean }> {
  return withFolderLock(() => removeWorkspaceFromSyncFolderLocked(db));
}

async function removeWorkspaceFromSyncFolderLocked(db: Database.Database): Promise<{ removed: boolean }> {
  const store = getSyncStore(db);
  const workspaceId = getSourceWorkspaceId(db);
  let removed = false;
  if (store && workspaceId) {
    await removeWorkspaceFromStore(store, getDesktopEngine(db).deviceId, workspaceId);
    removed = true;
  }
  clearSyncFolder(db);
  return { removed };
}

// ── conflict copies (surfaced for manual resolution) ────────────────────────

interface RawNoteRow {
  id: string;
  project_id: string;
  title: string;
  content: string | null;
  folder: string;
  updated_at: string;
  deleted_at: string | null;
}

/**
 * All live conflict-copy notes for manual resolution. The engine mints these on
 * `applyRemote` when both sides edited a note body since the common ancestor;
 * they carry the `_conflict_` id marker (see engine.makeConflictCopy).
 */
export function listConflictCopies(db: Database.Database): ConflictCopy[] {
  const rows = db
    .prepare(
      `SELECT id, project_id, title, content, folder, updated_at
         FROM notes
        WHERE deleted_at IS NULL AND type = 'note' AND id LIKE '%\\_conflict\\_%' ESCAPE '\\'
        ORDER BY updated_at DESC`,
    )
    .all() as RawNoteRow[];

  return rows.map((r) => {
    const info = inspectConflict(r.id, r.title);
    const original = info.originalId
      ? (db
          .prepare("SELECT id, title, content, updated_at FROM notes WHERE id = ? AND deleted_at IS NULL")
          .get(info.originalId) as { id: string; title: string; content: string | null; updated_at: string } | undefined)
      : undefined;
    // The engine records the common-ancestor body against the ORIGINAL note id
    // (the copy is a fresh row), so a 3-way merge reads sync_row_base[originalId].
    const baseRow = info.originalId
      ? (db
          .prepare("SELECT base_body FROM sync_row_base WHERE entity = 'notes' AND entity_id = ?")
          .get(info.originalId) as { base_body: string | null } | undefined)
      : undefined;
    return {
      id: r.id,
      title: cleanConflictTitle(r.title),
      content: r.content,
      projectId: r.project_id,
      folder: r.folder,
      updatedAt: r.updated_at,
      deviceId: info.deviceId,
      originalId: info.originalId,
      original: original
        ? { id: original.id, title: original.title, content: original.content, updatedAt: original.updated_at }
        : null,
      baseBody: baseRow ? baseRow.base_body : null,
    };
  });
}

/** Count of unresolved conflict copies — for the title-bar badge. */
export function conflictCount(db: Database.Database): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) c FROM notes
        WHERE deleted_at IS NULL AND type = 'note' AND id LIKE '%\\_conflict\\_%' ESCAPE '\\'`,
    )
    .get() as { c: number } | undefined;
  return row?.c ?? 0;
}

/**
 * How to resolve a conflict:
 *   - "keepCopy": overwrite the original note with the copy's body, then delete
 *     the copy. If the original is gone, promote the copy (strip the suffix).
 *   - "keepOriginal": delete the conflict copy, leaving the original untouched.
 *   - "keepMerged": write the caller-supplied merged body onto the original,
 *     then delete the copy (used by the 3-way / manual merge in the dialog).
 *
 * Writes go through the provided query/file callbacks (supplied by main.ts,
 * which owns the .md dual-write + capture triggers) so the resolution both
 * updates disk and propagates to peers via the normal capture path.
 */
export interface ConflictResolveDeps {
  updateNoteBody: (id: string, title: string, content: string) => void;
  deleteNoteRow: (id: string) => void;
}

export type ConflictAction =
  | { action: "keepCopy" | "keepOriginal" }
  | { action: "keepMerged"; mergedContent: string };

export function resolveConflict(
  db: Database.Database,
  copyId: string,
  action: ConflictAction,
  deps: ConflictResolveDeps,
): { resolvedOriginalId: string | null } {
  const copy = db
    .prepare("SELECT id, project_id, title, content, folder, updated_at, deleted_at FROM notes WHERE id = ?")
    .get(copyId) as RawNoteRow | undefined;
  if (!copy) return { resolvedOriginalId: null };

  const info = inspectConflict(copy.id, copy.title);
  const cleanTitle = cleanConflictTitle(copy.title);

  if (action.action === "keepOriginal") {
    // Discard the copy; the original stands as-is.
    deps.deleteNoteRow(copy.id);
    return { resolvedOriginalId: info.originalId };
  }

  const original = info.originalId
    ? (db.prepare("SELECT id FROM notes WHERE id = ? AND deleted_at IS NULL").get(info.originalId) as
        | { id: string }
        | undefined)
    : undefined;

  if (action.action === "keepMerged") {
    // Write the merged body onto the original (or promote the copy if the
    // original is gone), then drop the copy.
    if (original) {
      deps.updateNoteBody(original.id, cleanTitle, action.mergedContent);
      deps.deleteNoteRow(copy.id);
      return { resolvedOriginalId: original.id };
    }
    deps.updateNoteBody(copy.id, cleanTitle, action.mergedContent);
    return { resolvedOriginalId: copy.id };
  }

  // keepCopy: promote the copy's body onto the original, then remove the copy.
  if (original) {
    deps.updateNoteBody(original.id, cleanTitle, copy.content ?? "");
    deps.deleteNoteRow(copy.id);
    return { resolvedOriginalId: original.id };
  }
  // No live original — strip the suffix so the copy stands in for it.
  deps.updateNoteBody(copy.id, cleanTitle, copy.content ?? "");
  return { resolvedOriginalId: copy.id };
}

// ── Phase 4: sync visibility & recovery ─────────────────────────────────────

/**
 * Recent reconcile decisions (what sync actually did and why).
 *
 * Note this lazily constructs the engine if it doesn't exist yet, so it is not
 * strictly side-effect-free — in practice the panel only renders once a sync
 * folder is connected, by which point the engine is already live.
 */
export function listSyncActivity(db: Database.Database, limit = 100) {
  return getDesktopEngine(db).listSyncActivity(limit);
}

/**
 * Peer devices whose sync protocol version differs from this build's — used to
 * prompt the user to update a device that is too old to honour deletes.
 */
export function listPeerProtocols(db: Database.Database) {
  return getDesktopEngine(db).listPeerProtocols();
}

/**
 * Notes tombstoned by another device that can genuinely be brought back, newest
 * first, plus the true total (which may exceed the returned page).
 */
export function listRestorableNotes(db: Database.Database, limit = 50) {
  return getDesktopEngine(db).listRestorable("notes", limit);
}

/**
 * Undo a peer's delete for one note.
 *
 * Two halves must both happen: the engine revives the row with causal proof it
 * observed the delete (so peers accept the revival instead of re-deleting it),
 * and the note's `.md` file has to be written back to disk — the desktop delete
 * removed it. `updateNoteBody` is the same dep the conflict resolver uses, so
 * the file write goes through the watcher's echo-suppression.
 *
 * The row is revived (and published) before the file write, so a file failure
 * is reported as `fileError` rather than silently leaving the caller to think
 * nothing happened — the DB half has already succeeded at that point.
 */
export function restoreDeletedNote(
  db: Database.Database,
  id: string,
  deps: ConflictResolveDeps,
): { restored: boolean; reason?: string; fileError?: string } {
  const engine = getDesktopEngine(db);
  const row = db.prepare("SELECT id, title, content FROM notes WHERE id = ?").get(id) as
    | { id: string; title: string | null; content: string | null }
    | undefined;
  const result = engine.restoreDeleted("notes", id);
  if (!result.restored) return { restored: false, reason: result.reason };
  try {
    deps.updateNoteBody(id, row?.title ?? "", row?.content ?? "");
  } catch (err) {
    return { restored: true, fileError: errMsg(err) };
  }
  return { restored: true };
}

/**
 * Re-project a live note's row back onto its `.md` file.
 *
 * The recovery path for a restore whose DB half succeeded but whose file write
 * failed (see `restoreDeletedNote`'s `fileError`). At that point the row is
 * already live, so `restoreDeleted` would correctly refuse it as `live` — the
 * user would be stuck with a note that exists in the app but has no file. This
 * deliberately requires no tombstone eligibility, only that the row exists and
 * is not deleted, so the failed write is retryable.
 */
export function repairNoteFile(
  db: Database.Database,
  id: string,
  deps: ConflictResolveDeps,
): { repaired: boolean; reason?: string; fileError?: string } {
  const row = db.prepare("SELECT id, title, content, deleted_at FROM notes WHERE id = ?").get(id) as
    | { id: string; title: string | null; content: string | null; deleted_at: string | null }
    | undefined;
  if (!row) return { repaired: false, reason: "missing" };
  if (row.deleted_at) return { repaired: false, reason: "deleted" };
  try {
    deps.updateNoteBody(id, row.title ?? "", row.content ?? "");
  } catch (err) {
    return { repaired: false, fileError: errMsg(err) };
  }
  return { repaired: true };
}

// ── drain (fast, no folder I/O) ─────────────────────────────────────────────
/**
 * Turn staged local writes into HLC-stamped oplog entries. Cheap and safe to
 * call often (post-write, periodic, on resume). Returns rows drained.
 */
export function drainDesktop(db: Database.Database): number {
  try {
    return getDesktopEngine(db).drainPending();
  } catch (err) {
    console.error("[sync] drain failed:", err);
    return 0;
  }
}

// ── full round-trip (folder I/O) ────────────────────────────────────────────

/**
 * Run a full sync against the connected folder. Safe to call with no folder
 * connected (returns connected:false). Serialised by the engine's transactions.
 *
 * `projectNote` (optional) is invoked for every note row changed by inbound
 * peer ops so the desktop can re-emit the .md file (dual-write parity). Called
 * AFTER reconcile so the DB is already authoritative.
 */
/**
 * Sync rounds and workspace removal all touch the same shared folder across
 * awaits, so they run one at a time: a removal can't land in the middle of a
 * round (which would clear its marker and publish the oplog straight back), and
 * a round queued behind a removal sees the folder already disconnected.
 * Covers every caller — the periodic loop, `sync:now` and the removal handler.
 */
let _folderLock: Promise<unknown> = Promise.resolve();
function withFolderLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = _folderLock.then(fn);
  _folderLock = run.catch(() => {});
  return run;
}

export function syncDesktop(db: Database.Database, projectNote?: NoteFileProjector): Promise<DesktopSyncResult> {
  return withFolderLock(() => syncDesktopLocked(db, projectNote));
}

async function syncDesktopLocked(db: Database.Database, projectNote?: NoteFileProjector): Promise<DesktopSyncResult> {
  const store = getSyncStore(db);
  if (!store) {
    // Set to sync through a service that is signed out: offline until the user
    // signs in again. Nothing is drained or published meanwhile.
    const connected = isSyncConnected(db);
    updateStatus(db, { connected, state: connected ? "offline" : "disabled" });
    return { drained: 0, seeded: 0, peerOpsApplied: 0, peerOpsRead: 0, conflictCopies: 0, connected };
  }
  const engine = getDesktopEngine(db);
  const project = projectNote ?? _projector;
  // The workspace this desktop publishes as its source (filename suffix).
  const workspaceId = getSourceWorkspaceId(db);

  updateStatus(db, { connected: true, state: "syncing" });
  try {
    // First-run backfill so the phone receives the whole existing workspace.
    const seeded = engine.backfill();
    // Register embedded images in the (synced) attachment manifest BEFORE the
    // drain so the new rows ship in this same tick. Never fails the sync.
    const workspacePath = _workspacePathProvider?.() ?? null;
    let registered = 0;
    if (workspacePath) {
      try {
        registered = await registerAttachments(db, workspacePath, workspaceId);
      } catch (err) {
        console.error("[sync] attachment registration failed:", err);
      }
    }
    // Stage any pending local writes.
    const drained = engine.drainPending();
    // We are publishing this workspace, so it is no longer "removed" (a previous
    // disconnect-and-remove, or a phone deleting it). Clearing the marker lets
    // phones resume and re-sync it. Best effort — a marker we can't delete is retried next tick.
    if (workspaceId) await clearRemovalMarker(store, workspaceId).catch(() => {});
    // Publish our full oplog. Store I/O is async so a slow or remote store
    // (iCloud, Dropbox) doesn't block the Electron main loop.
    // With some projects chosen, this computer publishes, takes in and keeps only those.
    const scope = getProjectScope(db);
    const scoped = scope ? { scope } : undefined;
    await publishOplog(store, engine.deviceId, engine.exportOplog(scoped), workspaceId);
    // Read + reconcile peers — only files for OUR workspace (source isolation).
    const peerEntries = await readPeerOplogs(store, engine.deviceId, workspaceId);
    const { conflictCopies, applied, left } = engine.applyRemote(peerEntries, scoped);
    // Re-publish if reconcile forwarded peer ops / minted conflict copies.
    if (peerEntries.length > 0) {
      await publishOplog(store, engine.deviceId, engine.exportOplog(scoped), workspaceId);
    }
    // Notes that moved to a project this computer doesn't sync: their rows are
    // gone, so remove their files before the watcher sees them.
    if (left.length > 0 && _scopeFileCleaner) {
      try {
        await _scopeFileCleaner(left);
      } catch (err) {
        console.error("[sync] removing files of notes that left the synced projects failed:", err);
      }
    }

    // Project inbound note changes onto disk (.md dual-write parity). Conflict
    // copies are new note rows, so they get .md files too.
    if (project) {
      const seen = new Set<string>();
      for (const a of applied) {
        if (a.entity !== "notes") continue;
        if (seen.has(a.entity_id)) continue;
        seen.add(a.entity_id);
        try {
          project(a.entity_id, a.op === "delete" ? "delete" : "put");
        } catch (err) {
          console.error(`[sync] project note ${a.entity_id} to disk failed:`, err);
        }
      }
      for (const copyId of conflictCopies) {
        try { project(copyId, "put"); } catch { /* ignore */ }
      }
    }
    // Called on every tick, even with nothing applied, so the hook can retry its own failures.
    if (_appliedHook) {
      try {
        _appliedHook(applied);
      } catch (err) {
        console.error("[sync] applied-rows hook failed:", err);
      }
    }

    // Move image bytes through the store's blobs-<workspaceId>/ (after the oplog
    // so manifest rows applied this tick are fetched immediately).
    // A brand-new device had no workspace when the tick began (workspaceId ""),
    // but applyRemote may have just created it — resolve again so images follow.
    const attWorkspaceId = workspaceId || getSourceWorkspaceId(db);
    const attachments: AttachmentSyncResult = workspacePath
      ? await syncAttachments(db, store, workspacePath, attWorkspaceId)
      : { registered: 0, published: 0, fetched: 0, pending: 0, collisions: 0 };
    attachments.registered = registered;

    updateStatus(db, { connected: true, state: "idle", lastSyncAt: new Date().toISOString() });
    return {
      attachments,
      drained,
      seeded,
      // Ops actually applied to our DB (new/changed rows). On a converged
      // workspace this is 0 even though we READ the peer's full snapshot.
      peerOpsApplied: applied.length,
      // How many ops we read from the peer file this round (the snapshot size).
      // Distinct from peerOpsApplied — a steady non-zero read with 0 applied is
      // NORMAL convergence, not a loop.
      peerOpsRead: peerEntries.length,
      conflictCopies: conflictCopies.length,
      connected: true,
    };
  } catch (err) {
    // A folder that's temporarily unreadable (iCloud offline, permissions) is a
    // transient offline state, not a hard failure — surface it and rethrow.
    updateStatus(db, { connected: true, state: "offline" });
    throw err;
  }
}
