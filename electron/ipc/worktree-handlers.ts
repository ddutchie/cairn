/**
 * Session worktrees over IPC (`git:worktree*`). The renderer names a session;
 * the folder, branch and repository come from the `session_worktrees` row the
 * main process wrote when it made the worktree.
 */
import path from "node:path";
import { app } from "electron";
import { registerContractHandle } from "./registry";
import { handle, type DbContext } from "./result-helpers";
import { assertSafeId } from "./path-safety";
import { assertWithinCodeDirectory } from "../lib/pty-sessions";
import { getEngineHost } from "./engine-bridge";
import { deleteSessionWorktree, getCodingSessionById, getSessionWorktreeFor, insertSessionWorktree, sessionsInWorktree, setCodingSessionCwd } from "../db/sessions-queries";
import { createSessionWorktree, mergeSessionWorktree, removeSessionWorktree, sessionWorktreeStatus } from "../lib/session-worktree";

/** Session worktrees live under the app's data folder, outside every repository. */
function worktreesDir(): string {
  return path.join(app.getPath("userData"), "worktrees");
}

/**
 * Merging or removing a worktree under a running turn would commit half-done work, or pull the
 * folder out from under the agent. Every session in the folder (its owner and any forks) counts.
 */
function assertNoneRunning(ctx: DbContext, sessions: readonly { id: string }[], what: string): void {
  const engine = getEngineHost(ctx);
  if (sessions.some((s) => engine.isRunning(s.id))) throw new Error(`A session is still working in this worktree. Stop it, then ${what}.`);
}

/** The same place relative to `repoDir` that `cwd` has inside the worktree `wtPath` (its root when outside). */
function checkoutFolderFor(cwd: string, wtPath: string, repoDir: string): string {
  const rel = path.relative(wtPath, cwd);
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? path.join(repoDir, rel) : repoDir;
}

export function registerWorktreeHandlers(ctx: DbContext): void {
  registerContractHandle("git:worktreeCreate", (_e, { codeDirectory, sessionId, title }) =>
    handle(async () => {
      assertSafeId(sessionId, "session id");
      const dir = await assertWithinCodeDirectory(ctx.db, codeDirectory);
      const w = await createSessionWorktree({ codeDirectory: dir, sessionId, title: String(title ?? ""), baseDir: worktreesDir() });
      insertSessionWorktree(ctx.db, { sessionId, path: w.path, branch: w.branch, baseBranch: w.baseBranch, baseCommit: w.baseCommit, repoDir: w.repoDir });
      return { cwd: w.cwd, path: w.path, branch: w.branch, baseBranch: w.baseBranch };
    }),
  );

  registerContractHandle("git:worktreeStatus", (_e, { sessionId }) =>
    handle(async () => {
      assertSafeId(sessionId, "session id");
      const w = getSessionWorktreeFor(ctx.db, sessionId);
      if (!w) return null;
      return { branch: w.branch, baseBranch: w.baseBranch, ...(await sessionWorktreeStatus(w)) };
    }),
  );

  registerContractHandle("git:worktreeMerge", (_e, { sessionId, title }) =>
    handle(async () => {
      assertSafeId(sessionId, "session id");
      const w = getSessionWorktreeFor(ctx.db, sessionId);
      if (!w) throw new Error("This session has no worktree.");
      assertNoneRunning(ctx, sessionsInWorktree(ctx.db, w.path), "merge");
      return mergeSessionWorktree(w, String(title ?? ""));
    }),
  );

  registerContractHandle("git:worktreeRemove", (_e, { sessionId, title, discard }) =>
    handle(async () => {
      assertSafeId(sessionId, "session id");
      const w = getSessionWorktreeFor(ctx.db, sessionId);
      if (!w) return { ok: true, cwd: null, moved: [] };
      const sharing = sessionsInWorktree(ctx.db, w.path);
      assertNoneRunning(ctx, sharing, discard === true ? "discard it" : "remove it");
      await removeSessionWorktree(w, { discard: discard === true, title: String(title ?? "") });
      deleteSessionWorktree(ctx.db, w.sessionId);
      // Every session in the folder (forks share their parent's) goes on in the main
      // checkout, in the same subfolder it had in the worktree.
      const moved = sharing.map((s) => ({ sessionId: s.id, cwd: checkoutFolderFor(s.cwd, w.path, w.repoDir) }));
      for (const m of moved) setCodingSessionCwd(ctx.db, m.sessionId, m.cwd);
      const row = getCodingSessionById(ctx.db, sessionId);
      const cwd = moved.find((m) => m.sessionId === sessionId)?.cwd ?? (row ? checkoutFolderFor(row.cwd, w.path, w.repoDir) : w.repoDir);
      return { ok: true, cwd, moved };
    }),
  );
}
