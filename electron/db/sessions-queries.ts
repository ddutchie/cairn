/**
 * Cairn — coding-agent session / message / todo queries.
 *
 * Part of the `electron/db/queries.ts` per-domain split (cleanup Phase 4).
 * Re-exported from `./queries` so existing importers keep working unchanged.
 *
 * Governance: NEVER construct a Database here — these run on the
 * already-constructed handle passed in by the caller. See `./queries.ts`
 * header for the three ABI bootstrap sites.
 */

import type Database from "better-sqlite3";
import { ts } from "./utils";
import type { CodingSessionRow, SessionTodo } from "../../shared/agent/session-wire";

export type { CodingSessionRow, SessionTodo };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toCodingSession(row: any): CodingSessionRow {
  return {
    id:          row.id as string,
    projectId:   row.project_id as string,
    taskTitle:   row.task_title as string,
    taskId:      row.task_id as string | null,
    cwd:         row.cwd as string,
    mode:        (row.mode ?? "execute") as "plan" | "execute",
    planNoteId:  row.plan_note_id as string | null,
    planContent: (row.plan_content ?? null) as string | null,
    status:      (row.status ?? "running") as "running" | "exited",
    spawnedAt:   row.spawned_at as string,
    updatedAt:   row.updated_at as string,
    role:        normalizeSessionRole(row.role),
    forkedFrom:  (row.forked_from ?? null) as string | null,
    worktree:    row.wt_path ? { path: row.wt_path as string, branch: row.wt_branch as string, baseBranch: (row.wt_base_branch ?? null) as string | null } : null,
  };
}

/**
 * SQL: whether a session's folder `cwd` is the worktree folder `path` or inside it (either
 * separator). A fork of a worktree session keeps working in its parent's folder without a row of
 * its own, so "the session's worktree" is the one its folder lies in.
 */
const CWD_IN_WORKTREE = (cwd: string, path: string) =>
  `(${cwd} = ${path} OR substr(${cwd}, 1, length(${path}) + 1) IN (${path} || '/', ${path} || '\\'))`;

/** Session rows with their worktree (their own row, else the one their folder lies in). */
const SESSION_SELECT = `
  SELECT m.*, w.path AS wt_path, w.branch AS wt_branch, w.base_branch AS wt_base_branch
  FROM agent_session_metadata m LEFT JOIN session_worktrees w ON w.session_id = (
    SELECT x.session_id FROM session_worktrees x
    WHERE x.session_id = m.id OR ${CWD_IN_WORKTREE("m.cwd", "x.path")}
    ORDER BY (x.session_id = m.id) DESC LIMIT 1
  )`;

/**
 * Validate a persisted session persona. Absent → "default" (existing behavior);
 * a known value → itself; an unknown/corrupt value FAILS CLOSED to the
 * restricted "automation-dev" persona so an unvalidated session can never
 * default to the unrestricted toolset.
 */
export function normalizeSessionRole(raw: unknown): "default" | "automation-dev" {
  if (raw === "default") return "default";
  if (raw === "automation-dev") return "automation-dev";
  return raw === undefined || raw === null ? "default" : "automation-dev";
}

export function createCodingSession(
  db: Database.Database,
  session: { id: string; projectId: string; taskTitle: string; taskId?: string | null; cwd: string; mode: "plan" | "execute"; spawnedAt: string; role?: "default" | "automation-dev"; forkedFrom?: string | null },
): CodingSessionRow {
  const now = ts();
  const role = normalizeSessionRole(session.role);
  db.prepare(`
    INSERT INTO agent_session_metadata (id, project_id, task_title, task_id, cwd, mode, role, status, spawned_at, updated_at, forked_from)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?)
  `).run(session.id, session.projectId, session.taskTitle, session.taskId ?? null, session.cwd, session.mode, role, session.spawnedAt, now, session.forkedFrom ?? null);
  return getCodingSessionById(db, session.id)!;
}

export function getCodingSessionById(db: Database.Database, id: string): CodingSessionRow | null {
  const row = db.prepare(`${SESSION_SELECT} WHERE m.id = ?`).get(id);
  return row ? toCodingSession(row) : null;
}

