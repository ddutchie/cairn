/**
 * Mobile DB queries: context.
 *
 * Split out of `mobile/src/db/queries.ts`, which re-exports every domain so
 * existing `@/db/queries` imports keep working.
 */
import { getDb } from "../index";
import { LIVE, NOT_CONFLICT } from "../sql";
import type { CardRow, ColumnRow, NoteRow } from "../types";
import { noteDigest } from "@cairn/shared/notes/toc";

export function getCairnContext(): unknown {
  const db = getDb();
  const projects = db.getAllSync<{ id: string; name: string; icon: string | null }>(
    `SELECT id, name, icon FROM projects WHERE ${LIVE} ORDER BY name`,
  );
  const tags = db.getAllSync<{ id: string; name: string; color: string }>(
    "SELECT id, name, color FROM tags WHERE deleted_at IS NULL ORDER BY name",
  );
  return {
    projects: projects.map((p) => ({
      id: p.id,
      name: p.name,
      columns: db.getAllSync<{ id: string; name: string; type: string }>(
        `SELECT id, name, type FROM board_columns WHERE deleted_at IS NULL AND project_id = ? ORDER BY "order"`,
        p.id,
      ),
    })),
    tags: tags.map((t) => ({ id: t.id, name: t.name, color: t.color })),
  };
}

/**
 * Rich single-call project summary — project + columns, noteCount, pinned notes
 * (with truncated content), open tasks grouped by column, recent activity.
 * Mirrors the desktop get_context (with projectId) so the mobile agent can produce
 * an equally rich project summary.
 */

export function getProjectContextPack(projectId: string): unknown {
  const db = getDb();
  const project = db.getFirstSync<{ id: string; name: string; description: string | null; status: string; priority: string; due_date: string | null }>(
    `SELECT id, name, description, status, priority, due_date FROM projects WHERE id = ? AND ${LIVE}`,
    projectId,
  );
  if (!project) return { error: "Project not found" };

  const columns = db.getAllSync<{ id: string; name: string; type: string }>(
    `SELECT id, name, type FROM board_columns WHERE deleted_at IS NULL AND project_id = ? ORDER BY "order"`,
    projectId,
  );

  const notes = db.getAllSync<NoteRow & { is_pinned: number }>(
    `SELECT id, project_id, title, content, folder, tag_ids, updated_at, is_pinned FROM notes
     WHERE ${LIVE} AND type='note' AND project_id = ? ORDER BY updated_at DESC`,
    projectId,
  );

  // Cap pinned notes: 5 most-recent (notes are already ORDER BY updated_at DESC)
  // with a short excerpt. The model uses get_item to read the rest. Uncapped this
  // was a major context-overflow source (1000 chars × unbounded count).
  const PINNED_CAP = 5;
  const pinnedAll = notes.filter((n) => n.is_pinned);
  const pinnedNotes = pinnedAll.slice(0, PINNED_CAP).map((n) => ({
    id: n.id,
    title: n.title,
    folder: n.folder ?? "",
    // Outline (headings) when the note is structured — a compact semantic
    // summary; short excerpt otherwise. The model reads full text via get_item.
    ...noteDigest(n.content ?? "", 300),
  }));

  const cards = db.getAllSync<CardRow & { due_date: string | null; updated_at: string }>(
    `SELECT id, column_id, project_id, title, description, priority, tag_ids, "order", due_date, updated_at FROM task_cards
     WHERE ${LIVE} AND project_id = ?`,
    projectId,
  );

  // Cap open tasks to a total budget across columns, with a short description
  // preview. The model uses get_item for full detail.
  const TASK_CAP = 20;
  const TASK_PREVIEW = 120;
  let taskBudget = TASK_CAP;
  const openTasks = columns
    .filter((c) => c.type !== "done")
    .map((col) => ({
      columnType: col.type,
      columnId: col.id,
      tasks: cards
        .filter((c) => c.column_id === col.id)
        .slice(0, Math.max(0, taskBudget))
        .map((c) => {
          taskBudget -= 1;
          const desc = c.description ?? "";
          const t: Record<string, unknown> = { id: c.id, title: c.title, priority: c.priority };
          if (desc) t.description = desc.length > TASK_PREVIEW ? desc.slice(0, TASK_PREVIEW) + "… (use get_item)" : desc;
          if (c.due_date) t.dueDate = c.due_date;
          return t;
        }),
    }))
    .filter((col) => col.tasks.length > 0);

  const recentActivity = [
    ...notes.map((n) => ({ type: "note" as const, id: n.id, title: n.title, updatedAt: n.updated_at })),
    ...cards.map((c) => ({ type: "card" as const, id: c.id, title: c.title, updatedAt: c.updated_at })),
  ]
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
    .slice(0, 10)
    .map(({ type, id, title }) => ({ type, id, title }));

  const proj: Record<string, unknown> = { id: project.id, name: project.name };
  if (project.description) proj.description = project.description;
  if (project.status && project.status !== "active") proj.status = project.status;
  if (project.priority && project.priority !== "medium") proj.priority = project.priority;
  if (project.due_date) proj.dueDate = project.due_date;
  proj.columns = columns;

  const openTaskCount = cards.filter((c) => {
    const col = columns.find((x) => x.id === c.column_id);
    return col && col.type !== "done";
  }).length;

  return {
    project: proj,
    noteCount: notes.length,
    pinnedNotes,
    pinnedNotesTotal: pinnedAll.length,
    openTasks,
    openTaskCount,
    recentActivity,
  };
 }

