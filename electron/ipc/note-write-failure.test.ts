/**
 * The app-side note writers (editor IPC, PRD generation, "tasks from note")
 * must leave SQLite untouched when the note's .md file can't be written.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import type Database from "better-sqlite3";
import { makeDb } from "../test-support/db";
import * as q from "../db/queries";
import { registerNoteHandlers } from "./db-note-handlers";
import { generatePrd } from "../lib/prd";
import { executeTool } from "../agent/tools/cairn-executor";

const disk = vi.hoisted(() => ({ fails: (_noteId: string): boolean => false }));
const ipc = vi.hoisted(() => new Map<string, (e: unknown, args: unknown) => unknown>());

vi.mock("../host-shared/notes-io", async (importOriginal) => {
  const real = await importOriginal<typeof import("../host-shared/notes-io")>();
  return {
    ...real,
    writeNoteFile: (...[workspacePath, note]: Parameters<typeof real.writeNoteFile>) => {
      if (disk.fails(note.id)) throw new Error("ENOSPC: no space left on device");
      real.writeNoteFile(workspacePath, note);
    },
  };
});
vi.mock("electron", () => ({ shell: {} }));
vi.mock("./registry", () => ({
  registerContractHandle: (channel: string, fn: (e: unknown, args: unknown) => unknown) => ipc.set(channel, fn),
  registerIpcOn: () => {},
}));
vi.mock("../file-watcher", () => ({ suppressNextChange: () => {} }));
vi.mock("./embedding-reindex", () => ({ reindexSingleNoteEmbedding: async () => false }));
vi.mock("../agent/index", () => ({ runOneShot: async () => "# PRD" }));
vi.mock("../agent/one-shot", () => ({ runOneShot: async () => JSON.stringify([{ title: "Do it", priority: "low" }]) }));

const llmConfig = { baseUrl: "http://localhost", model: "test", apiKey: "" };
let tmpDir: string;
let db: Database.Database;

beforeEach(async () => {
  disk.fails = () => false;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-ipc-write-fail-"));
  db = makeDb();
  q.createWorkspace(db, { id: "ws1", name: "WS" });
  q.createProject(db, { id: "proj1", workspaceId: "ws1", name: "One" });
  q.createProject(db, { id: "proj2", workspaceId: "ws1", name: "Two" });
  q.createColumn(db, { id: "col1", projectId: "proj1", workspaceId: "ws1", name: "Todo", type: "todo", order: 0 });
  registerNoteHandlers({ db, workspacePath: tmpDir } as never);
  await call("db:note:create", { id: "note1", projectId: "proj1", workspaceId: "ws1", title: "Doc", content: "body" });
  await call("db:note:create", { id: "note2", projectId: "proj1", workspaceId: "ws1", title: "Linker", content: "see [[Doc]]" });
});

afterEach(() => {
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function call(channel: string, args: unknown) {
  return (await ipc.get(channel)!({}, args)) as { data?: unknown; error?: string };
}

/** Rows and files a note write touches. */
function state() {
  const all = (table: string) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();
  const files: Record<string, string> = {};
  for (const rel of fs.readdirSync(tmpDir, { recursive: true }) as string[]) {
    if (rel.endsWith(".md")) files[rel] = fs.readFileSync(path.join(tmpDir, rel), "utf-8");
  }
  return { notes: all("notes"), cards: all("task_cards"), pending: all("sync_pending"), files };
}

describe("app note writes when the file write fails", () => {
  it.each([
    ["db:note:create", { id: "note3", projectId: "proj1", workspaceId: "ws1", title: "New" }],
    ["db:note:update", { id: "note1", patch: { content: "edited" } }],
    ["db:note:update", { id: "note1", patch: { title: "Renamed" } }],
    ["db:note:update", { id: "note1", patch: { archivedAt: null, content: "restored" } }],
    ["db:note:moveToFolder", { id: "note1", folder: "Sub" }],
    ["db:note:moveToProject", { id: "note1", projectId: "proj2" }],
  ])("%s %j returns the error and changes nothing", async (channel, args) => {
    const before = state();
    disk.fails = () => true;

    expect((await call(channel, args)).error).toContain("ENOSPC");
    expect(state()).toEqual(before);
  });

  it("a rename keeps a linked note's old link when only that file fails", async () => {
    disk.fails = (id) => id === "note2";

    expect((await call("db:note:update", { id: "note1", patch: { title: "Renamed" } })).error).toBeUndefined();
    expect(q.getNoteById(db, "note1")?.title).toBe("Renamed");
    expect(q.getNoteById(db, "note2")?.content).toBe("see [[Doc]]");
  });

  it("generatePrd throws and creates no note", async () => {
    const before = state();
    disk.fails = () => true;

    await expect(generatePrd(db, tmpDir, { projectId: "proj1", title: "PRD", requirements: "x" }, llmConfig)).rejects.toThrow("ENOSPC");
    expect(state()).toEqual(before);
  });

  it("spawn_tasks_from_note throws and creates no cards", async () => {
    const before = state();
    disk.fails = () => true;
    const req = { message: "", workspaceId: "ws1", projectId: "proj1", threadId: "t1" };

    await expect(
      executeTool(db, req, tmpDir, llmConfig, "spawn_tasks_from_note", { noteId: "note1", columnId: "col1" } as never, () => {}),
    ).rejects.toThrow("ENOSPC");
    expect(state()).toEqual(before);
  });
});
