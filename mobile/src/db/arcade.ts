/**
 * Shared mobile arcade data loader for Wayfinder and Inbox Zero. A pure leaf
 * query (`getDb` + `LIVE`): turns live projects, open tasks (with due dates),
 * and notes (with wikilinks and rough word count) into game-ready records,
 * falling back to a demo workspace when the phone's workspace is thin.
 */

import { toDateKey } from "@cairn/shared/arcade/workspace/week";
import type { Priority } from "@cairn/shared/types/domain";
import {
  DEMO_ARCADE_PROJECTS,
  MAX_NOTES,
  buildArcadeProjects,
  isEnoughArcadeProjects,
  type ArcadeProject,
} from "@cairn/shared/arcade/pixel/arcade-data";
import { buildOffice, type OfficeSource } from "@cairn/shared/arcade/workspace/build";
import type { OfficeData } from "@cairn/shared/arcade/workspace/data";
import { getDb } from "./index";
import { LIVE, NOT_CONFLICT } from "./sql";

export { ACCENTS, DEMO_ARCADE_PROJECTS, dueMinutes, type ArcadeNote, type ArcadeProject, type ArcadeTask } from "@cairn/shared/arcade/pixel/arcade-data";

const PRIORITIES: Priority[] = ["low", "medium", "high", "urgent"];

function parseIds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function listArcadeProjects(now = new Date(), requireOpenTask = false): ArcadeProject[] {
  const db = getDb();
  const projects = db.getAllSync<{ id: string; name: string }>(
    `SELECT p.id, p.name FROM projects p
     WHERE p.deleted_at IS NULL AND p.archived_at IS NULL
     ORDER BY p.updated_at DESC`,
  );

  const entries = projects.flatMap((p) => {
    const tasks = db.getAllSync<{ id: string; title: string; priority: string; due_date: string | null }>(
      `SELECT c.id, c.title, c.priority, c.due_date FROM task_cards c LEFT JOIN board_columns col ON col.id = c.column_id
       WHERE c.project_id = ? AND c.deleted_at IS NULL AND c.archived_at IS NULL
         AND COALESCE(col.type, '') <> 'done'
       ORDER BY c."order" ASC, c.updated_at DESC`,
      p.id,
    );
    if (requireOpenTask && !tasks.length) return [];
    const notes = db.getAllSync<{ id: string; title: string; content: string | null; linked_note_ids: string; is_pinned: number; updated_at: string }>(
      `SELECT id, title, content, linked_note_ids, is_pinned, updated_at FROM notes
       WHERE project_id = ? AND type = 'note' AND ${LIVE} AND ${NOT_CONFLICT}
       ORDER BY is_pinned DESC, updated_at DESC
       LIMIT ${MAX_NOTES}`,
      p.id,
    );
    return [{
      id: p.id,
      name: p.name,
      tasks: tasks.map((t, order) => ({
        id: t.id,
        title: t.title,
        priority: (PRIORITIES as string[]).includes(t.priority) ? (t.priority as Priority) : "medium",
        dueDate: t.due_date,
        order,
      })),
      notes: notes.map((n) => ({
        id: n.id,
        title: n.title,
        body: n.content,
        linkedIds: parseIds(n.linked_note_ids),
        isPinned: n.is_pinned === 1,
        updatedAt: n.updated_at ?? "",
      })),
    }];
  });

  return buildArcadeProjects(entries, now);
}

/**
 * Every open task and live note in these projects, with none of the per-project caps the games use.
 * Angler checks its saved fish against this, so a task that didn't make the cut isn't taken for done.
 */
export function listArcadeLiveIds(projectIds: string[]): string[] {
  if (!projectIds.length) return [];
  const db = getDb();
  const marks = projectIds.map(() => "?").join(", ");
  const tasks = db.getAllSync<{ id: string }>(
    `SELECT c.id FROM task_cards c LEFT JOIN board_columns col ON col.id = c.column_id
     WHERE c.project_id IN (${marks}) AND c.deleted_at IS NULL AND c.archived_at IS NULL
       AND COALESCE(col.type, '') <> 'done'`,
    ...projectIds,
  );
  const notes = db.getAllSync<{ id: string }>(
    `SELECT id FROM notes WHERE project_id IN (${marks}) AND type = 'note' AND ${LIVE} AND ${NOT_CONFLICT}`,
    ...projectIds,
  );
  return [...tasks.map((t) => t.id), ...notes.map((n) => n.id)];
}

