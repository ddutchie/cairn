/**
 * Synced attachment (image) access on mobile.
 *
 * The desktop publishes bytes as write-once, content-addressed files in the
 * shared iCloud folder (`blobs-<workspaceId>/<sha256>.<ext>`; see
 * shared/sync/attachments.ts) and the `attachments` manifest rows map an embed
 * name to a hash. The iCloud folder IS the mobile store: iCloud keeps files as
 * placeholders until requested, which gives lazy download for free, and a file
 * only appears materialised once complete (so no partial-read hazard here).
 *
 * This module only READS that store (lookup, URIs, download requests); images
 * added on the phone are written by notes/insert-image.ts.
 *
 * A workspace that syncs through the user's own bucket keeps its images in
 * the app's documents instead (`bucket-blobs/blobs-<workspaceId>/`): sync
 * downloads the ones notes use and uploads the ones added on this phone.
 */

import { readDir, startDownloadingUbiquitousItem, PathUtils } from "react-native-cloud-store";
import { Directory, File, Paths } from "expo-file-system";
import * as ExpoCrypto from "expo-crypto";
import { blobFileName, blobsDirName, isSha256Hex } from "@cairn/shared/sync/attachments";
import { getBlob, listBlobNames, putBlob } from "@cairn/shared/sync/store-transport";
import { getActiveSource, getDb, getSourceDb } from "@/db";
import { syncFolderPathSync } from "./folder";
import { getBucketStore, getSourceVia } from "./bucket";
import { planBlobTransfers } from "./store-sync";

/** Max placeholder downloads requested per call (keeps a first sync gentle). */
const MAX_DOWNLOADS_PER_CALL = 60;

interface ManifestHit {
  hash: string;
  ext: string;
}

/** The newest live manifest row for an embed name in the active workspace. */
export function lookupAttachment(name: string): ManifestHit | null {
  const ws = getActiveSource();
  if (!ws) return null;
  try {
    const row = getDb().getFirstSync<ManifestHit>(
      `SELECT hash, ext FROM attachments
        WHERE workspace_id = ? AND name = ? AND deleted_at IS NULL
        ORDER BY updated_at DESC LIMIT 1`,
      ws,
      name,
    );
    return row && isSha256Hex(row.hash) ? row : null;
  } catch {
    return null;
  }
}

function blobDirPath(workspaceId: string): string | null {
  const folder = syncFolderPathSync();
  return folder ? PathUtils.join(folder, blobsDirName(workspaceId)) : null;
}

/** Where a bucket workspace keeps its images on this phone. */
export function bucketBlobDir(workspaceId: string): Directory {
  return new Directory(Paths.document, "bucket-blobs", blobsDirName(workspaceId));
}

/** file:// URI of a downloaded blob, or null when it isn't on this device (yet). */
export function blobFileUri(workspaceId: string, hash: string, ext: string): string | null {
  if (getSourceVia(workspaceId) === "s3") {
    try {
      const file = new File(bucketBlobDir(workspaceId), blobFileName(hash, ext));
      return file.exists ? file.uri : null;
    } catch {
      return null;
    }
  }
  const dir = blobDirPath(workspaceId);
  if (!dir) return null;
  try {
    const uri = encodeURI(`file://${PathUtils.join(dir, blobFileName(hash, ext))}`);
    return new File(uri).exists ? uri : null;
  } catch {
    return null;
  }
}

/** Resolve an embed name to a displayable local URI, or null (not synced / not downloaded). */
export function resolveEmbedUri(name: string): string | null {
  const ws = getActiveSource();
  if (!ws) return null;
  const hit = lookupAttachment(name);
  return hit ? blobFileUri(ws, hit.hash, hit.ext) : null;
}

/**
 * Ask iCloud to download any blob of a live manifest row that is still a
 * placeholder. Fire-and-forget: downloads complete in the background and the
 * image component notices the file appearing. Best effort, never throws.
 */
