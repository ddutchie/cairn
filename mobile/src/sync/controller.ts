/**
 * Auto-sync controller — the single owner of "when do we sync".
 *
 * Foreground auto-sync (mirrors the desktop drain/sync loop, adapted to iOS):
 *   - on app launch (initialized from the root layout),
 *   - when the app returns to the foreground (AppState "active"),
 *   - when it goes to the background with local writes still unsynced,
 *   - on a light interval while active,
 *   - debounced shortly after a local write (create/edit/move).
 *
 * It is the only place syncNow() is scheduled automatically; the Sync tab /
 * header badge can still call requestSync() for a manual override. Syncs while
 * the app is closed are background-sync.ts's job (iOS best-effort wakeups).
 *
 * State + a data-changed signal are exposed via a tiny pub/sub so screens can
 * re-hydrate when inbound peer changes land, and a global banner can surface
 * unresolved conflicts.
 */

import { holdBackgroundTime, withBackgroundTime } from "@modules/background-time";
import { AppState, type AppStateStatus } from "react-native";
import { syncNow, pendingCount, type SyncResult } from "./sync";
import { conflictCount } from "@/db/queries";
import { onLocalWrite } from "./write-signal";
import { setActiveSource, getActiveSource, getDeviceId, forgetSource, isSourceForgotten } from "@/db";
import { clearWorkspaceDrafts } from "@/notes/note-draft";
import { getSyncFolderPath, iCloudAvailable } from "./folder";
import { removeWorkspaceFromFolder } from "./fs-transport";
import { forgetSourceVia, getSourceVia, isStoreVia } from "./source-via";
import { storeFor } from "./remote-store";
import { removeWorkspaceFromStore } from "@cairn/shared/sync/store-transport";
import { isDemoSource, openDemoWorkspace } from "@/dev/demo-seed";

const INTERVAL_MS = 25_000; // light periodic sync while foregrounded
const WRITE_DEBOUNCE_MS = 1_500; // coalesce bursts of local edits into one sync

export type SyncState = "idle" | "syncing" | "offline";

export interface SyncSnapshot {
  state: SyncState;
  pending: number;
  conflicts: number;
  lastResult: SyncResult | null;
}

type Listener = (snap: SyncSnapshot) => void;
/** Emitted when a sync applied inbound peer changes — screens should reload. */
type DataChangedListener = () => void;

let snapshot: SyncSnapshot = { state: "idle", pending: 0, conflicts: 0, lastResult: null };
const listeners = new Set<Listener>();
const dataListeners = new Set<DataChangedListener>();

let started = false;
let intervalId: ReturnType<typeof setInterval> | null = null;
let writeTimer: ReturnType<typeof setTimeout> | null = null;
// iOS background time held from a local write until its sync finishes.
let writeHold: (() => void) | null = null;
let appStateSub: { remove: () => void } | null = null;
let unsubWrite: (() => void) | null = null;
// The running sync chain (including any queued rerun); callers that arrive
// mid-run await it instead of polling.
let inFlight: Promise<void> | null = null;
let pendingRerun = false; // a sync was requested while one was running

function emit(): void {
  for (const l of listeners) l(snapshot);
}

function refreshCounts(): void {
  try {
    snapshot = { ...snapshot, pending: pendingCount(), conflicts: conflictCount() };
  } catch {
    /* db not ready yet */
  }
}

/** Subscribe to sync-state changes. Returns an unsubscribe fn. */
export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  fn(snapshot);
  return () => listeners.delete(fn);
}

/** Subscribe to inbound data changes (peer ops applied). Returns unsubscribe. */
export function onDataChanged(fn: DataChangedListener): () => void {
  dataListeners.add(fn);
  return () => dataListeners.delete(fn);
}

export function getSnapshot(): SyncSnapshot {
  return snapshot;
}

