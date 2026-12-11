/**
 * Mobile sync transport over the iCloud container (react-native-cloud-store).
 *
 * MULTI-SOURCE file layout (shared with desktop):
 *   <syncFolder>/oplog-<deviceId>-<workspaceId>.ndjson  — one JSON OplogEntry
 * per line. The <workspaceId> suffix identifies the SOURCE, so many devices and
 * many workspaces share ONE folder while each reader selects only its
 * workspace's files (the privacy boundary). Async because iCloud I/O is async
 * and peer files may need downloading (iCloud stores placeholders until
 * materialized).
 */

import {
  writeFile,
  readFile,
  readDir,
  exist,
  startDownloadingUbiquitousItem,
  unlink,
  PathUtils,
} from "react-native-cloud-store";
import * as Crypto from "expo-crypto";
import type { OplogEntry } from "@cairn/shared/sync/engine";
import { parseWorkspaceIdFromOplogName } from "@cairn/shared/sync/oplog-name";
import { isOplogEntry } from "@cairn/shared/sync/oplog-guard";
import { parseRemovalMarkerName, removalMarkerName, serializeRemovalMarker } from "@cairn/shared/sync/removal-marker";
import { listFolderSources, type SyncSource } from "@cairn/shared/sync/folder-scan";

/** This device's oplog file for a given source workspace. */
function oplogFileName(deviceId: string, workspaceId: string): string {
  return `oplog-${deviceId}-${workspaceId}.ndjson`;
}

/** True if `fileName` is an oplog belonging to `workspaceId` (suffix match, not
 * a "-" split — device/workspace ids are nanoids that may contain "-"). */
function isOplogForWorkspace(fileName: string, workspaceId: string): boolean {
  return fileName.startsWith("oplog-") && fileName.endsWith(`-${workspaceId}.ndjson`);
}

/** Normalise a readDir entry (possibly a full path + iCloud placeholder) to a
 * bare filename with the ".icloud" placeholder extension stripped. */
function baseName(entryPath: string): string {
  const name = entryPath.split("/").filter(Boolean).pop() ?? "";
  return PathUtils.iCloudRemoveDotExt(name);
}

function toNdjson(entries: OplogEntry[]): string {
  return entries.map((e) => JSON.stringify(e)).join("\n") + (entries.length ? "\n" : "");
}

function parseNdjson(text: string): OplogEntry[] {
  const out: OplogEntry[] = [];
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    try {
      const parsed = JSON.parse(t) as unknown;
      if (isOplogEntry(parsed)) out.push(parsed);
    } catch {
      // skip partial/corrupt lines
    }
  }
  return out;
}

// The folder scan (grouping, removal markers, names) is shared with the desktop,
// which lists the same folder when a second computer joins a workspace.
export type { SyncSource };

/** Materialise (if an iCloud placeholder) and read a file's text, or "" on fail. */
async function readFileMaterialised(folder: string, name: string, rawEntry: string): Promise<string> {
  const filePath = PathUtils.join(folder, name);
  try {
    if (!(await exist(filePath))) {
      try {
        const rawName = rawEntry.split("/").filter(Boolean).pop() ?? name;
        await startDownloadingUbiquitousItem(PathUtils.join(folder, rawName));
      } catch {
        /* best effort */
      }
    }
    return await readFile(filePath);
  } catch {
    return "";
  }
}

/**
 * Discover the sources (workspaces) present in the shared folder by scanning
 * oplog filenames and collecting the distinct <workspaceId> suffixes, resolving
 * each workspace's display name from its oplog contents when available. Excludes
 * files this device itself wrote (its own writeback), so the picker shows the
 * desktop-published workspaces. Workspaces the desktop removed (marker file) are
 * left out.
 */
export async function listSources(folder: string, selfDeviceId: string): Promise<SyncSource[]> {
  let entries: string[] = [];
  try {
    entries = await readDir(folder);
  } catch {
    return [];
  }
  const files = entries.map((raw) => ({ name: baseName(raw), raw }));
  return listFolderSources(files, selfDeviceId, (f) => readFileMaterialised(folder, f.name, f.raw));
}

/**
 * True when the desktop removed `workspaceId` from the shared folder (it left a
 * `removed-<workspaceId>.json` marker). A phone that sees this stops publishing
 * its own oplog, which would otherwise resurrect the workspace for every device.
 */
export async function hasRemovalMarker(folder: string, workspaceId: string): Promise<boolean> {
  const marker = PathUtils.join(folder, removalMarkerName(workspaceId));
  if (await exist(marker)) return true;
  // An iCloud placeholder shows up as ".<name>.icloud" until it is downloaded.
  // Read errors propagate on purpose: "couldn't look" must not read as "no
  // marker", or sync would publish a workspace that was removed.
  const entries = await readDir(folder);
  return entries.some((e) => parseRemovalMarkerName(baseName(e)) === workspaceId);
}

