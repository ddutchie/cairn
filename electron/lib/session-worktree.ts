/**
 * One git worktree per agent session: the session works on a branch of its own,
 * checked out in a folder of its own, so parallel sessions (Cairn's and CLI
 * agents') never edit the same files. When the work is done its branch is
 * merged back, kept for later, or thrown away.
 *
 * Worktrees live outside the repository (under the app's data folder), so the
 * repository's own tools (tsc, eslint, test runners, file watchers) never see
 * them. Only the main process creates them and records them in
 * `session_worktrees`; those rows are what make a worktree folder count as a
 * code directory (`allowedCodeRoots`).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { git, gitSafe } from "./git-exec";

export interface CreatedWorktree {
  /** The session's working folder: the worktree, or the same subfolder of it the project points at. */
  cwd: string;
  /** The worktree's root folder. */
  path: string;
  branch: string;
  baseBranch: string | null;
  baseCommit: string;
  /** The repository's main checkout (its top-level folder). */
  repoDir: string;
}

export interface WorktreeStatus {
  exists: boolean;
  /** Files changed and not yet committed in the worktree. */
  changedFiles: number;
  /** Commits on the session's branch that its base doesn't have. */
  commitsAhead: number;
}

/** A branch-name-safe slug of a session title: lower case, dashes, at most 32 characters. */
export function branchSlug(title: string): string {
  return title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/g, "");
}

/** The short id used in branch and folder names: the session id's last 8 safe characters. */
export function shortSessionId(sessionId: string): string {
  const safe = sessionId.replace(/[^A-Za-z0-9]/g, "");
  return (safe.slice(-8) || "session").toLowerCase();
}

/** Where a repository's session worktrees go: one folder per repository under `baseDir`. */
export function worktreeParent(baseDir: string, repoDir: string): string {
  const hash = crypto.createHash("sha1").update(repoDir).digest("hex").slice(0, 8);
  const name = path.basename(repoDir).replace(/[^A-Za-z0-9._-]/g, "-") || "repo";
  return path.join(baseDir, `${name}-${hash}`);
}