/**
 * Switch the active sync source (workspace). Re-points getDb()/getEngine() to
 * that source's dedicated DB, refreshes the counts, notifies screens to
 * re-hydrate against the new DB, and kicks a sync so the switched-to source
 * pulls its latest peer state. No-op if already active.
 */
export function switchSource(workspaceId: string): void {
  if (getActiveSource() === workspaceId) return;
  // The dev demo source seeds itself on first open; anything else is a real
  // source, whose auto-sync may never have started (the app launched on demo).
  if (isDemoSource(workspaceId)) openDemoWorkspace();
  else {
    setActiveSource(workspaceId);
    startAutoSync();
  }
  refreshCounts();
  snapshot = { ...snapshot, state: "idle", lastResult: null };
  emit();
  // Screens re-query their (now source-scoped) data.
  for (const l of dataListeners) l();
  void requestSync("source-switch");
}

/** Emitted when the active workspace was removed and no other one took its place (show onboarding). */
type ActiveRemovedListener = () => void;
const removedListeners = new Set<ActiveRemovedListener>();
export function onActiveSourceRemoved(fn: ActiveRemovedListener): () => void {
  removedListeners.add(fn);
  return () => removedListeners.delete(fn);
}

export interface RemoveSourceResult {
  /** Oplog files deleted from the shared folder (or bucket, or Dropbox); null when it wasn't reachable. */
  deletedFromFolder: number | null;
}

/**
 * Remove a workspace: delete every device's oplog for it from the shared
 * folder (+ leave a removal marker) and delete this phone's local copy. A
 * desktop that is still connected simply republishes on its next sync, which
 * brings the workspace back — so this is also how a stuck one is "re-synced".
 *
 * `fallback` is the workspace to switch to when the active one is removed;
 * without one the app returns to onboarding. When iCloud isn't reachable the
 * local copy is still removed (the shared files are cleaned up by removing it
 * again later, or by the desktop).
 */
export function removeSource(workspaceId: string, fallback?: string): Promise<RemoveSourceResult> {
  // One removal at a time: overlapping ones could switch to a workspace another
  // removal has already deleted.
  const run = removalQueue.then(() => removeSourceNow(workspaceId, fallback));
  removalQueue = run.catch(() => {});
  return run;
}
let removalQueue: Promise<unknown> = Promise.resolve();

async function removeSourceNow(workspaceId: string, fallback?: string): Promise<RemoveSourceResult> {
  let deletedFromFolder: number | null = null;
  const via = getSourceVia(workspaceId);
  if (isStoreVia(via)) {
    const store = await storeFor(via);
    if (store) {
      try {
        deletedFromFolder = await removeWorkspaceFromStore(store, getDeviceId(), workspaceId);
      } catch {
        // Bucket or Dropbox unreachable: the local copy still goes, as with iCloud.
      }
    }
  } else if (await iCloudAvailable()) {
    const folder = await getSyncFolderPath();
    if (folder) deletedFromFolder = await removeWorkspaceFromFolder(folder, getDeviceId(), workspaceId);
  }
  const wasActive = getActiveSource() === workspaceId;
  forgetSource(workspaceId);
  forgetSourceVia(workspaceId);
  clearWorkspaceDrafts(workspaceId);
  if (wasActive) {
    // The fallback was picked before the folder work; only use it if it survived.
    if (fallback && !isSourceForgotten(fallback)) switchSource(fallback);
    else {
      refreshCounts();
      snapshot = { ...snapshot, state: "idle", pending: 0, conflicts: 0, lastResult: null };
      emit();
      for (const l of removedListeners) l();
    }
  }
  return { deletedFromFolder };
}

/**
 * Run one sync. Coalesces concurrent requests: if a sync is already running,
 * we flag a re-run so the latest local writes still get flushed afterwards.
 * Callers that hit the in-flight window await the full chain (including any
 * queued rerun) so a pull-to-refresh can reload only after the rerun lands.
 */
