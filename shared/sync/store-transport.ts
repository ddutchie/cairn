/**
 * The sync folder protocol, on any SyncStore.
 *
 * Same file layout and rules as the folder transport (./transport.ts), which
 * the phone's iCloud transport mirrors:
 *   - each device rewrites its own `oplog-<deviceId>-<workspaceId>.ndjson`
 *     with its whole compacted oplog, and never writes anyone else's;
 *   - readers take every other device's file for their workspace;
 *   - `removed-<workspaceId>.json` tells other devices a workspace was taken
 *     out, and `blobs-<workspaceId>/<sha256>.<ext>` holds attachment bytes.
 *
 * Remote stores are slow and metered, so two caches keep a quiet tick to one
 * LIST: the last body this device published (so an unchanged oplog isn't
 * uploaded again) and the parsed entries of each peer file by etag (so an
 * unchanged peer file isn't downloaded again). Stores with `cheapReads` (a
 * folder on disk) skip both and read afresh every time, as before.
 *
 * Platform-free: no Node or React Native imports.
 */

import type { OplogEntry } from "./engine";
import { oplogFileName, isOplogForWorkspace } from "./oplog-name";
import { removalMarkerName, serializeRemovalMarker } from "./removal-marker";
import { blobsDirName } from "./attachments";
import { listFolderSources, parseOplogText, type SyncSource } from "./folder-scan";
import { bytesText, storeBaseName, storePath, textBytes, type SyncStore } from "./store";

/** Serialise entries to the ndjson body (trailing newline when non-empty). Same bytes as transport.ts. */
export function serializeOplog(entries: readonly OplogEntry[]): string {
  return entries.map((e) => JSON.stringify(e)).join("\n") + (entries.length ? "\n" : "");
}

interface StoreCaches {
  /** file name → body this device last published there. */
  published: Map<string, string>;
  /** file name → parsed entries at an etag. */
  peers: Map<string, { etag: string; entries: OplogEntry[] }>;
  /** Top-level names at the last listing, so a remote store isn't asked to delete what isn't there. */
  root: Set<string> | null;
}

const caches = new Map<string, StoreCaches>();

function cachesFor(store: SyncStore): StoreCaches {
  const key = `${store.kind}:${store.id}`;
  let c = caches.get(key);
  if (!c) {
    c = { published: new Map(), peers: new Map(), root: null };
    caches.set(key, c);
  }
  return c;
}

/** Forget what the transport remembers about a store (tests, or after a sign-out). */
export function resetStoreCaches(store?: SyncStore): void {
  if (store) caches.delete(`${store.kind}:${store.id}`);
  else caches.clear();
}

/**
 * Publish (replace) this device's oplog file. Returns false when the store
 * already holds exactly these bytes and nothing was written.
 */
export async function publishOplog(
  store: SyncStore,
  deviceId: string,
  entries: readonly OplogEntry[],
  workspaceId?: string,
): Promise<boolean> {
  const name = oplogFileName(deviceId, workspaceId);
  const body = serializeOplog(entries);
  const cache = cachesFor(store);

  let current: string | null | undefined = store.cheapReads ? undefined : cache.published.get(name);
  if (current === undefined) {
    try {
      const bytes = await store.get(name);
      current = bytes ? bytesText(bytes) : null;
    } catch {
      current = null; // unreadable (e.g. an iCloud placeholder): rewrite it
    }
  }
  if (current === body) {
    cache.published.set(name, body);
    return false;
  }
  cache.published.delete(name);
  await store.put(name, textBytes(body));
  cache.published.set(name, body);
  return true;
}

/**
 * Every other device's oplog entries for `workspaceId` (or, without one, every
 * oplog in the store: the legacy whole-database layout). Partial or corrupt
 * lines are skipped; a later tick reads the file again once it has settled.
 */
