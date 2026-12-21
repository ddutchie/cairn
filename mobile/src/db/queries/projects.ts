/**
 * Mobile DB queries: projects.
 *
 * Split out of `mobile/src/db/queries.ts`, which re-exports every domain so
 * existing `@/db/queries` imports keep working.
 */
import { getActiveSource, getDb } from "../index";
import { LIVE, NOT_CONFLICT } from "../sql";
import type { ProjectRow } from "../types";
import { notifyLocalWrite } from "@/sync/write-signal";
import { dedupeFoldersCaseInsensitive } from "@cairn/shared/notes/folder-tree";
import { DEFAULT_COLUMNS } from "@cairn/shared/projects/defaults";
import { SQL_BOARD_COLUMN_INSERT, SQL_PROJECT_INSERT } from "@cairn/shared/sql/statements";
import { genId } from "./common";

export function dataCounts(): { projects: number; notes: number; tasks: number; tags: number; people: number } {
  const n = (table: string) =>
    getDb().getFirstSync<{ c: number }>(`SELECT COUNT(*) AS c FROM ${table} WHERE deleted_at IS NULL`)?.c ?? 0;
  return { projects: n("projects"), notes: n("notes"), tasks: n("task_cards"), tags: n("tags"), people: n("people") };
}

/**
 * Write a note's tag set. Stored as a JSON id array (matching desktop's
 * tag_ids). Plain UPDATE so the capture triggers stage it for sync.
 */

export function listProjects(): ProjectRow[] {
  return getDb().getAllSync<ProjectRow>(
    `SELECT id, name, icon FROM projects WHERE ${LIVE} ORDER BY name`,
  );
}

/** The name of every note, task and project, by id. */

export function listEntityNames(): Map<string, string> {
  const rows = getDb().getAllSync<{ id: string; name: string | null }>(
    `SELECT id, name FROM projects WHERE ${LIVE}
     UNION ALL SELECT id, title AS name FROM task_cards
     UNION ALL SELECT id, title AS name FROM notes`,
  );
  return new Map(rows.flatMap((r) => (r.name ? [[r.id, r.name] as const] : [])));
}

export function getProject(id: string): ProjectRow | null {
  return (
    getDb().getFirstSync<ProjectRow>(
      `SELECT id, name, icon FROM projects WHERE id = ? AND ${LIVE}`,
      id,
    ) ?? null
  );
}

/** The fields the project form edits. */

export interface ProjectFields {
  name: string;
  description: string;
  icon: string | null;
  status: string;
  priority: string;
}

/** A live project's editable fields, or null. */

export function getProjectFields(id: string): (ProjectFields & { id: string }) | null {
  const row = getDb().getFirstSync<{ id: string; name: string; description: string | null; icon: string | null; status: string; priority: string }>(
    `SELECT id, name, description, icon, status, priority FROM projects WHERE id = ? AND ${LIVE}`,
    id,
  );
  return row ? { ...row, description: row.description ?? "" } : null;
}

/**
 * Create a project in the active workspace with the default board columns, the
 * same as desktop (`upsert_project`). Plain INSERTs, so the capture triggers
 * stage the project and its columns for sync. Returns the new id.
 */

export function createProject(input: Partial<ProjectFields> & { name: string }): string {
  const name = input.name.trim();
  if (!name) throw new Error("A project needs a name");
  // The active source, else the first workspace row (as People does).
  const workspaceId =
    getActiveSource() ??
    getDb().getFirstSync<{ id: string }>("SELECT id FROM workspaces WHERE deleted_at IS NULL ORDER BY created_at LIMIT 1")?.id;
  if (!workspaceId) throw new Error("No workspace is open");
  const id = genId();
  const now = new Date().toISOString();
  const db = getDb();
  db.withTransactionSync(() => {
    db.runSync(
      `${SQL_PROJECT_INSERT}`,
      id,
      workspaceId,
      name,
      input.description?.trim() || null,
      input.icon ?? null,
      input.status ?? "active",
      input.priority ?? "medium",
      now,
      now,
    );
    for (const col of DEFAULT_COLUMNS) {
      db.runSync(
        `${SQL_BOARD_COLUMN_INSERT}`,
        genId(),
        id,
        workspaceId,
        col.name,
        col.type,
        col.order,
        now,
        now,
      );
    }
  });
  notifyLocalWrite();
  return id;
}

/** Change a project's name, description, icon, status or priority; only given fields change. */

