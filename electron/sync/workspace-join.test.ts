/**
 * Joining a workspace from the sync folder: the new database gets only the
 * chosen workspace (nothing merged), keeps publishing as that workspace, and a
 * failed join puts the previous workspace back.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import BetterSqlite3 from "better-sqlite3";
import type Database from "better-sqlite3";
import fs from "fs";
import os from "os";
import path from "path";
import { applySchema } from "../db/schema";
import * as q from "../db/queries";
import {
  getSourceWorkspaceId,
  getSyncFolder,
  getSyncService,
  getSyncStatus,
  resetDesktopEngine,
  resetSyncStatus,
  setServiceStoreProvider,
  setSourceWorkspaceId,
  setSyncFolder,
  setSyncService,
  syncDesktop,
} from "./desktop-sync";
import { MemoryStore } from "../../shared/sync/memory-store";
import { resetStoreCaches } from "../../shared/sync/store-transport";
import { joinSyncedWorkspace, joinTargetProblem, listJoinableWorkspaces, type JoinDeps } from "./workspace-join";

function freshDb(): Database.Database {
  const db = new BetterSqlite3(":memory:");
  applySchema(db);
  return db;
}

/** A device that publishes `workspaceId` to the sync folder. */
async function publish(syncFolder: string, workspaceId: string, name: string, projectName: string): Promise<void> {
  const db = freshDb();
  q.createWorkspace(db, { id: workspaceId, name });
  q.createProject(db, { id: `${workspaceId}-p`, workspaceId, name: projectName });
  setSyncFolder(db, syncFolder);
  resetDesktopEngine();
  await syncDesktop(db);
  resetDesktopEngine();
  db.close();
}

/** Stand-in for main.ts: every folder gets its own database, swapped in place. */
function makeDeps(initialPath: string, initialDb: Database.Database) {
  const state = { path: initialPath, db: initialDb, persisted: [] as string[] };
  const dbs = new Map<string, Database.Database>([[initialPath, initialDb]]);
  const deps: JoinDeps = {
    getDb: () => state.db,
    getWorkspacePath: () => state.path,
    reinitialise: async (p) => {
      fs.mkdirSync(p, { recursive: true });
      fs.writeFileSync(path.join(p, "cairn.db"), ""); // what initDb would create
      let db = dbs.get(p);
      if (!db || !db.open) {
        db = freshDb();
        dbs.set(p, db);
      }
      resetDesktopEngine();
      state.db = db;
      state.path = p;
    },
    persistWorkspace: (p) => { state.persisted.push(p); },
  };
  return { deps, state };
}

