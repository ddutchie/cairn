/**
 * One sync round-trip for a workspace that syncs through a SyncStore (the
 * user's own S3-compatible bucket) instead of the iCloud folder.
 *
 * Same steps and rules as the iCloud path in sync.ts, on the shared store
 * transport the desktop uses:
 *   removal marker? stop -> drainPending -> (recover own oplog) -> publish
 *   -> read peers -> applyRemote -> re-publish when peers were read
 *
 * Platform-free (no Expo imports) so it is testable from the root vitest run;
 * sync.ts supplies the store, the engine and the meta-backed hooks.
 */

import type { OplogEntry } from "@cairn/shared/sync/engine";
import type { SyncStore } from "@cairn/shared/sync/store";
import { bytesText } from "@cairn/shared/sync/store";
import { oplogFileName } from "@cairn/shared/sync/oplog-name";
import { parseOplogText } from "@cairn/shared/sync/folder-scan";
import { hasRemovalMarker, publishOplog, readPeerOplogs } from "@cairn/shared/sync/store-transport";

/** The slice of SyncEngine a store sync uses. */
export interface StoreSyncEngine {
  readonly deviceId: string;
  drainPending(): number;
  exportOplog(): OplogEntry[];
  applyRemote(entries: OplogEntry[]): { conflictCopies: unknown[]; applied: unknown[] };
}

export interface StoreSyncHooks {
  /** The local database was reset: fold this device's published oplog back in before overwriting it. */
  recoverOwnOplog: boolean;
  /** Called once the published oplog has been read back in. */
  clearRecover(): void;
  /** The workspace was removed from this phone mid-sync; never publish it again. */
  isForgotten(): boolean;
}

export type StoreSyncOutcome =
  | { removed: true }
  | { removed: false; drained: number; applied: number; read: number; conflictCopies: number };

/** This device's own published oplog for the workspace (empty when there is none). Throws when it can't be read. */
export async function readOwnStoreOplog(store: SyncStore, deviceId: string, workspaceId: string): Promise<OplogEntry[]> {
  const bytes = await store.get(oplogFileName(deviceId, workspaceId));
  return bytes ? parseOplogText(bytesText(bytes)) : [];
}

export async function syncThroughStore(
  store: SyncStore,
  engine: StoreSyncEngine,
  workspaceId: string,
  hooks: StoreSyncHooks,
): Promise<StoreSyncOutcome> {
  // A removal marker means the workspace was taken out of the bucket.
  // Publishing now would bring it back for every other device.
  if (await hasRemovalMarker(store, workspaceId)) return { removed: true };

  const drained = engine.drainPending();

  if (hooks.recoverOwnOplog) {
    const own = await readOwnStoreOplog(store, engine.deviceId, workspaceId);
    if (own.length > 0) engine.applyRemote(own);
    hooks.clearRecover();
  }

  const publish = async () => {
    if (hooks.isForgotten()) throw new Error("workspace removed from this phone");
    await publishOplog(store, engine.deviceId, engine.exportOplog(), workspaceId);
  };

  await publish();
  const peers = await readPeerOplogs(store, engine.deviceId, workspaceId);
  const { conflictCopies, applied } = engine.applyRemote(peers);
  // Re-publish whenever peers were read: reconcile can merge without "applying".
  if (peers.length > 0) await publish();

  return { removed: false, drained, applied: applied.length, read: peers.length, conflictCopies: conflictCopies.length };
}

/**
 * Which image files to move, given the names (`<sha256>.<ext>`) the bucket
 * holds, the ones on this phone, and the ones live notes use. Downloads are
 * capped so a first sync stays gentle; the next sync takes the rest.
 */
export function planBlobTransfers(
  inBucket: ReadonlySet<string>,
  onPhone: ReadonlySet<string>,
  wanted: ReadonlySet<string>,
  maxDownloads: number,
): { download: string[]; upload: string[] } {
  const download: string[] = [];
  const upload: string[] = [];
  for (const name of [...wanted].sort()) {
    if (inBucket.has(name) && !onPhone.has(name) && download.length < maxDownloads) download.push(name);
    else if (onPhone.has(name) && !inBucket.has(name)) upload.push(name);
  }
  return { download, upload };
}