export function requestSync(_reason: string = "manual"): Promise<void> {
  if (inFlight) {
    // Join the running chain (it re-runs once for us) instead of polling.
    pendingRerun = true;
    return inFlight;
  }
  inFlight = (async () => {
    try {
      do {
        pendingRerun = false;
        await runSyncOnce();
        // Only run a queued rerun while the scheduler is still running —
        // otherwise a sync finishing after stopAutoSync() would resurrect
        // work post-teardown.
      } while (pendingRerun && started);
    } finally {
      pendingRerun = false;
      inFlight = null;
    }
  })();
  return inFlight;
}

async function runSyncOnce(): Promise<void> {
  snapshot = { ...snapshot, state: "syncing" };
  emit();
  try {
    const res = await syncNow();
    snapshot = {
      state: res.connected ? "idle" : "offline",
      pending: pendingCount(),
      conflicts: conflictCount(),
      lastResult: res,
    };
    emit();
    // Inbound changes landed → tell screens to reload their queries.
    if (res.connected && res.peerOpsApplied > 0) {
      for (const l of dataListeners) l();
    }
  } catch {
    snapshot = { ...snapshot, state: "offline" };
    emit();
  }
}

/**
 * Signal that a local write just happened. Debounced so a burst of edits (e.g.
 * typing, dragging cards) collapses into a single sync shortly after settling.
 * Also bumps the pending count immediately so the UI reflects the change.
 *
 * Background time is taken here, while still foregrounded, and held until the
 * write's sync finishes: the JS "background" event arrives asynchronously and
 * can come too late to ask iOS for time, so a write made just before switching
 * away must not depend on it.
 */
export function noteLocalWrite(): void {
  refreshCounts();
  emit();
  writeHold ??= holdBackgroundTime("cairn-sync");
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = setTimeout(() => flushWrite("post-write"), WRITE_DEBOUNCE_MS);
}

/** Run the debounced post-write sync now, releasing its background time after. */
function flushWrite(reason: string): void {
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = null;
  const release = writeHold;
  writeHold = null;
  // requestSync never rejects: runSyncOnce folds errors into the snapshot.
  void requestSync(reason).finally(() => release?.());
}

function safePendingCount(): number {
  try {
    return pendingCount();
  } catch {
    return 0; // db not ready yet
  }
}

function handleAppState(next: AppStateStatus): void {
  if (next === "active") void requestSync("foreground");
  // Leaving the app: flush a debounced post-write sync now rather than on the
  // next launch, so an edit made just before switching away reaches the shared
  // folder (and the desktop). A debounced write already holds background time;
  // older unsynced writes ask for it now, best effort.
  else if (next === "background") {
    if (writeTimer) flushWrite("background");
    else if (safePendingCount() > 0) void withBackgroundTime("cairn-sync", () => requestSync("background"));
  }
}

/** Start the auto-sync scheduler. Idempotent — safe to call once at app root. */
export function startAutoSync(): void {
  if (started) return;
  started = true;
  refreshCounts();
  emit();

  appStateSub = AppState.addEventListener("change", handleAppState);
  unsubWrite = onLocalWrite(noteLocalWrite);
  intervalId = setInterval(() => {
    if (AppState.currentState === "active") void requestSync("interval");
  }, INTERVAL_MS);

  // Initial sync shortly after boot (let the DB + screens settle first).
  setTimeout(() => void requestSync("launch"), 1_200);
}

/** Tear down (mainly for tests / hot-reload cleanliness). */
export function stopAutoSync(): void {
  started = false;
  pendingRerun = false; // suppress any queued rerun from an in-flight sync
  if (intervalId) clearInterval(intervalId);
  if (writeTimer) clearTimeout(writeTimer);
  writeHold?.();
  writeHold = null;
  appStateSub?.remove();
  unsubWrite?.();
  intervalId = null;
  writeTimer = null;
  appStateSub = null;
  unsubWrite = null;
}