export function updateProject(id: string, patch: Partial<ProjectFields>): void {
  if (!getProjectFields(id)) throw new Error(`Project ${id} not found`);
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (patch.name !== undefined) {
    const name = patch.name.trim();
    if (!name) throw new Error("A project needs a name");
    sets.push("name = ?"); vals.push(name);
  }
  if (patch.description !== undefined) { sets.push("description = ?"); vals.push(patch.description.trim() || null); }
  if (patch.icon !== undefined) { sets.push("icon = ?"); vals.push(patch.icon); }
  if (patch.status !== undefined) { sets.push("status = ?"); vals.push(patch.status); }
  if (patch.priority !== undefined) { sets.push("priority = ?"); vals.push(patch.priority); }
  if (sets.length === 0) return;
  sets.push("updated_at = ?"); vals.push(new Date().toISOString());
  vals.push(id);
  getDb().runSync(`UPDATE projects SET ${sets.join(", ")} WHERE id = ?`, ...(vals as never[]));
  notifyLocalWrite();
}

/** Note + card counts per project, for the projects list. */

export interface ProjectSummary extends ProjectRow {
  noteCount: number;
  cardCount: number;
}

export function listProjectSummaries(): ProjectSummary[] {
  const db = getDb();
  const projects = listProjects();
  if (projects.length === 0) return [];

  // Count notes + cards for ALL projects in two grouped queries instead of two
  // COUNT(*) per project (an N+1 that scaled the projects list linearly). The
  // GROUP BY tallies every project in one pass; missing keys default to 0.
  const noteCounts = new Map<string, number>();
  for (const r of db.getAllSync<{ project_id: string; c: number }>(
    `SELECT project_id, COUNT(*) c FROM notes
     WHERE ${LIVE} AND type='note' AND ${NOT_CONFLICT} GROUP BY project_id`,
  )) {
    noteCounts.set(r.project_id, r.c);
  }
  const cardCounts = new Map<string, number>();
  for (const r of db.getAllSync<{ project_id: string; c: number }>(
    `SELECT project_id, COUNT(*) c FROM task_cards WHERE ${LIVE} GROUP BY project_id`,
  )) {
    cardCounts.set(r.project_id, r.c);
  }

  return projects.map((p) => ({
    ...p,
    noteCount: noteCounts.get(p.id) ?? 0,
    cardCount: cardCounts.get(p.id) ?? 0,
  }));
}

/**
 * Workspace-wide task progress — the "overall progress" header above the
 * projects list. Same done-definition as computeProjectMetrics (a card is done
 * when its column's type is `done`), aggregated across every project in the
 * active source DB. Due dates of open cards are returned raw so the view can
 * derive overdue/today with getDueDateStatus (one source of truth with Overview).
 */

export interface WorkspaceProgress {
  projectCount: number;
  totalNotes: number;
  totalCards: number;
  doneCards: number;
  openCards: number;
  /** doneCards / totalCards as a 0–100 integer (0 when there are no cards). */
  completionRate: number;
  /** due_date values of open cards (nulls excluded) for overdue/today counts. */
  openDueDates: string[];
}

export function getWorkspaceProgress(): WorkspaceProgress {
  const db = getDb();
  const projectCount = listProjects().length;

  const notesRow = db.getFirstSync<{ c: number }>(
    `SELECT COUNT(*) c FROM notes WHERE ${LIVE} AND type='note' AND ${NOT_CONFLICT}`,
  );
  const totalRow = db.getFirstSync<{ c: number }>(
    `SELECT COUNT(*) c FROM task_cards c WHERE c.deleted_at IS NULL AND c.archived_at IS NULL`,
  );
  const doneRow = db.getFirstSync<{ c: number }>(
    `SELECT COUNT(*) c FROM task_cards c
     JOIN board_columns col ON col.id = c.column_id
     WHERE c.deleted_at IS NULL AND c.archived_at IS NULL AND col.type = 'done' AND col.deleted_at IS NULL`,
  );
  const dueRows = db.getAllSync<{ due_date: string | null }>(
    `SELECT c.due_date AS due_date FROM task_cards c
     LEFT JOIN board_columns col ON col.id = c.column_id
     WHERE c.deleted_at IS NULL AND c.archived_at IS NULL AND c.due_date IS NOT NULL
       AND (col.id IS NULL OR col.type != 'done' OR col.deleted_at IS NOT NULL)`,
  );

  const totalCards = totalRow?.c ?? 0;
  const doneCards = doneRow?.c ?? 0;
  const openCards = Math.max(0, totalCards - doneCards);
  return {
    projectCount,
    totalNotes: notesRow?.c ?? 0,
    totalCards,
    doneCards,
    openCards,
    completionRate: totalCards > 0 ? Math.round((doneCards / totalCards) * 100) : 0,
    openDueDates: dueRows.map((r) => r.due_date).filter((d): d is string => d != null),
  };
}