export async function readPeerOplogs(store: SyncStore, selfDeviceId: string, workspaceId?: string): Promise<OplogEntry[]> {
  const selfFile = oplogFileName(selfDeviceId, workspaceId);
  const cache = cachesFor(store);
  const out: OplogEntry[] = [];
  const seen = new Set<string>();
  let selfListed = false;
  const listing = await store.list("");
  cache.root = new Set(listing.map((e) => e.name));
  for (const entry of listing) {
    const file = entry.name;
    if (file === selfFile) selfListed = true;
    const matches = workspaceId
      ? isOplogForWorkspace(file, workspaceId)
      : file.startsWith("oplog-") && file.endsWith(".ndjson");
    if (!matches || file === selfFile) continue;
    seen.add(file);
    const cached = cache.peers.get(file);
    if (!store.cheapReads && entry.etag && cached && cached.etag === entry.etag) {
      for (const e of cached.entries) out.push(e);
      continue;
    }
    const bytes = await store.get(file);
    if (!bytes) continue; // deleted between the list and the read
    const entries = parseOplogText(bytesText(bytes));
    if (!store.cheapReads && entry.etag) cache.peers.set(file, { etag: entry.etag, entries });
    for (const e of entries) out.push(e);
  }
  // Our own file is gone (deleted by hand, or by another app): forget what we
  // published there, so the next publish uploads it again instead of skipping.
  if (!selfListed) cache.published.delete(selfFile);
  // Drop cache entries for files that are gone, so the cache can't grow without bound.
  for (const file of [...cache.peers.keys()]) {
    const ours = workspaceId ? isOplogForWorkspace(file, workspaceId) : true;
    // Our own file is never in `seen`; leave its entry, which another reader of the same store may own.
    if (ours && file !== selfFile && !seen.has(file)) cache.peers.delete(file);
  }
  return out;
}

/** True when the store holds a removal marker for the workspace. */
export async function hasRemovalMarker(store: SyncStore, workspaceId: string): Promise<boolean> {
  const marker = removalMarkerName(workspaceId);
  return (await store.list("")).some((e) => e.name === marker);
}

/**
 * Take this device's workspace out of the store: write the removal marker
 * FIRST (so phones never see "no files and no marker"), then delete this
 * device's oplog and the workspace's blobs. Other devices' oplogs are left for
 * them; the marker tells them. Returns the number of oplog files deleted.
 */
export async function removeWorkspaceFromStore(store: SyncStore, deviceId: string, workspaceId: string): Promise<number> {
  await store.put(
    removalMarkerName(workspaceId),
    textBytes(serializeRemovalMarker({ workspaceId, removedAt: new Date().toISOString(), deviceId })),
  );
  const name = oplogFileName(deviceId, workspaceId);
  const cache = cachesFor(store);
  cache.published.delete(name);
  cache.root = null; // this device wrote the marker, so its next clear must ask
  const deleted = (await store.remove(name)) ? 1 : 0;
  await store.removeDir(blobsDirName(workspaceId));
  return deleted;
}

/**
 * Delete the workspace's removal marker (this device is publishing it again).
 * True if one existed. A remote store is only asked when its last listing
 * showed the marker, so a quiet tick costs no delete call; a marker written
 * since then is cleared on the tick after it is listed.
 */
export async function clearRemovalMarker(store: SyncStore, workspaceId: string): Promise<boolean> {
  const marker = removalMarkerName(workspaceId);
  const cache = cachesFor(store);
  if (!store.cheapReads && cache.root && !cache.root.has(marker)) return false;
  const removed = await store.remove(marker);
  cache.root?.delete(marker);
  return removed;
}

/**
 * The workspaces published in the store, with their names. Files written by
 * `selfDeviceId` are skipped when it is given. A file that can't be read only
 * loses its name.
 */
export async function listStoreWorkspaces(store: SyncStore, selfDeviceId?: string | null): Promise<SyncSource[]> {
  let names: string[];
  try {
    names = (await store.list("")).map((e) => e.name);
  } catch {
    return [];
  }
  const entries = names.map((name) => ({ name, raw: name }));
  return listFolderSources(entries, selfDeviceId, async (f) => {
    try {
      const bytes = await store.get(f.raw);
      return bytes ? bytesText(bytes) : "";
    } catch {
      return "";
    }
  });
}

// ── attachment blobs ─────────────────────────────────────────────────────────

/** File names (`<sha256>.<ext>`) the store holds for the workspace's blobs. */
export async function listBlobNames(store: SyncStore, workspaceId: string): Promise<Set<string>> {
  try {
    const entries = await store.list(blobsDirName(workspaceId));
    return new Set(entries.map((e) => storeBaseName(e.name)));
  } catch {
    return new Set();
  }
}

export async function putBlob(store: SyncStore, workspaceId: string, blobName: string, bytes: Uint8Array): Promise<void> {
  await store.put(storePath(blobsDirName(workspaceId), blobName), bytes);
}

export async function getBlob(store: SyncStore, workspaceId: string, blobName: string): Promise<Uint8Array | null> {
  return store.get(storePath(blobsDirName(workspaceId), blobName));
}