describe("join a workspace from the sync folder", () => {
  let root: string;
  let syncFolder: string;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-join-"));
    syncFolder = path.join(root, "sync");
    fs.mkdirSync(syncFolder);
    await publish(syncFolder, "ws-team", "Team", "Roadmap");
    await publish(syncFolder, "ws-home", "Home", "Garden");
  });
  afterEach(() => {
    resetDesktopEngine();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("lists the folder's workspaces and marks the one open here", async () => {
    const own = freshDb();
    q.createWorkspace(own, { id: "ws-home", name: "Home" });
    const listed = await listJoinableWorkspaces({ syncFolder }, own);
    expect(listed).toEqual([
      { workspaceId: "ws-home", name: "Home", current: true },
      { workspaceId: "ws-team", name: "Team", current: false },
    ]);
  });

  it("pulls only the chosen workspace into a new database beside the current one", async () => {
    const own = freshDb();
    q.createWorkspace(own, { id: "ws-mine", name: "Mine" });
    const ownPath = path.join(root, "mine");
    const { deps, state } = makeDeps(ownPath, own);
    const target = path.join(root, "team-here");

    const result = await joinSyncedWorkspace(deps, { syncFolder, workspaceId: "ws-team", workspacePath: target });

    expect(result).toEqual({ name: "Team" });
    expect(state.path).toBe(target);
    expect(state.persisted).toEqual([target]);
    const joined = state.db;
    expect((joined.prepare("SELECT id FROM workspaces").all() as { id: string }[]).map((r) => r.id)).toEqual(["ws-team"]);
    expect((joined.prepare("SELECT name FROM projects").all() as { name: string }[]).map((r) => r.name)).toEqual(["Roadmap"]);
    expect(getSourceWorkspaceId(joined)).toBe("ws-team");
    expect(getSyncFolder(joined)).toBe(syncFolder);
    // The computer's own workspace is untouched.
    expect((own.prepare("SELECT id FROM workspaces").all() as { id: string }[]).map((r) => r.id)).toEqual(["ws-mine"]);
    // The joined database publishes as the joined workspace.
    expect(fs.readdirSync(syncFolder).filter((f) => f.endsWith("-ws-team.ndjson"))).toHaveLength(2);
  });

  it("refuses a folder that isn't empty or sits inside the sync folder", async () => {
    const busy = path.join(root, "busy");
    fs.mkdirSync(busy);
    fs.writeFileSync(path.join(busy, "note.md"), "# hi");
    expect(joinTargetProblem(syncFolder, busy)).toMatch(/empty folder/);
    expect(joinTargetProblem(syncFolder, path.join(syncFolder, "ws"))).toMatch(/outside the sync folder/);
    expect(joinTargetProblem(path.join(root, "a"), root)).toMatch(/outside the sync folder/);
    const quiet = path.join(root, "quiet");
    fs.mkdirSync(quiet);
    fs.writeFileSync(path.join(quiet, ".DS_Store"), "");
    expect(joinTargetProblem(syncFolder, quiet)).toBeNull();
    expect(joinTargetProblem(syncFolder, path.join(root, "not-yet"))).toBeNull();

    const own = freshDb();
    const { deps, state } = makeDeps(path.join(root, "mine"), own);
    await expect(joinSyncedWorkspace(deps, { syncFolder, workspaceId: "ws-team", workspacePath: busy })).rejects.toThrow(/empty folder/);
    expect(state.db).toBe(own);
  });

  it("goes back to the open workspace when the workspace isn't there", async () => {
    const own = freshDb();
    const ownPath = path.join(root, "mine");
    const { deps, state } = makeDeps(ownPath, own);
    await expect(
      joinSyncedWorkspace(deps, { syncFolder, workspaceId: "ws-gone", workspacePath: path.join(root, "x") }),
    ).rejects.toThrow(/isn't in the sync folder/);
    expect(state.path).toBe(ownPath);
    expect(state.persisted).toEqual([]);
  });

  it("goes back and cleans up when nothing from the workspace arrives", async () => {
    // A workspace whose only oplog names no workspace row (e.g. still downloading).
    fs.writeFileSync(path.join(syncFolder, "oplog-desktop_zz-ws-empty.ndjson"), "");
    const own = freshDb();
    const ownPath = path.join(root, "mine");
    const { deps, state } = makeDeps(ownPath, own);
    const target = path.join(root, "empty-here");

    await expect(
      joinSyncedWorkspace(deps, { syncFolder, workspaceId: "ws-empty", workspacePath: target }),
    ).rejects.toThrow(/Nothing from that workspace has arrived/);
    expect(state.path).toBe(ownPath);
    expect(state.db).toBe(own);
    expect(state.persisted).toEqual([]);
    expect(fs.existsSync(target)).toBe(false);
    // The failed join's own (empty) oplog was taken back out of the sync folder.
    expect(fs.readdirSync(syncFolder).filter((f) => f.endsWith("-ws-empty.ndjson"))).toEqual(["oplog-desktop_zz-ws-empty.ndjson"]);
  });
});

describe("join edge cases", () => {
  let root: string;
  let syncFolder: string;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-join-edge-"));
    syncFolder = path.join(root, "sync");
    fs.mkdirSync(syncFolder);
    await publish(syncFolder, "ws-team", "Team", "Roadmap");
  });
  afterEach(() => {
    resetDesktopEngine();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("counts a child named with two leading dots as inside the sync folder", () => {
    expect(joinTargetProblem(syncFolder, path.join(syncFolder, "..notes"))).toMatch(/outside the sync folder/);
    expect(joinTargetProblem(syncFolder, path.join(root, "..notes"))).toBeNull();
  });

  it("follows links before deciding whether the target is inside the sync folder", () => {
    const link = path.join(root, "sync-link");
    fs.symlinkSync(syncFolder, link, "dir");
    // Sync folder reached through a link, target given by its real path.
    expect(joinTargetProblem(link, path.join(syncFolder, "new"))).toMatch(/outside the sync folder/);
    // Real sync folder, target (not created yet) under the link.
    expect(joinTargetProblem(syncFolder, path.join(link, "new", "deeper"))).toMatch(/outside the sync folder/);
    // A folder elsewhere is still fine.
    expect(joinTargetProblem(link, path.join(root, "elsewhere"))).toBeNull();
  });

  it("cleans up when the swap onto the new folder fails partway", async () => {
    const own = freshDb();
    const ownPath = path.join(root, "mine");
    const { deps, state } = makeDeps(ownPath, own);
    const target = path.join(root, "broken-here");
    const swap = deps.reinitialise;
    deps.reinitialise = async (p) => {
      if (p !== target) return swap(p);
      fs.mkdirSync(p, { recursive: true });
      fs.writeFileSync(path.join(p, "cairn.db"), ""); // created, then setup fails
      throw new Error("schema setup failed");
    };

    await expect(
      joinSyncedWorkspace(deps, { syncFolder, workspaceId: "ws-team", workspacePath: target }),
    ).rejects.toThrow("schema setup failed");
    expect(state.path).toBe(ownPath);
    expect(state.db).toBe(own);
    expect(state.persisted).toEqual([]);
    // The same folder can be tried again.
    expect(fs.existsSync(target)).toBe(false);
  });

  it("still takes its oplog back and keeps both errors when the previous workspace can't reopen", async () => {
    fs.writeFileSync(path.join(syncFolder, "oplog-desktop_zz-ws-empty.ndjson"), "");
    const own = freshDb();
    const ownPath = path.join(root, "mine");
    const { deps, state } = makeDeps(ownPath, own);
    const target = path.join(root, "empty-here");
    const swap = deps.reinitialise;
    deps.reinitialise = async (p) => {
      if (p === ownPath) throw new Error("volume unavailable");
      return swap(p);
    };

    const failure = joinSyncedWorkspace(deps, { syncFolder, workspaceId: "ws-empty", workspacePath: target });
    await expect(failure).rejects.toThrow(/Nothing from that workspace has arrived/);
    await expect(failure).rejects.toThrow(/couldn't reopen your previous workspace \(volume unavailable\)/);
    expect(state.persisted).toEqual([]);
    expect(fs.readdirSync(syncFolder).filter((f) => f.endsWith("-ws-empty.ndjson"))).toEqual(["oplog-desktop_zz-ws-empty.ndjson"]);
    // The app still runs on the joined database, so it isn't deleted under it.
    expect(state.path).toBe(target);
    expect(state.db.open).toBe(true);
    expect(fs.existsSync(path.join(target, "cairn.db"))).toBe(true);
  });
});

describe("sync status after a workspace swap", () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-status-"));
  });
  afterEach(() => {
    resetDesktopEngine();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("drops the previous workspace's last sync time and state", async () => {
    const syncFolder = path.join(root, "sync");
    fs.mkdirSync(syncFolder);
    const synced = freshDb();
    q.createWorkspace(synced, { id: "ws-a", name: "A" });
    setSyncFolder(synced, syncFolder);
    await syncDesktop(synced);
    expect(getSyncStatus().lastSyncAt).not.toBeNull();

    const unsynced = freshDb();
    resetSyncStatus(unsynced);
    expect(getSyncStatus()).toMatchObject({ connected: false, state: "disabled", lastSyncAt: null });

    const otherSynced = freshDb();
    setSyncFolder(otherSynced, syncFolder);
    resetSyncStatus(otherSynced);
    expect(getSyncStatus()).toMatchObject({ connected: true, state: "idle", lastSyncAt: null });
  });
});

describe("source workspace pin", () => {
  it("wins over the oldest workspace, even before its row exists", () => {
    const db = freshDb();
    expect(getSourceWorkspaceId(db)).toBe("");
    setSourceWorkspaceId(db, "ws-joined");
    expect(getSourceWorkspaceId(db)).toBe("ws-joined");
    q.createWorkspace(db, { id: "ws-other", name: "Other" });
    expect(getSourceWorkspaceId(db)).toBe("ws-joined");
  });

  it("falls back to the oldest workspace without a pin", () => {
    const db = freshDb();
    q.createWorkspace(db, { id: "ws-a", name: "A" });
    expect(getSourceWorkspaceId(db)).toBe("ws-a");
  });
});

describe("join a workspace from Dropbox", () => {
  let root: string;
  let dropbox: MemoryStore | null;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-join-dbx-"));
    dropbox = new MemoryStore("dbid:test");
    resetStoreCaches();
    setServiceStoreProvider((service) => (service === "dropbox" ? dropbox : null));
    // Another computer publishes "Team" through Dropbox.
    const db = freshDb();
    q.createWorkspace(db, { id: "ws-team", name: "Team" });
    q.createProject(db, { id: "ws-team-p", workspaceId: "ws-team", name: "Roadmap" });
    setSyncService(db, "dropbox");
    resetDesktopEngine();
    await syncDesktop(db);
    resetDesktopEngine();
    db.close();
  });
  afterEach(() => {
    setServiceStoreProvider(null);
    resetDesktopEngine();
    resetStoreCaches();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("lists, joins and keeps syncing the workspace through Dropbox", async () => {
    const own = freshDb();
    q.createWorkspace(own, { id: "ws-mine", name: "Mine" });
    expect(await listJoinableWorkspaces({ service: "dropbox" }, own)).toEqual([
      { workspaceId: "ws-team", name: "Team", current: false },
    ]);

    const { deps, state } = makeDeps(path.join(root, "mine"), own);
    const target = path.join(root, "team-here");
    expect(await joinSyncedWorkspace(deps, { service: "dropbox", workspaceId: "ws-team", workspacePath: target })).toEqual({ name: "Team" });

    const joined = state.db;
    expect((joined.prepare("SELECT name FROM projects").all() as { name: string }[]).map((r) => r.name)).toEqual(["Roadmap"]);
    expect(getSyncService(joined)).toBe("dropbox");
    expect(getSyncFolder(joined)).toBeNull();
    expect([...dropbox!.files.keys()].filter((f) => f.endsWith("-ws-team.ndjson"))).toHaveLength(2);
  });

  it("asks for a sign-in when Dropbox is signed out, and syncing waits offline", async () => {
    dropbox = null;
    const own = freshDb();
    q.createWorkspace(own, { id: "ws-mine", name: "Mine" });
    await expect(listJoinableWorkspaces({ service: "dropbox" }, own)).rejects.toThrow(/Sign in to Dropbox/);

    setSyncService(own, "dropbox");
    const result = await syncDesktop(own);
    expect(result).toMatchObject({ connected: true, drained: 0 });
    expect(getSyncStatus()).toMatchObject({ connected: true, state: "offline" });
  });

  it("removes the oplog it published when the join is undone", async () => {
    const own = freshDb();
    q.createWorkspace(own, { id: "ws-mine", name: "Mine" });
    const { deps } = makeDeps(path.join(root, "mine"), own);
    const before = [...dropbox!.files.keys()];
    // Dropbox lists the workspace, but its oplog vanishes before the first sync reads it.
    const store = dropbox!;
    const realList = store.list.bind(store);
    let lists = 0;
    store.list = async (dir?: string) => {
      const entries = await realList(dir);
      if (++lists === 1) return entries;
      return entries.filter((e) => !e.name.startsWith("oplog-") || !before.includes(e.name));
    };
    await expect(
      joinSyncedWorkspace(deps, { service: "dropbox", workspaceId: "ws-team", workspacePath: path.join(root, "t") }),
    ).rejects.toThrow(/Nothing from that workspace/);
    expect([...store.files.keys()].sort()).toEqual([...before].sort());
  });
});
