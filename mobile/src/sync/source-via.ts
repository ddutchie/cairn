/**
 * Where each workspace on this phone syncs, kept in the meta DB as
 * `source_via.<id>`: "s3" for one found in the user's own bucket, "dropbox"
 * for one found in their Dropbox, nothing for iCloud.
 */

import { deleteMeta, getMeta, setMeta } from "@/db";

export type SourceVia = "icloud" | "s3" | "dropbox";

/** The places other than iCloud: they sync through a SyncStore. */
export type StoreVia = Exclude<SourceVia, "icloud">;

const viaKey = (workspaceId: string) => `source_via.${workspaceId}`;

/** Where a workspace on this phone syncs. */
export function getSourceVia(workspaceId: string): SourceVia {
  const via = getMeta(viaKey(workspaceId));
  return via === "s3" || via === "dropbox" ? via : "icloud";
}

/** Remember where a workspace syncs. */
export function setSourceVia(workspaceId: string, via: SourceVia): void {
  setMeta(viaKey(workspaceId), via);
}

/** Forget where a removed workspace synced. */
export function forgetSourceVia(workspaceId: string): void {
  deleteMeta(viaKey(workspaceId));
}

/** True when the workspace syncs through the bucket or Dropbox rather than iCloud. */
export function isStoreVia(via: SourceVia): via is StoreVia {
  return via !== "icloud";
}

/** How the status line names the place ("your bucket", "your Dropbox"). */
export function storePlace(via: StoreVia): string {
  return via === "s3" ? "your bucket" : "your Dropbox";
}

/** What to do when the phone has lost its way into that place. */
export function reconnectHint(via: StoreVia): string {
  return via === "s3" ? "Add the bucket again in Settings, Sync." : "Sign in to Dropbox again in Settings, Sync.";
}
