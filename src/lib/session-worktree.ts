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
