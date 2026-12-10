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
import { deleteSessionWorktree, getCodingSessionById, getSessionWorktree, insertSessionWorktree, setCodingSessionCwd } from "../db/sessions-queries";
import { createSessionWorktree, mergeSessionWorktree, removeSessionWorktree, sessionWorktreeStatus } from "../lib/session-worktree";

/** Session worktrees live under the app's data folder, outside every repository. */
function worktreesDir(): string {
  return path.join(app.getPath("userData"), "worktrees");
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
      const w = getSessionWorktree(ctx.db, sessionId);
      if (!w) return null;
      return { branch: w.branch, baseBranch: w.baseBranch, ...(await sessionWorktreeStatus(w)) };
    }),
  );

  registerContractHandle("git:worktreeMerge", (_e, { sessionId, title }) =>
    handle(async () => {
      assertSafeId(sessionId, "session id");
      const w = getSessionWorktree(ctx.db, sessionId);
      if (!w) throw new Error("This session has no worktree.");
      return mergeSessionWorktree(w, String(title ?? ""));
    }),
  );

  registerContractHandle("git:worktreeRemove", (_e, { sessionId, title, discard }) =>
    handle(async () => {
      assertSafeId(sessionId, "session id");
      const w = getSessionWorktree(ctx.db, sessionId);
      if (!w) return { ok: true, cwd: null };
      await removeSessionWorktree(w, { discard: discard === true, title: String(title ?? "") });
      deleteSessionWorktree(ctx.db, sessionId);
      // The session goes on in the main checkout, in the same subfolder it had in the worktree.
      const row = getCodingSessionById(ctx.db, sessionId);
      const rel = row ? path.relative(w.path, row.cwd) : "";
      const cwd = rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? path.join(w.repoDir, rel) : w.repoDir;
      if (row) setCodingSessionCwd(ctx.db, sessionId, cwd);
      return { ok: true, cwd };
    }),
  );
}