/**
 * Remove a workspace from the shared folder: delete EVERY device's oplog for it
 * (this phone's and the desktop's) and leave a removal marker so other phones
 * stop re-publishing it. Nothing is lost for a device that still holds the
 * workspace: a desktop that is still connected rewrites its oplog on its next
 * tick (and clears the marker), which brings the workspace back on the phone.
 * Resolves with how many oplog files were deleted; throws if one can't be.
 */
export async function removeWorkspaceFromFolder(folder: string, deviceId: string, workspaceId: string): Promise<number> {
  const markerPath = PathUtils.join(folder, removalMarkerName(workspaceId));
  const hadMarker = await exist(markerPath);
  // Marker first: if we're interrupted halfway, phones still see "removed".
  await writeFile(
    markerPath,
    serializeRemovalMarker({ workspaceId, removedAt: new Date().toISOString(), deviceId }),
    { override: true },
  );
  let deleted = 0;
  try {
    for (const entryPath of await readDir(folder)) {
      const name = baseName(entryPath);
      // Exact id, not the suffix match readers use: "-ws1.ndjson" also ends
      // "oplog-<device>-team-ws1.ndjson", which belongs to another workspace.
      if (parseWorkspaceIdFromOplogName(name) !== workspaceId) continue;
      // Delete by the raw entry name: an undownloaded file is a ".<name>.icloud" placeholder.
      const rawName = entryPath.split("/").filter(Boolean).pop() ?? entryPath;
      lastWrittenDigest.delete(PathUtils.join(folder, name));
      await unlink(PathUtils.join(folder, rawName));
      deleted++;
    }
  } catch (e) {
    // Leave the workspace retryable: a marker we added would hide it from the
    // next scan while this phone still holds it. (Files already deleted stay
    // deleted; a connected desktop republishes them.)
    if (!hadMarker) await unlink(markerPath).catch(() => {});
    throw e;
  }
  return deleted;
}

/** Digest of the last oplog text this process wrote, per file path. */
const lastWrittenDigest = new Map<string, string>();

/**
 * Write (replace) this device's oplog file for `workspaceId` into the folder.
 * Skips the write when the content is unchanged since our last write and the
 * file is still there: sync runs every 25s while foregrounded, and rewriting
 * an identical (possibly multi-MB) file made iCloud re-upload it each time.
 * Returns whether a write happened.
 */
export async function writeOwnOplog(
  folder: string,
  deviceId: string,
  workspaceId: string,
  entries: OplogEntry[],
): Promise<boolean> {
  const path = PathUtils.join(folder, oplogFileName(deviceId, workspaceId));
  const text = toNdjson(entries);
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text);
  if (lastWrittenDigest.get(path) === digest && (await exist(path))) return false;
  await writeFile(path, text, { override: true });
  lastWrittenDigest.set(path, digest);
  return true;
}

/**
 * Read this device's own published oplog for `workspaceId`, or [] when there
 * is none. Used once after a local reset, so edits this phone published (and a
 * peer may not have read yet) come back before the file is overwritten.
 */
export async function readOwnOplog(folder: string, deviceId: string, workspaceId: string): Promise<OplogEntry[]> {
  const path = PathUtils.join(folder, oplogFileName(deviceId, workspaceId));
  if (!(await exist(path))) return [];
  return parseNdjson(await readFile(path));
}

/**
 * Read peer oplog entries for a SINGLE workspace, excluding this device's own
 * writeback file. Reading only `*-<workspaceId>.ndjson` IS the source-isolation
 * boundary: another workspace's files are never opened. Downloads iCloud
 * placeholders first so their contents are readable.
 */
export async function readSourceOplog(
  folder: string,
  workspaceId: string,
  selfDeviceId: string,
): Promise<OplogEntry[]> {
  let entries: string[] = [];
  try {
    entries = await readDir(folder);
  } catch {
    return [];
  }

  const selfFile = oplogFileName(selfDeviceId, workspaceId);
  const out: OplogEntry[] = [];
  for (const entryPath of entries) {
    const name = baseName(entryPath);
    if (!isOplogForWorkspace(name, workspaceId)) continue;
    if (name === selfFile) continue;

    const filePath = PathUtils.join(folder, name);
    try {
      // Materialise if it's still an iCloud placeholder, then read. Pass the
      // ORIGINAL entry name (may carry the ".icloud" placeholder ext) to the
      // downloader, but read from the materialised (stripped) path.
      if (!(await exist(filePath))) {
        try {
          const rawName = entryPath.split("/").filter(Boolean).pop() ?? name;
          await startDownloadingUbiquitousItem(PathUtils.join(folder, rawName));
        } catch {
          /* best effort */
        }
      }
      const text = await readFile(filePath);
      out.push(...parseNdjson(text));
    } catch {
      // Unreadable / still downloading; next sync retries.
    }
  }
  return out;
}
