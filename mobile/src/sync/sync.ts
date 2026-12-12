/**
 * Bidirectional sync orchestration (iCloud container, the user's own bucket, or their Dropbox).
 *
 * One "Sync Now" runs the full round-trip on the shared SyncEngine against the
 * app's iCloud container sync folder (no picker — auto-persisting):
 *   drainPending -> writeOwnOplog -> readPeerOplogs -> applyRemote -> re-publish
 * Async because iCloud I/O is async.
 *
 * A workspace found in the user's own S3-compatible bucket or their Dropbox syncs through it
 * instead (same steps, on the shared store transport; see store-sync.ts).
 */

import { getDb, getEngine, getActiveSource, getMeta, setMeta, isSourceForgotten, getSourceDb } from "@/db";
import { getSyncFolderPath, iCloudAvailable } from "./folder";
import { writeOwnOplog, readSourceOplog, readOwnOplog, hasRemovalMarker } from "./fs-transport";
import { requestMissingBlobs, syncStoreBlobs } from "./blobs";
import { getSourceVia, isStoreVia, reconnectHint, storePlace, type StoreVia } from "./source-via";
import { explainStoreError, storeFor } from "./remote-store";
import { syncThroughStore } from "./store-sync";
import type { SyncEngine } from "@cairn/shared/sync/engine";
import { isDemoSource } from "@/dev/demo-seed";

export interface SyncResult {
  drained: number;
  /** Peer ops that ACTUALLY changed our DB (0 when already converged). Drives
   * the data-changed signal — a bare read that applied nothing must NOT fire it,
   * or every quiet sync cycle would re-query every screen (see controller.ts). */
  peerOpsApplied: number;
  /** Total peer oplog entries READ this cycle. A steady non-zero read with 0
   * applied is normal (the whole oplog is re-read every time), not a loop.
   * Distinct from peerOpsApplied — mirrors desktop-sync's peerOpsRead. */
  peerOpsRead: number;
  conflictCopies: number;
  connected: boolean;
  reason?: string; // when connected=false
  /** The workspace was removed from the shared folder (desktop or another phone); we stopped publishing. */
  removedFromFolder?: boolean;
}

/** Max time to wait on any single iCloud I/O call before treating it as stalled. */
const ICLOUD_IO_TIMEOUT_MS = 20_000;

class TimeoutError extends Error {}

/** Reject if `p` doesn't settle within `ms` — prevents a stalled native iCloud
 * call from wedging the sync scheduler (requestSync's inFlight guard). */
function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(`${label} timed out after ${ms}ms`)), ms);
    p.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}