async function branchExists(repoDir: string, branch: string): Promise<boolean> {
  const r = await gitSafe(["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], repoDir);
  return r.status === 0;
}

/**
 * Make a worktree for a new session from the project's code folder: a new
 * branch `cairn/<title>-<id>` at the checkout's current commit. Throws with a
 * message fit to show when the folder isn't a git repository or has no commits.
 */
export async function createSessionWorktree(opts: { codeDirectory: string; sessionId: string; title: string; baseDir: string }): Promise<CreatedWorktree> {
  const top = await gitSafe(["rev-parse", "--show-toplevel"], opts.codeDirectory);
  if (top.status !== 0 || !top.stdout) throw new Error("This project's code folder isn't a git repository, so sessions can't have worktrees.");
  const repoDir = fs.realpathSync(top.stdout.trim());
  const head = await gitSafe(["rev-parse", "--verify", "HEAD"], repoDir);
  if (head.status !== 0 || !head.stdout) throw new Error("The repository has no commits yet. Make a first commit, then start the session.");
  const baseCommit = head.stdout.trim();
  const abbrev = await gitSafe(["rev-parse", "--abbrev-ref", "HEAD"], repoDir);
  const baseBranch = abbrev.status === 0 && abbrev.stdout && abbrev.stdout !== "HEAD" ? abbrev.stdout.trim() : null;

  const short = shortSessionId(opts.sessionId);
  const stem = `cairn/${branchSlug(opts.title) || "session"}-${short}`;
  let branch = stem;
  for (let n = 2; await branchExists(repoDir, branch); n++) branch = `${stem}-${n}`;

  const parent = worktreeParent(opts.baseDir, repoDir);
  fs.mkdirSync(parent, { recursive: true });
  let dir = path.join(parent, short);
  for (let n = 2; fs.existsSync(dir); n++) dir = path.join(parent, `${short}-${n}`);

  await git(["worktree", "add", "-b", branch, dir, baseCommit], repoDir, 120_000);
  const realDir = fs.realpathSync(dir);
  // The project may point at a subfolder of the repository: keep the session in the same one.
  // A subfolder that isn't committed (new, or ignored) isn't in the worktree: start at its root then.
  const sub = path.relative(repoDir, fs.realpathSync(opts.codeDirectory));
  const subDir = sub && !sub.startsWith("..") && !path.isAbsolute(sub) ? path.join(realDir, sub) : realDir;
  const cwd = fs.existsSync(subDir) ? subDir : realDir;
  return { cwd, path: realDir, branch, baseBranch, baseCommit, repoDir };
}

/** What a session's worktree holds that its base doesn't: uncommitted files and commits. */
export async function sessionWorktreeStatus(w: { path: string; baseBranch: string | null; baseCommit: string }): Promise<WorktreeStatus> {
  if (!fs.existsSync(w.path)) return { exists: false, changedFiles: 0, commitsAhead: 0 };
  const status = await gitSafe(["status", "--porcelain"], w.path);
  const changedFiles = status.status === 0 && status.stdout ? status.stdout.split("\n").filter(Boolean).length : 0;
  const base = w.baseBranch ?? w.baseCommit;
  const ahead = await gitSafe(["rev-list", "--count", `${base}..HEAD`], w.path);
  const commitsAhead = ahead.status === 0 ? Number.parseInt(ahead.stdout, 10) || 0 : 0;
  return { exists: true, changedFiles, commitsAhead };
}

/** Commit whatever the session left uncommitted, so nothing is lost when the folder goes. */
async function commitPending(worktreePath: string, message: string): Promise<boolean> {
  const status = await gitSafe(["status", "--porcelain"], worktreePath);
  if (status.status !== 0 || !status.stdout) return false;
  await git(["add", "-A"], worktreePath, 60_000);
  const first = await gitSafe(["commit", "--no-verify", "-m", message], worktreePath, 60_000);
  if (first.status === 0) return true;
  // No git identity configured: commit as Cairn rather than lose the work.
  if (/tell me who you are|user\.(name|email)/i.test(first.stderr)) {
    await git(["-c", "user.name=Cairn", "-c", "user.email=cairn@localhost", "commit", "--no-verify", "-m", message], worktreePath, 60_000);
    return true;
  }
  throw new Error(first.stderr || "Couldn't commit the session's changes.");
}

/**
 * Merge a session's branch into its base branch in the main checkout. Any
 * uncommitted work in the worktree is committed first. The main checkout must
 * be on the base branch with no uncommitted changes to tracked files; a merge
 * with conflicts is undone and reported.
 */
export async function mergeSessionWorktree(w: { path: string; branch: string; baseBranch: string | null; repoDir: string }, title: string): Promise<{ commits: number }> {
  if (!w.baseBranch) throw new Error("This session's worktree was made from a detached checkout, so there's no branch to merge into. Merge its branch yourself.");
  // Check the checkout first: a merge that can't happen must not commit the session's work.
  const current = await gitSafe(["rev-parse", "--abbrev-ref", "HEAD"], w.repoDir);
  if (current.stdout.trim() !== w.baseBranch) {
    throw new Error(`Your checkout is on ${current.stdout.trim() || "a detached commit"}. Switch it to ${w.baseBranch} to merge this session.`);
  }
  const dirty = await gitSafe(["status", "--porcelain", "--untracked-files=no"], w.repoDir);
  if (dirty.stdout) throw new Error(`Your checkout of ${w.baseBranch} has uncommitted changes. Commit or stash them, then merge.`);
  if (fs.existsSync(w.path)) await commitPending(w.path, `Cairn session: ${title}`);
  const count = await gitSafe(["rev-list", "--count", `${w.baseBranch}..${w.branch}`], w.repoDir);
  const commits = Number.parseInt(count.stdout, 10) || 0;
  if (commits === 0) return { commits: 0 };
  const merge = await gitSafe(["merge", "--no-ff", "--no-edit", w.branch], w.repoDir, 120_000);
  if (merge.status !== 0) {
    // Only a merge that started (and stopped on conflicts) leaves MERGE_HEAD to undo.
    const started = (await gitSafe(["rev-parse", "-q", "--verify", "MERGE_HEAD"], w.repoDir)).status === 0;
    if (started) {
      await gitSafe(["merge", "--abort"], w.repoDir);
      throw new Error(`Merging ${w.branch} into ${w.baseBranch} hit conflicts, so it was undone. Ask the agent to rebase onto ${w.baseBranch}, or merge it yourself.`);
    }
    if (/tell me who you are/i.test(merge.stderr)) throw new Error("Git has no name and email set for this repository, so it can't make the merge commit. Set user.name and user.email, then merge.");
    // Refused before it began (e.g. untracked files in the checkout it would overwrite): say why.
    throw new Error(`Git couldn't merge ${w.branch} into ${w.baseBranch}: ${merge.stderr.trim() || "no reason given"}`);
  }
  return { commits };
}

/**
 * Remove a session's worktree folder. `discard` also deletes its branch and
 * anything uncommitted; otherwise uncommitted work is committed to the branch
 * first and the branch stays.
 */
export async function removeSessionWorktree(w: { path: string; branch: string; repoDir: string }, opts: { discard: boolean; title: string }): Promise<void> {
  if (fs.existsSync(w.path)) {
    if (!opts.discard) await commitPending(w.path, `Cairn session (unfinished): ${opts.title}`);
    const r = await gitSafe(["worktree", "remove", "--force", w.path], w.repoDir, 60_000);
    if (r.status !== 0 && fs.existsSync(w.path)) throw new Error(r.stderr || "Couldn't remove the worktree folder.");
  }
  await gitSafe(["worktree", "prune"], w.repoDir);
  if (opts.discard) await gitSafe(["branch", "-D", w.branch], w.repoDir);
}
