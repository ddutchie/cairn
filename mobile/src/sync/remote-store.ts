/**
 * The SyncStore behind a workspace that syncs through the user's own bucket
 * or their Dropbox, and its errors in plain words.
 */

import type { SyncStore } from "@cairn/shared/sync/store";
import { explainS3Error } from "@cairn/shared/sync/s3-store";
import { explainDropboxError } from "@cairn/shared/sync/dropbox-store";
import { getBucketStore } from "./bucket";
import { getDropboxStore } from "./dropbox";
import type { StoreVia } from "./source-via";

/** The store for that place, or null when this phone has lost its way in (no bucket, signed out). */
export function storeFor(via: StoreVia): Promise<SyncStore | null> {
  return via === "s3" ? getBucketStore() : getDropboxStore();
}

export function explainStoreError(via: StoreVia, err: unknown): string {
  return via === "s3" ? explainS3Error(err) : explainDropboxError(err);
}
