/**
 * Discover the workspaces published in a shared sync folder — pure helpers, no
 * Node/fs deps, so the desktop (Node fs) and the phone (iCloud container) list
 * a folder's workspaces the same way. Each platform reads the directory and the
 * file text itself and hands the results to these functions.
 *
 * A workspace is present when some device published an oplog for it
 * (`oplog-<deviceId>-<workspaceId>.ndjson`). Workspaces with a removal marker
 * (`removed-<workspaceId>.json`) are left out, and so are legacy unsuffixed
 * oplogs, which carry no workspace id.
 */

import type { OplogEntry } from "./engine";
import { isOplogEntry } from "./oplog-guard";
import { parseWorkspaceIdFromOplogName } from "./oplog-name";
import { parseRemovalMarkerName } from "./removal-marker";

/** A workspace found in the shared folder. `name` is null until an oplog names it. */
export interface SyncSource {
  workspaceId: string;
  name: string | null;
}

/** One directory entry: `name` is the bare file name, `raw` what the platform listed (a path or placeholder). */
export interface FolderEntry {
  name: string;
  raw: string;
}

/**
 * Group the folder's oplog files by the workspace they belong to. Files written
 * by `selfDeviceId` are skipped (a device's own writeback is not a source to
 * offer it), as are workspaces that carry a removal marker.
 */
export function groupOplogFilesByWorkspace(entries: readonly FolderEntry[], selfDeviceId?: string | null): Map<string, FolderEntry[]> {
  const removed = new Set<string>();
  for (const e of entries) {
    const id = parseRemovalMarkerName(e.name);
    if (id) removed.add(id);
  }
  const selfPrefix = selfDeviceId ? `oplog-${selfDeviceId}-` : null;
  const byWorkspace = new Map<string, FolderEntry[]>();
  for (const e of entries) {
    if (selfPrefix && e.name.startsWith(selfPrefix)) continue;
    const workspaceId = parseWorkspaceIdFromOplogName(e.name);
    if (!workspaceId || removed.has(workspaceId)) continue;
    const list = byWorkspace.get(workspaceId) ?? [];
    list.push(e);
    byWorkspace.set(workspaceId, list);
  }
  return byWorkspace;
}

/** Parse an oplog file's ndjson text, skipping partial or corrupt lines. */
export function parseOplogText(text: string): OplogEntry[] {
  const out: OplogEntry[] = [];
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    try {
      const parsed = JSON.parse(t) as unknown;
      if (isOplogEntry(parsed)) out.push(parsed);
    } catch {
      // partial line (file still syncing) or corrupt — skip
    }
  }
  return out;
}

/**
 * The workspace's own name from an oplog: the latest `put` on the `workspaces`
 * row whose id is `workspaceId`. Null when the oplog doesn't carry it.
 */
export function workspaceNameFromEntries(entries: readonly OplogEntry[], workspaceId: string): string | null {
  let name: string | null = null;
  for (const e of entries) {
    if (e.entity !== "workspaces" || e.entity_id !== workspaceId) continue;
    if (e.op === "put" && e.payload && typeof e.payload.name === "string") {
      name = e.payload.name; // later entries win (an exported oplog is HLC-ordered)
    }
  }
  return name;
}

/**
 * List the folder's workspaces with their names. `readText` returns a file's
 * text ("" when it can't be read); files are read only until one names the
 * workspace. Sorted by name, then id.
 */
export async function listFolderSources(
  entries: readonly FolderEntry[],
  selfDeviceId: string | null | undefined,
  readText: (entry: FolderEntry) => Promise<string>,
): Promise<SyncSource[]> {
  const out: SyncSource[] = [];
  for (const [workspaceId, files] of groupOplogFilesByWorkspace(entries, selfDeviceId)) {
    let name: string | null = null;
    for (const f of files) {
      const text = await readText(f);
      if (!text) continue;
      name = workspaceNameFromEntries(parseOplogText(text), workspaceId);
      if (name) break;
    }
    out.push({ workspaceId, name });
  }
  out.sort((a, b) => (a.name ?? a.workspaceId).localeCompare(b.name ?? b.workspaceId));
  return out;
}