/** Project metadata for the Overview header (beyond the id/name/icon ProjectRow). */

export interface ProjectMeta {
  id: string;
  name: string;
  icon: string | null;
  description: string | null;
  status: string;
  priority: string;
  due_date: string | null;
  tag_ids: string;
  /** Honest dates / at-a-glance code folder — mirrors desktop ProjectOverview. */
  created_at: string;
  code_directory: string | null;
  /** JSON array of project links; read with `normalizeLinks`. */
  links?: string | null;
}

/** A board column including its `type` (needed to find the done column + order + colour). */

export interface OverviewColumn extends ColumnRow {
  type: string;
  card_limit: number | null;
}

/** A card with the extra fields the Overview needs (due date + updated_at). */

export interface OverviewCard extends CardRow {
  updated_at: string;
}

export interface ProjectOverviewData {
  project: ProjectMeta | null;
  columns: OverviewColumn[];
  cards: OverviewCard[];
  notes: NoteRow[];
}

/**
 * Single focused read backing the mobile per-project Overview segment. Unlike
 * listColumns/listCards (which are tuned for the board and omit type/due/updated
 * fields), this selects exactly what computeProjectMetrics() needs so the
 * Overview stays self-contained and doesn't widen the hot board queries.
 */

export function getProjectOverview(projectId: string): ProjectOverviewData {
  const db = getDb();
  const project =
    db.getFirstSync<ProjectMeta>(
      `SELECT id, name, icon, description, status, priority, due_date, tag_ids, created_at, code_directory, links
       FROM projects WHERE id = ? AND ${LIVE}`,
      projectId,
    ) ?? null;

  const columns = db.getAllSync<OverviewColumn>(
    `SELECT id, project_id, name, type, "order", card_limit FROM board_columns
     WHERE deleted_at IS NULL AND project_id = ? ORDER BY "order"`,
    projectId,
  );

  const cards = db.getAllSync<OverviewCard>(
    `SELECT id, column_id, project_id, title, description, priority, tag_ids, "order", due_date, updated_at
     FROM task_cards WHERE ${LIVE} AND project_id = ? ORDER BY "order"`,
    projectId,
  );

  const notes = db.getAllSync<NoteRow>(
    `SELECT id, project_id, title, content, folder, tag_ids, updated_at, is_pinned FROM notes
     WHERE ${LIVE} AND type = 'note' AND ${NOT_CONFLICT} AND project_id = ?
     ORDER BY is_pinned DESC, updated_at DESC`,
    projectId,
  );

  return { project, columns, cards, notes };
}

/**
 * Update a note's title/body locally. A plain UPDATE so the capture triggers
 * stage the change into sync_pending; syncNow() drains + publishes it.
 */