/**
 * Open cards due on or before `onDate` (a local `YYYY-MM-DD`, default today),
 * soonest first — feeds the home-screen widget. Passing a future date lets the
 * widget pre-compute tomorrow's list for its day-boundary timeline entries.
 */

export function listDueTasks(limit = 8, onDate?: string): { id: string; title: string; due_date: string }[] {
  const db = getDb();
  const day = onDate ?? db.getFirstSync<{ d: string }>(`SELECT date('now', 'localtime') AS d`)?.d ?? "";
  return db.getAllSync<{ id: string; title: string; due_date: string }>(
    `SELECT c.id AS id, c.title AS title, c.due_date AS due_date FROM task_cards c
     LEFT JOIN board_columns col ON col.id = c.column_id
     WHERE c.deleted_at IS NULL AND c.archived_at IS NULL AND c.due_date IS NOT NULL
       AND (col.id IS NULL OR col.type != 'done' OR col.deleted_at IS NOT NULL)
       AND date(c.due_date) <= date(?)
     ORDER BY c.due_date ASC LIMIT ?`,
    day,
    limit,
  );
}

/**
 * Open tasks due on or before `day` (local `YYYY-MM-DD`), oldest first, with their project's name. Feeds Today.
 *
 * `due_date` can be a bare date (a local calendar day) or a timestamp (whose local day depends on the
 * time zone, and may carry its own offset), and SQLite cannot compare both by local day. So this is a
 * deliberate superset: it keeps everything whose stored date text is up to two days past `day` (a +14:00
 * stamp seen from UTC-11 is two calendar days off its text), and the
 * caller classifies each row by local calendar day (`getDueDateStatus`). No limit, so counts are complete.
 */

export function listOpenDueTasks(day: string): { id: string; title: string; due_date: string; priority: string | null; project_name: string | null }[] {
  return getDb().getAllSync<{ id: string; title: string; due_date: string; priority: string | null; project_name: string | null }>(
    `SELECT c.id AS id, c.title AS title, c.due_date AS due_date, c.priority AS priority, p.name AS project_name
     FROM task_cards c
     LEFT JOIN board_columns col ON col.id = c.column_id
     LEFT JOIN projects p ON p.id = c.project_id
     WHERE c.deleted_at IS NULL AND c.archived_at IS NULL AND c.due_date IS NOT NULL
       AND (col.id IS NULL OR col.type != 'done' OR col.deleted_at IS NOT NULL)
       AND substr(c.due_date, 1, 10) <= date(?, '+2 day')
     ORDER BY c.due_date ASC`,
    day,
  );
}

/** Live meetings that start in `[startIso, endIso)`, earliest first. Compares instants, so a stored `+02:00` offset still lands on the right day. Feeds Today's day strip. */

export function listMeetingsBetween(startIso: string, endIso: string): { id: string; title: string; starts_at: string; ends_at: string | null }[] {
  return getDb().getAllSync<{ id: string; title: string; starts_at: string; ends_at: string | null }>(
    `SELECT id, title, starts_at, ends_at FROM meetings
     WHERE deleted_at IS NULL AND julianday(starts_at) >= julianday(?) AND julianday(starts_at) < julianday(?)
     ORDER BY julianday(starts_at) ASC`,
    startIso,
    endIso,
  );
}

/** Distinct folders within a project. Case-insensitively de-duplicated
 *  (first-seen casing wins) so "Mobile" and "mobile" list as one — mirrors the
 *  notes-tree grouping. Root (empty folder) is excluded. */

export function listFolders(projectId: string): string[] {
  const rows = getDb().getAllSync<{ folder: string }>(
    `SELECT DISTINCT folder FROM notes WHERE ${LIVE} AND type='note' AND project_id = ? ORDER BY folder`,
    projectId,
  );
  return dedupeFoldersCaseInsensitive(rows.map((r) => r.folder));
}
