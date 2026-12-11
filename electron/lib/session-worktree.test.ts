/**
 * Session worktrees against a real repository in a temp folder: create one per
 * session, read what it holds, merge it back, keep or discard it.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  branchSlug, createSessionWorktree, mergeSessionWorktree, removeSessionWorktree, sessionWorktreeStatus, shortSessionId,
} from "./session-worktree";

let tmp: string;
let repo: string;
let base: string;

const run = (args: string[], cwd: string) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

beforeEach(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cairn-wt-")));
  repo = path.join(tmp, "repo");
  base = path.join(tmp, "worktrees");
  fs.mkdirSync(path.join(repo, "app"), { recursive: true });
  run(["init", "-q", "-b", "main"], repo);
  run(["config", "user.name", "Test"], repo);
  run(["config", "user.email", "test@example.com"], repo);
  fs.writeFileSync(path.join(repo, "app", "a.txt"), "one\n");
  run(["add", "-A"], repo);
  run(["commit", "-q", "-m", "init"], repo);
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("names", () => {
  it("slugs titles and shortens ids", () => {
    expect(branchSlug("Fix the Login bug!")).toBe("fix-the-login-bug");
    expect(branchSlug("   ")).toBe("");
    expect(shortSessionId("pi-AbC123xyz789")).toBe("23xyz789");
  });
});

describe("createSessionWorktree", () => {
  it("checks out a new branch in its own folder, in the project's subfolder", async () => {
    const w = await createSessionWorktree({ codeDirectory: path.join(repo, "app"), sessionId: "pi-session0001", title: "Add login", baseDir: base });
    expect(w.branch).toBe("cairn/add-login-sion0001");
    expect(w.baseBranch).toBe("main");
    expect(w.repoDir).toBe(repo);
    expect(w.path.startsWith(base)).toBe(true);
    expect(w.cwd).toBe(path.join(w.path, "app"));
    expect(fs.readFileSync(path.join(w.cwd, "a.txt"), "utf8")).toBe("one\n");
    expect(run(["rev-parse", "--abbrev-ref", "HEAD"], w.path)).toBe(w.branch);
  });

  it("picks a free branch name", async () => {
    run(["branch", "cairn/add-login-sion0001"], repo);
    const w = await createSessionWorktree({ codeDirectory: repo, sessionId: "pi-session0001", title: "Add login", baseDir: base });
    expect(w.branch).toBe("cairn/add-login-sion0001-2");
  });

  it("starts at the worktree's root when the project's subfolder isn't committed", async () => {
    fs.mkdirSync(path.join(repo, "fresh"));
    const w = await createSessionWorktree({ codeDirectory: path.join(repo, "fresh"), sessionId: "pi-fresh0001", title: "New", baseDir: base });
    expect(w.cwd).toBe(w.path);
  });

  it("says why a folder without git can't have one", async () => {
    const plain = path.join(tmp, "plain");
    fs.mkdirSync(plain);
    await expect(createSessionWorktree({ codeDirectory: plain, sessionId: "s1", title: "x", baseDir: base })).rejects.toThrow(/isn't a git repository/);
  });
});

describe("status, merge and remove", () => {
  it("counts changes, then merges them into the base branch", async () => {
    const w = await createSessionWorktree({ codeDirectory: repo, sessionId: "pi-merge0001", title: "Edit", baseDir: base });
    fs.writeFileSync(path.join(w.path, "app", "a.txt"), "two\n");
    expect(await sessionWorktreeStatus(w)).toEqual({ exists: true, changedFiles: 1, commitsAhead: 0 });

    const merged = await mergeSessionWorktree(w, "Edit");
    expect(merged.commits).toBe(1);
    expect(fs.readFileSync(path.join(repo, "app", "a.txt"), "utf8")).toBe("two\n");
  });

  it("won't merge into a checkout with uncommitted changes", async () => {
    const w = await createSessionWorktree({ codeDirectory: repo, sessionId: "pi-dirty0001", title: "Edit", baseDir: base });
    fs.writeFileSync(path.join(w.path, "app", "a.txt"), "two\n");
    fs.writeFileSync(path.join(repo, "app", "a.txt"), "local\n");
    await expect(mergeSessionWorktree(w, "Edit")).rejects.toThrow(/uncommitted changes/);
  });

  it("leaves the session's work uncommitted when the checkout is on another branch", async () => {
    const w = await createSessionWorktree({ codeDirectory: repo, sessionId: "pi-other001", title: "Edit", baseDir: base });
    fs.writeFileSync(path.join(w.path, "app", "a.txt"), "two\n");
    run(["checkout", "-q", "-b", "elsewhere"], repo);
    await expect(mergeSessionWorktree(w, "Edit")).rejects.toThrow(/Switch it to main/);
    expect(await sessionWorktreeStatus(w)).toEqual({ exists: true, changedFiles: 1, commitsAhead: 0 });
  });

  it("gives git's reason when the merge is refused before it starts", async () => {
    const w = await createSessionWorktree({ codeDirectory: repo, sessionId: "pi-untrk001", title: "Edit", baseDir: base });
    fs.writeFileSync(path.join(w.path, "app", "b.txt"), "theirs\n");
    fs.writeFileSync(path.join(repo, "app", "b.txt"), "untracked here\n");
    await expect(mergeSessionWorktree(w, "Edit")).rejects.toThrow(/untracked working tree files would be overwritten/);
    expect(fs.readFileSync(path.join(repo, "app", "b.txt"), "utf8")).toBe("untracked here\n");
  });

  it("undoes a merge with conflicts", async () => {
    const w = await createSessionWorktree({ codeDirectory: repo, sessionId: "pi-confl001", title: "Edit", baseDir: base });
    fs.writeFileSync(path.join(w.path, "app", "a.txt"), "theirs\n");
    fs.writeFileSync(path.join(repo, "app", "a.txt"), "ours\n");
    run(["commit", "-qam", "ours"], repo);
    await expect(mergeSessionWorktree(w, "Edit")).rejects.toThrow(/conflicts/);
    expect(run(["status", "--porcelain"], repo)).toBe("");
  });

  it("keeps the branch, with unfinished work committed, when the folder is removed", async () => {
    const w = await createSessionWorktree({ codeDirectory: repo, sessionId: "pi-keep0001", title: "Half done", baseDir: base });
    fs.writeFileSync(path.join(w.path, "new.txt"), "wip\n");
    await removeSessionWorktree(w, { discard: false, title: "Half done" });
    expect(fs.existsSync(w.path)).toBe(false);
    expect(run(["show", `${w.branch}:new.txt`], repo)).toBe("wip");
  });

  it("deletes the branch when discarded", async () => {
    const w = await createSessionWorktree({ codeDirectory: repo, sessionId: "pi-drop0001", title: "Nope", baseDir: base });
    await removeSessionWorktree(w, { discard: true, title: "Nope" });
    expect(fs.existsSync(w.path)).toBe(false);
    expect(run(["branch", "--list", w.branch], repo)).toBe("");
  });
});
