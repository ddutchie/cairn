/**
 * Join a workspace that another device publishes in the sync folder, or in the
 * signed-in Dropbox.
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
import type { SyncSource } from "../../shared/sync/folder-scan";
import { FolderStore } from "../../shared/sync/folder-store";
import type { SyncStore } from "../../shared/sync/store";
import { listStoreWorkspaces } from "../../shared/sync/store-transport";
import { getAllWorkspaces } from "../db/workspace-queries";
import {
  getDesktopEngine,
  getServiceStore,
  getSourceWorkspaceId,
  serviceLabel,
  serviceNotReadyMessage,
  setSourceWorkspaceId,
  setSyncFolder,
  setSyncService,
  syncDesktop,
  type SyncService,
} from "./desktop-sync";

export interface JoinDeps {
  /** The live app database (read at call time: it changes when the workspace swaps). */
  getDb: () => Database.Database;
  getWorkspacePath: () => string;
  /** Swap the app onto the workspace in `workspacePath` (main.ts reinitialise). */
  reinitialise: (workspacePath: string) => Promise<void>;
  /** Persist `workspacePath` as the workspace to open on the next launch. */
  persistWorkspace: (workspacePath: string) => void;
}

/** Where the workspace to join is published: a sync folder, or a sync service. */
export type JoinSource = { syncFolder: string; service?: undefined } | { service: SyncService; syncFolder?: undefined };

export type JoinRequest = JoinSource & {
  workspaceId: string;
  workspacePath: string;
};

/** The store a join reads from. Throws when a service is signed out. */
function sourceStore(source: JoinSource): SyncStore {
  if (source.service) {
    const store = getServiceStore(source.service);
    if (!store) throw new Error(serviceNotReadyMessage(source.service));
    return store;
  }
  return new FolderStore(source.syncFolder);
}

/** Files an OS drops into folders on its own; a folder holding only these counts as empty. */
const IGNORABLE_FILES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);
const DB_FILES = ["cairn.db", "cairn.db-wal", "cairn.db-shm"];

function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  if (rel === "") return true;
  // Only a ".." segment leaves `parent`; a child named "..notes" is still inside.
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/**
 * The real location of `p`, following symlinks and aliases. A path that doesn't
 * exist yet resolves through its nearest existing ancestor, so a new folder
 * under a link still compares by where it will really be created.
 */
function canonicalPath(p: string): string {
  const missing: string[] = [];
  let current = path.resolve(p);
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(current), ...missing.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(p);
      missing.push(path.basename(current));
      current = parent;
    }
  }
}

/**
 * Why `workspacePath` can't hold a joined workspace, or null when it can. The
 * folder has to be empty (a folder of notes would be imported into the joined
 * workspace) and must not sit inside the sync folder, or the other way round:
 * the database never goes in the sync folder. Pass a null sync folder when
 * joining from a service (Dropbox), which has no local folder to clash with.
 */
