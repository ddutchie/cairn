/**
 * Find the workspaces this phone can open: those published to the iCloud sync
 * folder and, when the user has added one, those in their own bucket. Each
 * bucket-only workspace is remembered as syncing through the bucket, so
 * opening it from any list (onboarding, the switcher) syncs the right way.
 */

import { getDeviceId } from "@/db";
import { listStoreWorkspaces } from "@cairn/shared/sync/store-transport";
import { getSyncFolderPath, iCloudAvailable } from "./folder";
import { listSources } from "./fs-transport";
import { getBucketStore, setSourceVia } from "./bucket";
import { mergeFoundSources, type FoundSource } from "./switcher-sources";

export interface SourceScan {
  sources: FoundSource[];
  /** iCloud is signed in and its Cairn folder could be opened. */
  icloudReady: boolean;
  /** The user has added a bucket on this phone. */
  bucketSaved: boolean;
}

export async function scanSources(): Promise<SourceScan> {
  const deviceId = getDeviceId();
  const [icloud, bucket] = await Promise.all([
    (async () => {
      if (!(await iCloudAvailable())) return null;
      const folder = await getSyncFolderPath();
      return folder ? listSources(folder, deviceId) : null;
    })().catch(() => null),
    (async () => {
      const store = await getBucketStore();
      return store ? listStoreWorkspaces(store, deviceId) : null;
    })().catch(() => null),
  ]);
  const sources = mergeFoundSources(icloud ?? [], bucket ?? []);
  for (const s of sources) if (s.via === "s3") setSourceVia(s.workspaceId, "s3");
  return { sources, icloudReady: icloud !== null, bucketSaved: bucket !== null };
}