export async function requestMissingBlobs(workspaceId: string): Promise<number> {
  if (getSourceVia(workspaceId) === "s3") return syncBucketBlobs(workspaceId);
  const dir = blobDirPath(workspaceId);
  if (!dir) return 0;
  let entries: string[];
  try {
    entries = await readDir(dir);
  } catch {
    return 0; // desktop hasn't published any images yet
  }
  let wanted: Set<string>;
  try {
    const rows = getDb().getAllSync<ManifestHit>(
      "SELECT hash, ext FROM attachments WHERE workspace_id = ? AND deleted_at IS NULL",
      workspaceId,
    );
    wanted = new Set(rows.filter((r) => isSha256Hex(r.hash)).map((r) => `${r.hash}.${r.ext}`));
  } catch {
    return 0;
  }
  let started = 0;
  for (const entry of entries) {
    if (started >= MAX_DOWNLOADS_PER_CALL) break;
    const raw = entry.split("/").filter(Boolean).pop() ?? "";
    const base = PathUtils.iCloudRemoveDotExt(raw);
    if (base === raw || !wanted.has(base)) continue; // already materialised, or not ours
    try {
      await startDownloadingUbiquitousItem(PathUtils.join(dir, raw));
      started++;
    } catch {
      /* best effort */
    }
  }
  return started;
}

/** `<hash>.<ext>` of every live manifest row in a workspace. */
function wantedBlobNames(workspaceId: string): Set<string> {
  const rows = getSourceDb(workspaceId).getAllSync<ManifestHit>(
    "SELECT hash, ext FROM attachments WHERE workspace_id = ? AND deleted_at IS NULL",
    workspaceId,
  );
  const out = new Set<string>();
  for (const r of rows) {
    try {
      out.add(blobFileName(r.hash, r.ext));
    } catch {
      /* a malformed row names no file */
    }
  }
  return out;
}

function hexOf(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Images notes use are seldom many; a quiet check is one list call, at most once a minute per workspace. */
const BUCKET_BLOB_INTERVAL_MS = 60_000;
const bucketBlobRuns = new Map<string, { at: number; run: Promise<number> | null }>();

/**
 * Bring a bucket workspace's images up to date: download the ones live notes
 * use that aren't on this phone (checked against their hash before they're
 * kept), and upload the ones added here that the bucket doesn't have.
 * Returns the number of files moved. Best effort, never throws; `force`
 * skips the once-a-minute limit (a sync just ran).
 */
export function syncBucketBlobs(workspaceId: string, force = false): Promise<number> {
  const last = bucketBlobRuns.get(workspaceId);
  if (last?.run) return last.run;
  if (!force && last && Date.now() - last.at < BUCKET_BLOB_INTERVAL_MS) return Promise.resolve(0);
  const run = syncBucketBlobsNow(workspaceId)
    .catch(() => 0)
    .finally(() => bucketBlobRuns.set(workspaceId, { at: Date.now(), run: null }));
  bucketBlobRuns.set(workspaceId, { at: Date.now(), run });
  return run;
}

async function syncBucketBlobsNow(workspaceId: string): Promise<number> {
  const store = await getBucketStore();
  if (!store) return 0;
  const wanted = wantedBlobNames(workspaceId);
  if (wanted.size === 0) return 0;
  const dir = bucketBlobDir(workspaceId);
  dir.create({ intermediates: true, idempotent: true });
  const onPhone = new Set(dir.list().filter((e): e is File => e instanceof File).map((f) => f.name));
  const inBucket = await listBlobNames(store, workspaceId);
  const plan = planBlobTransfers(inBucket, onPhone, wanted, MAX_DOWNLOADS_PER_CALL);
  let moved = 0;
  for (const name of plan.download) {
    try {
      const bytes = await getBlob(store, workspaceId, name);
      if (!bytes) continue;
      const copy = new Uint8Array(bytes);
      const hash = hexOf(await ExpoCrypto.digest(ExpoCrypto.CryptoDigestAlgorithm.SHA256, copy));
      if (!name.startsWith(`${hash}.`)) continue; // not the image its name says: leave it
      new File(dir, name).write(copy);
      moved++;
    } catch {
      /* the next sync tries again */
    }
  }
  for (const name of plan.upload) {
    try {
      const bytes = new Uint8Array(await new File(dir, name).arrayBuffer());
      await putBlob(store, workspaceId, name, bytes);
      moved++;
    } catch {
      /* the next sync tries again */
    }
  }
  return moved;
}
