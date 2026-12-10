/**
 * Where a new coding session works: the project's code folder, or, when the
 * project gives each session its own worktree, a new branch in a folder of its
 * own (made and recorded by the main process).
 */
import type { Project } from "@/types";
import type { SessionWorktreeInfo } from "../../shared/agent/session-wire";
import { gitClient } from "@/lib/ipc/git";

export interface SessionFolder {
  cwd: string;
  worktree: SessionWorktreeInfo | null;
}

/** What to name a session's branch after: its task, else the start of its first prompt. */
export function worktreeTitle(taskTitle: string, prompt?: string): string {
  if (taskTitle && taskTitle !== "Ad-hoc session") return taskTitle;
  const words = (prompt ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 6).join(" ");
  return words || "session";
}

/** Whether new sessions in this project get a worktree unless asked otherwise. */
export function wantsWorktree(project: Project | null | undefined): boolean {
  return !!project?.projectSettings?.sessionWorktrees;
}

/**
 * `opts.worktree` overrides the project's setting for this one session (the
 * spawn dialog's switch). Throws, with a message fit to show, when a worktree
 * is wanted and can't be made.
 */
export async function prepareSessionFolder(project: Project, sessionId: string, title: string, opts: { worktree?: boolean } = {}): Promise<SessionFolder> {
  const codeDirectory = project.codeDirectory;
  if (!codeDirectory) throw new Error("This project has no code folder.");
  if (!(opts.worktree ?? wantsWorktree(project))) return { cwd: codeDirectory, worktree: null };
  const w = await gitClient.worktreeCreate(codeDirectory, sessionId, title);
  return { cwd: w.cwd, worktree: { path: w.path, branch: w.branch, baseBranch: w.baseBranch } };
}

/** A folder the Agent view's workbench can work in. */
export interface WorkbenchFolder {
  /** The folder's root (the checkout's code folder, or the worktree's path): its file tabs live under it. */
  key: string;
  /** Where the file tree, Diff, Git and new shells start: the session's folder inside the worktree. */
  root: string;
  /** null for the main checkout. */
  branch: string | null;
  /** The sessions that work in it, newest first (worktrees only). */
  sessions: string[];
}

/**
 * The project's checkout, then one folder per live session worktree (a forked session can share
 * its parent's), newest first. `sessions` is the project's coding history, newest first.
 */
export function workbenchFolderList(
  codeDirectory: string,
  sessions: ReadonlyArray<{ cwd: string; taskTitle: string; worktree?: SessionWorktreeInfo | null }>,
): WorkbenchFolder[] {
  const folders: WorkbenchFolder[] = [{ key: codeDirectory, root: codeDirectory, branch: null, sessions: [] }];
  for (const s of sessions) {
    if (!s.worktree) continue;
    const existing = folders.find((f) => f.key === s.worktree!.path);
    if (existing) { existing.sessions.push(s.taskTitle); continue; }
    folders.push({ key: s.worktree.path, root: s.cwd || s.worktree.path, branch: s.worktree.branch, sessions: [s.taskTitle] });
  }
  return folders;
}

/**
 * The checkout's copy of a worktree file, for what only the checkout has (the codebase index).
 * Null when the file is not in a worktree folder or lies outside the folder the project maps.
 */
export function checkoutPathOf(path: string, folders: readonly WorkbenchFolder[], codeDirectory: string): string | null {
  const folder = folders.find((f) => f.branch !== null && (path === f.root || path.startsWith(f.root + "/") || path.startsWith(f.root + "\\")));
  if (!folder) return null;
  return codeDirectory + path.slice(folder.root.length);
}
