/**
 * Join a workspace that another device publishes in the sync folder.
 *
 * The joined workspace gets its own local folder and its own cairn.db, next to
 * whatever workspaces this computer already has. Nothing is merged: the new
 * database pins the joined workspace's id, so it reads and publishes only that
 * workspace's oplog files (see getSourceWorkspaceId). The sync folder still
 * holds only oplog files and blobs; the database stays in the local folder.
 *
 * Lives under electron/sync/ (type-checked via tsconfig.shared-node.json). The
 * workspace swap and the workspace config are electron-scoped, so they are
 * passed in as `JoinDeps`.
 */

import fs from "fs";
import path from "path";
import type Database from "better-sqlite3";
import { assertSafeId, oplogFileName } from "../../shared/sync/oplog-name";
import { listFolderWorkspacesAsync } from "../../shared/sync/transport";
import type { SyncSource } from "../../shared/sync/folder-scan";
import { getDesktopEngine, getSourceWorkspaceId, setSourceWorkspaceId, setSyncFolder, syncDesktop } from "./desktop-sync";

export interface JoinDeps {
  /** The live app database (read at call time: it changes when the workspace swaps). */
  getDb: () => Database.Database;
  getWorkspacePath: () => string;
  /** Swap the app onto the workspace in `workspacePath` (main.ts reinitialise). */
  reinitialise: (workspacePath: string) => Promise<void>;
  /** Persist `workspacePath` as the workspace to open on the next launch. */
  persistWorkspace: (workspacePath: string) => void;
}

export interface JoinRequest {
  syncFolder: string;
  workspaceId: string;
  workspacePath: string;
}

/** Files an OS drops into folders on its own; a folder holding only these counts as empty. */
const IGNORABLE_FILES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);
const DB_FILES = ["cairn.db", "cairn.db-wal", "cairn.db-shm"];

function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * Why `workspacePath` can't hold a joined workspace, or null when it can. The
 * folder has to be empty (a folder of notes would be imported into the joined
 * workspace) and must not sit inside the sync folder, or the other way round:
 * the database never goes in the sync folder.
 */
export function joinTargetProblem(syncFolder: string, workspacePath: string): string | null {
  if (!path.isAbsolute(syncFolder) || !path.isAbsolute(workspacePath)) {
    return "Pick a full folder path.";
  }
  const sync = path.resolve(syncFolder);
  const target = path.resolve(workspacePath);
  if (isInside(target, sync) || isInside(sync, target)) {
    return "Pick a folder outside the sync folder. Cairn keeps the workspace's database on this computer and only puts sync files in the sync folder.";
  }
  let names: string[];
  try {
    names = fs.readdirSync(target);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    return "Cairn can't read that folder.";
  }
  if (names.some((n) => !IGNORABLE_FILES.has(n))) {
    return "Pick an empty folder. The joined workspace's notes are written there.";
  }
  return null;
}

/**
 * The workspaces in `syncFolder` this computer can join, marking the one the
 * open workspace already syncs as (`current`).
 */
export async function listJoinableWorkspaces(
  syncFolder: string,
  db: Database.Database,
): Promise<Array<SyncSource & { current: boolean }>> {
  const current = getSourceWorkspaceId(db);
  const sources = await listFolderWorkspacesAsync(syncFolder);
  return sources.map((s) => ({ ...s, current: s.workspaceId === current }));
}

/**
 * Join `workspaceId` from `syncFolder` into a new workspace at `workspacePath`
 * and switch to it. If nothing from the workspace arrives, or the first sync
 * fails, the app goes back to the workspace it had open, the half-made database
 * is removed and the error is rethrown.
 */
export async function joinSyncedWorkspace(deps: JoinDeps, req: JoinRequest): Promise<{ name: string | null }> {
  assertSafeId(req.workspaceId, "workspaceId");
  const problem = joinTargetProblem(req.syncFolder, req.workspacePath);
  if (problem) throw new Error(problem);
  const available = await listFolderWorkspacesAsync(req.syncFolder);
  if (!available.some((s) => s.workspaceId === req.workspaceId)) {
    throw new Error("That workspace isn't in the sync folder any more.");
  }

  const workspacePath = path.resolve(req.workspacePath);
  const previous = deps.getWorkspacePath();
  const folderExisted = fs.existsSync(workspacePath);
  await deps.reinitialise(workspacePath);
  const joinedDb = deps.getDb();
  try {
    // Pin first: until the first sync creates the workspace row, the database
    // would otherwise have no source id and read every workspace in the folder.
    setSourceWorkspaceId(joinedDb, req.workspaceId);
    setSyncFolder(joinedDb, req.syncFolder);
    await syncDesktop(joinedDb);
    const row = joinedDb.prepare("SELECT name FROM workspaces WHERE id = ?").get(req.workspaceId) as
      | { name: string }
      | undefined;
    if (!row) {
      throw new Error("Nothing from that workspace has arrived yet. If the sync folder is still downloading, try again in a minute.");
    }
    deps.persistWorkspace(workspacePath);
    return { name: row.name };
  } catch (err) {
    // The first sync may already have published this device's (empty) oplog for
    // the workspace; take it back so a failed join leaves no stray device behind.
    let deviceId: string | null = null;
    try {
      deviceId = getDesktopEngine(joinedDb).deviceId;
    } catch {
      /* no engine: nothing was published */
    }
    await deps.reinitialise(previous);
    if (deviceId) {
      try {
        fs.rmSync(path.join(req.syncFolder, oplogFileName(deviceId, req.workspaceId)), { force: true });
      } catch {
        /* best effort */
      }
    }
    try {
      joinedDb.close();
    } catch {
      /* already closed */
    }
    // Remove only what the join made, so the same folder can be tried again.
    for (const f of DB_FILES) {
      try {
        fs.rmSync(path.join(workspacePath, f), { force: true });
      } catch {
        /* best effort */
      }
    }
    if (!folderExisted) {
      try {
        fs.rmdirSync(workspacePath);
      } catch {
        /* not empty (notes already written) or gone */
      }
    }
    throw err;
  }
}
