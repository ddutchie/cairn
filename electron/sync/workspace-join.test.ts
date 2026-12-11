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
import { getSourceWorkspaceId, getSyncFolder, resetDesktopEngine, setSourceWorkspaceId, setSyncFolder, syncDesktop } from "./desktop-sync";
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
    const listed = await listJoinableWorkspaces(syncFolder, own);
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
