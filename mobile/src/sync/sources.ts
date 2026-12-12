/**
 * Find the workspaces this phone can open: those published to the iCloud sync
 * folder and, when the user has added them, those in their own bucket and
 * their Dropbox. Each workspace found only in a bucket or Dropbox is
 * remembered as syncing through it, so opening it from any list (onboarding,
 * the switcher) syncs the right way.
 */

import { getDeviceId } from "@/db";
import { listStoreWorkspaces } from "@cairn/shared/sync/store-transport";
import type { SyncStore } from "@cairn/shared/sync/store";
import { getSyncFolderPath, iCloudAvailable } from "./folder";
import { listSources } from "./fs-transport";
import { getBucketStore } from "./bucket";
import { getDropboxStore } from "./dropbox";
import { getSourceVia, isStoreVia, setSourceVia } from "./source-via";
import { mergeFoundSources, type FoundSource, type SwitcherSource } from "./switcher-sources";

export interface SourceScan {
  sources: FoundSource[];
  /** iCloud is signed in and its Cairn folder could be opened. */
  icloudReady: boolean;
  /** The user has added a bucket on this phone. */
  bucketSaved: boolean;
  /** The user has signed in to Dropbox on this phone. */
  dropboxSignedIn: boolean;
}

async function listStore(getStore: () => Promise<SyncStore | null>, deviceId: string): Promise<SwitcherSource[] | null> {
  const store = await getStore();
  return store ? listStoreWorkspaces(store, deviceId) : null;
}

export async function scanSources(): Promise<SourceScan> {
  const deviceId = getDeviceId();
  const [icloud, bucket, dropbox] = await Promise.all([
    (async () => {
      if (!(await iCloudAvailable())) return null;
      const folder = await getSyncFolderPath();
      return folder ? listSources(folder, deviceId) : null;
    })().catch(() => null),
    listStore(getBucketStore, deviceId).catch(() => null),
    listStore(getDropboxStore, deviceId).catch(() => null),
  ]);
  const sources = mergeFoundSources(
    icloud ?? [],
    [
      { via: "s3", sources: bucket ?? [] },
      { via: "dropbox", sources: dropbox ?? [] },
    ],
    getSourceVia,
  );
  for (const s of sources) if (isStoreVia(s.via)) setSourceVia(s.workspaceId, s.via);
  return { sources, icloudReady: icloud !== null, bucketSaved: bucket !== null, dropboxSignedIn: dropbox !== null };
}