/** Load live workspace projects if rich enough for Wayfinder / Inbox Zero, else fall back to demo. */
export function loadArcadeProjects(now = new Date(), minimum: "workspace" | "open-task" = "workspace"): { projects: ArcadeProject[]; demo: boolean } {
  try {
    const requireOpenTask = minimum === "open-task";
    const projects = listArcadeProjects(now, requireOpenTask);
    const playable = requireOpenTask ? projects.length > 0 : isEnoughArcadeProjects(projects);
    if (playable) return { projects, demo: false };
  } catch {
    // DB unavailable or empty — play the demo workspace.
  }
  return { projects: DEMO_ARCADE_PROJECTS, demo: true };
}

/** The office, plus a cheap fingerprint (counts + newest write) so the host can poll for changes. */
export interface OfficeLoad {
  office: OfficeData;
  fingerprint: string;
  /** First workspace row, for per-workspace decor keys. */
  workspaceId: string | null;
}

/**
 * The idle office's mirror of the phone's workspace, via `buildOffice`.
 * Mobile has no `completed_at` on cards, so a done-column card counts for the
 * done board when it was touched in the last seven days (an edit also counts).
 */
export function loadOfficeData(now = new Date()): OfficeLoad {
  const db = getDb();
  const ws = db.getFirstSync<{ id: string; name: string } | null>(`SELECT id, name FROM workspaces ORDER BY updated_at DESC LIMIT 1`);
  const projects = db.getAllSync<{ id: string; name: string }>(
    `SELECT id, name FROM projects WHERE ${LIVE} ORDER BY updated_at DESC`,
  );
  const columns = db.getAllSync<{ id: string; project_id: string; name: string; type: string; order: number }>(
    `SELECT id, project_id, name, type, "order" FROM board_columns WHERE deleted_at IS NULL ORDER BY "order" ASC`,
  );
  const cards = db.getAllSync<{
    id: string; project_id: string; column_id: string; title: string; priority: string;
    due_date: string | null; assignee: string | null; order: number; updated_at: string; archived_at: string | null;
  }>(
    `SELECT id, project_id, column_id, title, priority, due_date, assignee, "order", updated_at, archived_at
     FROM task_cards WHERE deleted_at IS NULL`,
  );
  const notes = db.getAllSync<{ id: string; project_id: string; title: string; is_pinned: number; updated_at: string }>(
    `SELECT id, project_id, title, is_pinned, updated_at FROM notes
     WHERE project_id IS NOT NULL AND type = 'note' AND ${LIVE} AND ${NOT_CONFLICT}`,
  );
  const src: OfficeSource = {
    workspaceName: ws?.name ?? "Workspace",
    workspaceId: null,
    projects: projects.map((p) => ({ id: p.id, workspaceId: "", name: p.name }) as never),
    columns: columns.map((c) => ({ id: c.id, projectId: c.project_id, workspaceId: "", name: c.name, type: c.type, order: c.order }) as never),
    cards: cards.map((c) => ({
      id: c.id, projectId: c.project_id, columnId: c.column_id, workspaceId: "", title: c.title,
      priority: c.priority, dueDate: c.due_date, assignee: c.assignee, order: c.order,
      updatedAt: c.updated_at, archivedAt: c.archived_at, completedAt: c.updated_at,
    }) as never),
    notes: notes.map((n) => ({
      id: n.id, projectId: n.project_id, workspaceId: "", title: n.title,
      isPinned: n.is_pinned === 1, updatedAt: n.updated_at,
    }) as never),
    now,
  };
  const office = buildOffice(src);
  // Everything the office draws, plus the date: an older-stamped peer edit, a
  // soft delete or midnight must each redraw it.
  const fingerprint = `${ws?.id ?? ""}|${toDateKey(now)}|${JSON.stringify(office)}`;
  return { office, fingerprint, workspaceId: ws?.id ?? null };
}