export function joinTargetProblem(syncFolder: string | null, workspacePath: string): string | null {
  if ((syncFolder !== null && !path.isAbsolute(syncFolder)) || !path.isAbsolute(workspacePath)) {
    return "Pick a full folder path.";
  }
  if (syncFolder !== null) {
    // Compare real locations, so a link to the sync folder can't hide that the
    // target is inside it.
    const sync = canonicalPath(syncFolder);
    const target = canonicalPath(workspacePath);
    if (isInside(target, sync) || isInside(sync, target)) {
      return "Pick a folder outside the sync folder. Cairn keeps the workspace's database on this computer and only puts sync files in the sync folder.";
    }
  }
  let names: string[];
  try {
    names = fs.readdirSync(workspacePath);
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
 * The workspaces in a sync folder or service this computer can join, marking
 * the one the open workspace already syncs as (`current`).
 */
export async function listJoinableWorkspaces(
  source: JoinSource,
  db: Database.Database,
): Promise<Array<SyncSource & { current: boolean }>> {
  const current = getSourceWorkspaceId(db);
  const sources = await listStoreWorkspaces(sourceStore(source));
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
  const problem = joinTargetProblem(req.service ? null : req.syncFolder, req.workspacePath);
  if (problem) throw new Error(problem);
  const store = sourceStore(req);
  const available = await listStoreWorkspaces(store);
  if (!available.some((s) => s.workspaceId === req.workspaceId)) {
    throw new Error(req.service ? `That workspace isn't in ${serviceLabel(req.service)} any more.` : "That workspace isn't in the sync folder any more.");
  }

  const workspacePath = path.resolve(req.workspacePath);
  const previous = deps.getWorkspacePath();
  const previousDb = deps.getDb();
  const folderExisted = fs.existsSync(workspacePath);
  try {
    // Inside the try: a swap that fails partway still gets cleaned up below.
    await deps.reinitialise(workspacePath);
    const joinedDb = deps.getDb();
    // Pin first: until the first sync creates the workspace row, the database
    // would otherwise have no source id and read every workspace in the folder.
    setSourceWorkspaceId(joinedDb, req.workspaceId);
    if (req.service) setSyncService(joinedDb, req.service);
    else setSyncFolder(joinedDb, req.syncFolder);
    await syncDesktop(joinedDb);
    const row = getAllWorkspaces(joinedDb).find((w) => w.id === req.workspaceId);
    if (!row) {
      throw new Error(
        req.service
          ? "Nothing from that workspace has arrived yet. Try again in a minute."
          : "Nothing from that workspace has arrived yet. If the sync folder is still downloading, try again in a minute.",
      );
    }
    deps.persistWorkspace(workspacePath);
    return { name: row.name };
  } catch (err) {
    await undoJoin(deps, { previous, previousDb, workspacePath, folderExisted, store, workspaceId: req.workspaceId }, err);
    throw err;
  }
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Put the previous workspace back and remove what a failed join made: this
 * device's oplog for the workspace, the new database and, if the join created
 * it, the folder. Each step runs on its own, so one failing doesn't skip the
 * rest. If the previous workspace can't be reopened, the error says so along
 * with why the join failed.
 */
async function undoJoin(
  deps: JoinDeps,
  ctx: { previous: string; previousDb: Database.Database; workspacePath: string; folderExisted: boolean; store: SyncStore; workspaceId: string },
  joinError: unknown,
): Promise<void> {
  // The swap may have failed before it took the new database live.
  const joinedDb = deps.getDb() !== ctx.previousDb ? deps.getDb() : null;
  let deviceId: string | null = null;
  if (joinedDb) {
    try {
      deviceId = getDesktopEngine(joinedDb).deviceId;
    } catch {
      /* no engine: nothing was published */
    }
  }

  let restoreError: unknown = null;
  if (joinedDb || path.resolve(deps.getWorkspacePath()) !== path.resolve(ctx.previous)) {
    try {
      await deps.reinitialise(ctx.previous);
    } catch (err) {
      restoreError = err;
    }
  }

  // The first sync may already have published this device's (empty) oplog for
  // the workspace; take it back so a failed join leaves no stray device behind.
  if (deviceId) {
    try {
      await ctx.store.remove(oplogFileName(deviceId, ctx.workspaceId));
    } catch {
      /* best effort */
    }
  }

  // Only dispose of the new database once the app no longer uses it.
  const stillLive = joinedDb !== null && deps.getDb() === joinedDb;
  if (!stillLive) {
    if (joinedDb) {
      try {
        joinedDb.close();
      } catch {
        /* already closed */
      }
    }
    // Remove only what the join made, so the same folder can be tried again.
    for (const f of DB_FILES) {
      try {
        fs.rmSync(path.join(ctx.workspacePath, f), { force: true });
      } catch {
        /* best effort */
      }
    }
    if (!ctx.folderExisted) {
      try {
        fs.rmdirSync(ctx.workspacePath);
      } catch {
        /* not empty (notes already written) or gone */
      }
    }
  }

  if (restoreError) {
    throw new Error(
      `${messageOf(joinError)} Cairn also couldn't reopen your previous workspace (${messageOf(restoreError)}). Restart Cairn to open it again.`,
    );
  }
}