/**
 * The project's 50 most recently updated sessions, plus any older one that works in a worktree:
 * the Agent view lists worktree folders from these, and one that dropped off would be unreachable.
 */
export function getCodingSessions(db: Database.Database, projectId: string): CodingSessionRow[] {
  return (db.prepare(`${SESSION_SELECT}
    WHERE m.project_id = @projectId AND (w.session_id IS NOT NULL OR m.id IN (
      SELECT id FROM agent_session_metadata WHERE project_id = @projectId ORDER BY updated_at DESC LIMIT 50
    ))
    ORDER BY m.updated_at DESC`).all({ projectId }) as unknown[])
    .map(toCodingSession);
}

export function updateCodingSession(
  db: Database.Database,
  sessionId: string,
  patch: { mode?: "plan" | "execute"; planNoteId?: string | null; planContent?: string | null; status?: "running" | "exited"; updatedAt?: string },
) {
  const now = patch.updatedAt ?? ts();
  if (patch.mode !== undefined) {
    db.prepare("UPDATE agent_session_metadata SET mode = ?, updated_at = ? WHERE id = ?").run(patch.mode, now, sessionId);
  }
  if (patch.planNoteId !== undefined) {
    db.prepare("UPDATE agent_session_metadata SET plan_note_id = ?, updated_at = ? WHERE id = ?").run(patch.planNoteId, now, sessionId);
  }
  if (patch.planContent !== undefined) {
    db.prepare("UPDATE agent_session_metadata SET plan_content = ?, updated_at = ? WHERE id = ?").run(patch.planContent, now, sessionId);
  }
  if (patch.status !== undefined) {
    db.prepare("UPDATE agent_session_metadata SET status = ?, updated_at = ? WHERE id = ?").run(patch.status, now, sessionId);
  }
  if (patch.mode === undefined && patch.planNoteId === undefined && patch.planContent === undefined && patch.status === undefined) {
    db.prepare("UPDATE agent_session_metadata SET updated_at = ? WHERE id = ?").run(now, sessionId);
  }
}

export function deleteCodingSession(db: Database.Database, sessionId: string) {
  db.prepare("DELETE FROM agent_session_metadata WHERE id = ?").run(sessionId);
}

/**
 * Mark every coding session still stuck in 'running' as 'exited'. A session's
 * status is set to 'running' on creation and only flipped to 'exited' on a
 * clean close, so a crash / quit / dev reload mid-session leaves the row
 * 'running' forever — which the session browser would otherwise paint as a
 * live "active" session indefinitely. Called once on startup, mirroring the
 * automation runs' recoverInterruptedRuns. Returns the number reconciled.
 */
export function reconcileInterruptedCodingSessions(db: Database.Database): number {
  const info = db.prepare("UPDATE agent_session_metadata SET status = 'exited', updated_at = ? WHERE status = 'running'").run(ts());
  return info.changes;
}

// ── Coding Agent Messages ───────────────────────────────────────────────────────────────



interface SessionTodoRow {
  content: string;
  status: string;
  priority: string;
}

function toSessionTodo(row: SessionTodoRow): SessionTodo {
  return {
    content: row.content,
    status: row.status as SessionTodo["status"],
    priority: row.priority as SessionTodo["priority"],
  };
}

/**
 * Replace-wholesale save for a session's todo list (the model sends the entire
 * list each `todowrite` call). Delete + insert by position in one transaction.
 */
export function saveSessionTodos(db: Database.Database, sessionId: string, todos: SessionTodo[]) {
  const save = db.transaction(() => {
    db.prepare("DELETE FROM session_todos WHERE session_id = ?").run(sessionId);
    todos.forEach((todo, position) => {
      db.prepare("INSERT INTO session_todos (session_id, content, status, priority, position) VALUES (?, ?, ?, ?, ?)")
        .run(sessionId, todo.content, todo.status, todo.priority, position);
    });
  });
  save();
}