export async function syncNow(): Promise<SyncResult> {
  // Capture the source and its engine BEFORE any await: a source switch while
  // iCloud is being checked must not redirect this sync to another workspace
  // (or slip the demo guard below).
  const workspaceId = getActiveSource();
  if (!workspaceId) {
    return { drained: 0, peerOpsApplied: 0, peerOpsRead: 0, conflictCopies: 0, connected: false, reason: "No sync source selected." };
  }
  // The sample workspace is local-only: never drain or publish its oplog to
  // the shared iCloud folder (pull-to-refresh and focus syncs still call this).
  if (isDemoSource(workspaceId)) {
    return { drained: 0, peerOpsApplied: 0, peerOpsRead: 0, conflictCopies: 0, connected: false, reason: "Sample data stays on this phone." };
  }
  const engine = getEngine();

  const via = getSourceVia(workspaceId);
  if (isStoreVia(via)) return syncViaStore(workspaceId, via, engine);

  if (!(await iCloudAvailable())) {
    return { drained: 0, peerOpsApplied: 0, peerOpsRead: 0, conflictCopies: 0, connected: false, reason: "iCloud not available — sign in to iCloud in Settings." };
  }
  const folder = await getSyncFolderPath();
  if (!folder) {
    return { drained: 0, peerOpsApplied: 0, peerOpsRead: 0, conflictCopies: 0, connected: false, reason: "Couldn't open the iCloud Cairn folder." };
  }

  try {
    // 0. A removal marker means the workspace was taken out of the shared folder.
    // Publishing our oplog now would resurrect it for every other device, so stop
    // until the user removes it here or the desktop reconnects (which clears the
    // marker and republishes). If the check itself fails or times out we do NOT
    // publish: the outer catch reports the sync as disconnected and the next
    // cycle retries.
    const removed = await withTimeout(hasRemovalMarker(folder, workspaceId), ICLOUD_IO_TIMEOUT_MS, "hasRemovalMarker");
    if (removed) {
      return {
        drained: 0, peerOpsApplied: 0, peerOpsRead: 0, conflictCopies: 0, connected: false, removedFromFolder: true,
        reason: "This workspace was removed from the sync folder. Remove it from this phone, or reconnect the desktop to the same folder to bring it back.",
      };
    }

    // 1. Stage local writes into the oplog.
    const drained = engine.drainPending();

    // 1b. After a local reset, this phone's published oplog is the only copy of
    // edits a peer may not have read yet. Fold it back in before step 2
    // overwrites it with the fresh database's oplog. Throws (and keeps the flag)
    // when the file can't be read, so nothing is overwritten until it can.
    const recoverKey = `oplog_recover.${workspaceId}`;
    if (getMeta(recoverKey) === "1") {
      const own = await withTimeout(readOwnOplog(folder, engine.deviceId, workspaceId), ICLOUD_IO_TIMEOUT_MS, "readOwnOplog");
      if (own.length > 0) engine.applyRemote(own);
      setMeta(recoverKey, "");
    }

    // 2. Publish our oplog for THIS source (oplog-<deviceId>-<workspaceId>).
    // Removed from this phone mid-sync? Never write the file back.
    if (isSourceForgotten(workspaceId)) throw new Error("workspace removed from this phone");
    await withTimeout(writeOwnOplog(folder, engine.deviceId, workspaceId, engine.exportOplog()), ICLOUD_IO_TIMEOUT_MS, "writeOwnOplog");

    // 3. Read peers for THIS source only (source-isolation boundary).
    const peerEntries = await withTimeout(readSourceOplog(folder, workspaceId, engine.deviceId), ICLOUD_IO_TIMEOUT_MS, "readSourceOplog");

    // 4. Reconcile. `applied` is the ops that actually changed our DB (stale /
    // echoed ops are skipped by the HLC guard); `peerEntries` is the raw read.
    const { conflictCopies, applied } = engine.applyRemote(peerEntries);

    // 5. Re-publish if we READ any peer ops (reconcile may have merged array
    // unions even when nothing "applied"), so peers converge. Gated on the read
    // count, not the applied count.
    if (peerEntries.length > 0) {
      if (isSourceForgotten(workspaceId)) throw new Error("workspace removed from this phone");
      await withTimeout(writeOwnOplog(folder, engine.deviceId, workspaceId, engine.exportOplog()), ICLOUD_IO_TIMEOUT_MS, "writeOwnOplog");
    }

    // 6. Ask iCloud to download any synced images we don't have yet (their
    // manifest rows were just applied). Fire-and-forget: it must never delay or
    // fail the oplog sync, and the image view notices files as they land.
    void requestMissingBlobs(workspaceId).catch(() => {});

    return {
      drained,
      // Report APPLIED, not READ — the data-changed signal keys off this, so a
      // quiet cycle (0 applied) must not trigger an app-wide re-query storm.
      peerOpsApplied: applied.length,
      peerOpsRead: peerEntries.length,
      conflictCopies: conflictCopies.length,
      connected: true,
    };
  } catch (e) {
    // A stalled/failed iCloud call resolves to connected:false so the scheduler
    // (controller.requestSync) clears its in-flight guard and can retry later.
    const reason = e instanceof TimeoutError ? e.message : `Sync failed: ${e instanceof Error ? e.message : String(e)}`;
    return { drained: 0, peerOpsApplied: 0, peerOpsRead: 0, conflictCopies: 0, connected: false, reason };
  }
}

/** Max time for one whole round-trip through the bucket or Dropbox before it counts as stalled. */
const STORE_TIMEOUT_MS = 90_000;

function offline(reason: string, removedFromFolder = false): SyncResult {
  return { drained: 0, peerOpsApplied: 0, peerOpsRead: 0, conflictCopies: 0, connected: false, reason, ...(removedFromFolder ? { removedFromFolder } : {}) };
}

/** One round-trip for a workspace that syncs through the user's own bucket or their Dropbox. */
async function syncViaStore(workspaceId: string, via: StoreVia, engine: SyncEngine): Promise<SyncResult> {
  const place = storePlace(via);
  const store = await storeFor(via);
  if (!store) return offline(`This workspace syncs through ${place}. ${reconnectHint(via)}`);
  const recoverKey = `oplog_recover.${workspaceId}`;
  try {
    const out = await withTimeout(
      syncThroughStore(store, engine, workspaceId, {
        recoverOwnOplog: getMeta(recoverKey) === "1",
        clearRecover: () => setMeta(recoverKey, ""),
        isForgotten: () => isSourceForgotten(workspaceId),
      }),
      STORE_TIMEOUT_MS,
      `Syncing with ${place}`,
    );
    if (out.removed) {
      return offline(
        `This workspace was removed from ${place}. Remove it from this phone, or reconnect the desktop to ${place} to bring it back.`,
        true,
      );
    }
    // Images move after the oplog, and never hold it up.
    void syncStoreBlobs(workspaceId, true).catch(() => {});
    return { drained: out.drained, peerOpsApplied: out.applied, peerOpsRead: out.read, conflictCopies: out.conflictCopies, connected: true };
  } catch (e) {
    return offline(e instanceof TimeoutError ? e.message : `Sync failed: ${explainStoreError(via, e)}`);
  }
}

/** Count local changes waiting to be drained (for a "N pending" hint). */
export function pendingCount(): number {
  if (!getActiveSource()) return 0;
  const row = getDb().getFirstSync<{ n: number }>("SELECT COUNT(*) AS n FROM sync_pending");
  return row?.n ?? 0;
}

/** Staged local changes for any workspace on this phone, active or not (0 if it can't be read). */
export function pendingCountFor(workspaceId: string): number {
  if (isDemoSource(workspaceId)) return 0; // the sample workspace never syncs
  try {
    const row = getSourceDb(workspaceId).getFirstSync<{ n: number }>("SELECT COUNT(*) AS n FROM sync_pending");
    return row?.n ?? 0;
  } catch {
    return 0;
  }
}
