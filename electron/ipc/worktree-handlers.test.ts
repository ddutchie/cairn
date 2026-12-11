/**
 * Session worktrees over IPC, against a real repository: a fork shares its parent's worktree,
 * so status, merge and remove act on that one whichever session asks, refuse while any session
 * in it is running, and move every session in it back to the checkout.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ userData: "", running: new Set<string>() }));
vi.mock("electron", () => ({
  app: { getPath: () => env.userData },
  ipcMain: { handle: vi.fn(), on: vi.fn(), removeHandler: vi.fn(), removeAllListeners: vi.fn(), removeListener: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
}));
vi.mock("./engine-bridge", () => ({ getEngineHost: () => ({ isRunning: (id: string) => env.running.has(id) }) }));

import type Database from "better-sqlite3";
import { makeDb, seedProject, seedWorkspace } from "../test-support/db";
import { createCodingSession, getCodingSessionById, getSessionWorktree } from "../db/sessions-queries";
import { getIpcHandler } from "./registry";
import { registerWorktreeHandlers } from "./worktree-handlers";

let tmp: string;
let repo: string;
let db: Database.Database;

const run = (args: string[], cwd: string) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
async function call(channel: string, req: unknown): Promise<{ data?: any; error?: string }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  return (await getIpcHandler(channel)!({}, req)) as { data?: unknown; error?: string };
}

beforeEach(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cairn-wth-")));
  env.userData = path.join(tmp, "userData");
  env.running.clear();
  repo = path.join(tmp, "repo");
  fs.mkdirSync(repo);
  run(["init", "-q", "-b", "main"], repo);
  run(["config", "user.name", "Test"], repo);
  run(["config", "user.email", "test@example.com"], repo);
  fs.writeFileSync(path.join(repo, "a.txt"), "one\n");
  run(["add", "-A"], repo);
  run(["commit", "-q", "-m", "init"], repo);
  db = makeDb();
  seedWorkspace(db);
  seedProject(db);
  db.prepare("UPDATE projects SET code_directory = ? WHERE id = 'proj1'").run(repo);
  registerWorktreeHandlers({ db } as never);
});

afterEach(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

async function parentAndFork() {
  const made = await call("git:worktreeCreate", { codeDirectory: repo, sessionId: "parent1", title: "Add login" });
  expect(made.error).toBeUndefined();
  const { cwd, path: wtPath } = made.data as { cwd: string; path: string };
  createCodingSession(db, { id: "parent1", projectId: "proj1", taskTitle: "Add login", cwd, mode: "execute", spawnedAt: "2026-12-01T00:00:00Z" });
  createCodingSession(db, { id: "fork1", projectId: "proj1", taskTitle: "Add login (fork)", cwd, mode: "execute", spawnedAt: "2026-12-01T00:01:00Z", forkedFrom: "parent1" });
  return { cwd, wtPath };
}

describe("worktree handlers", () => {
  it("reads the parent's worktree for a fork", async () => {
    const { wtPath } = await parentAndFork();
    fs.writeFileSync(path.join(wtPath, "a.txt"), "two\n");
    const status = await call("git:worktreeStatus", { sessionId: "fork1" });
    expect(status.data).toMatchObject({ exists: true, changedFiles: 1 });
    expect(getCodingSessionById(db, "fork1")!.worktree?.path).toBe(wtPath);
  });

  it("won't merge or remove while a session in the worktree is running", async () => {
    const { wtPath } = await parentAndFork();
    env.running.add("fork1");
    expect((await call("git:worktreeMerge", { sessionId: "parent1", title: "Add login" })).error).toMatch(/still working/);
    expect((await call("git:worktreeRemove", { sessionId: "parent1", title: "Add login", discard: true })).error).toMatch(/still working/);
    expect(fs.existsSync(wtPath)).toBe(true);
  });

  it("moves every session in the worktree back to the checkout when it is removed", async () => {
    const { wtPath } = await parentAndFork();
    const removed = await call("git:worktreeRemove", { sessionId: "fork1", title: "Add login (fork)", discard: false });
    expect(removed.error).toBeUndefined();
    expect(removed.data.cwd).toBe(repo);
    expect(removed.data.moved).toEqual(expect.arrayContaining([{ sessionId: "parent1", cwd: repo }, { sessionId: "fork1", cwd: repo }]));
    expect(fs.existsSync(wtPath)).toBe(false);
    expect(getSessionWorktree(db, "parent1")).toBeNull();
    expect(getCodingSessionById(db, "parent1")!.cwd).toBe(repo);
    expect(getCodingSessionById(db, "fork1")!.cwd).toBe(repo);
  });
});