export function getSessionTodos(db: Database.Database, sessionId: string): SessionTodo[] {
  return (db.prepare("SELECT content, status, priority FROM session_todos WHERE session_id = ? ORDER BY position ASC").all(sessionId) as SessionTodoRow[])
    .map(toSessionTodo);
}

// ── Session worktrees ─────────────────────────────────────────────────────────

export interface SessionWorktreeRow {
  sessionId: string;
  path: string;
  branch: string;
  baseBranch: string | null;
  baseCommit: string;
  repoDir: string;
  createdAt: string;
}

export function insertSessionWorktree(db: Database.Database, w: Omit<SessionWorktreeRow, "createdAt">): void {
  db.prepare(`INSERT OR REPLACE INTO session_worktrees (session_id, path, branch, base_branch, base_commit, repo_dir, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(w.sessionId, w.path, w.branch, w.baseBranch, w.baseCommit, w.repoDir, ts());
}

export function getSessionWorktree(db: Database.Database, sessionId: string): SessionWorktreeRow | null {
  const row = db.prepare("SELECT * FROM session_worktrees WHERE session_id = ?").get(sessionId) as
    { session_id: string; path: string; branch: string; base_branch: string | null; base_commit: string; repo_dir: string; created_at: string } | undefined;
  return row ? { sessionId: row.session_id, path: row.path, branch: row.branch, baseBranch: row.base_branch, baseCommit: row.base_commit, repoDir: row.repo_dir, createdAt: row.created_at } : null;
}

/**
 * The worktree a session works in: its own, or (for a fork) the one its folder lies in.
 * Merge, remove and status act on this row whichever of the sessions sharing it asks.
 */
export function getSessionWorktreeFor(db: Database.Database, sessionId: string): SessionWorktreeRow | null {
  const own = getSessionWorktree(db, sessionId);
  if (own) return own;
  const row = db.prepare(`
    SELECT x.session_id FROM agent_session_metadata m JOIN session_worktrees x ON ${CWD_IN_WORKTREE("m.cwd", "x.path")}
    WHERE m.id = ? LIMIT 1`).get(sessionId) as { session_id: string } | undefined;
  return row ? getSessionWorktree(db, row.session_id) : null;
}

/** The sessions working in a worktree folder (its owner and any forks), newest first. */
export function sessionsInWorktree(db: Database.Database, worktreePath: string): { id: string; cwd: string }[] {
  return db.prepare(`
    SELECT m.id, m.cwd FROM agent_session_metadata m
    WHERE ${CWD_IN_WORKTREE("m.cwd", "@path")} ORDER BY m.updated_at DESC`)
    .all({ path: worktreePath }) as { id: string; cwd: string }[];
}

/** Hand a worktree's row to another session that works in it (its owner went). */
export function reassignSessionWorktree(db: Database.Database, fromSessionId: string, toSessionId: string): void {
  db.prepare("UPDATE session_worktrees SET session_id = ? WHERE session_id = ?").run(toSessionId, fromSessionId);
}

/** Point a session at another folder (its worktree went, so back to the main checkout). */
export function setCodingSessionCwd(db: Database.Database, sessionId: string, cwd: string): void {
  db.prepare("UPDATE agent_session_metadata SET cwd = ?, updated_at = ? WHERE id = ?").run(cwd, ts(), sessionId);
}

export function deleteSessionWorktree(db: Database.Database, sessionId: string): void {
  db.prepare("DELETE FROM session_worktrees WHERE session_id = ?").run(sessionId);
}

/**
 * Folders file and git access may reach: every project's code directory plus
 * every live session worktree (main-process rows only; the renderer cannot add one).
 */
export function allowedCodeRoots(db: Database.Database): string[] {
  const dirs = (db.prepare("SELECT code_directory FROM projects WHERE code_directory IS NOT NULL").all() as { code_directory: string }[])
    .map((r) => r.code_directory);
  let worktrees: string[] = [];
  try {
    worktrees = (db.prepare("SELECT path FROM session_worktrees").all() as { path: string }[]).map((r) => r.path);
  } catch { /* table not created yet */ }
  return [...dirs, ...worktrees];
}
