/**
 * Mobile DB queries: cards.
 *
 * Split out of `mobile/src/db/queries.ts`, which re-exports every domain so
 * existing `@/db/queries` imports keep working.
 */
import { createExpoSyncDb } from "../expo-sync-db";
import { getDb } from "../index";
import { parseIds } from "../row-helpers";
import { LIVE } from "../sql";
import type { CardRow, ColumnRow } from "../types";
import { notifyLocalWrite } from "@/sync/write-signal";
import type { CardSnapshot } from "@cairn/shared/conversation/tool-view";
import { dropOwnerOnReassign } from "@cairn/shared/people/queries";
import { genId, workspaceIdForProject } from "./common";

export function listColumns(projectId: string): ColumnRow[] {
  return getDb().getAllSync<ColumnRow>(
    `SELECT id, project_id, name, type, "order" FROM board_columns
     WHERE deleted_at IS NULL AND project_id = ? ORDER BY "order"`,
    projectId,
  );
}

export function listCards(projectId: string): CardRow[] {
  return getDb().getAllSync<CardRow>(
    `SELECT id, column_id, project_id, title, description, priority, tag_ids, "order" FROM task_cards
     WHERE ${LIVE} AND project_id = ? ORDER BY "order"`,
    projectId,
  );
}

/** Get a single card by id (for the card detail screen). */

export function getCard(id: string): CardRow | null {
  return (
    getDb().getFirstSync<CardRow>(
      `SELECT id, column_id, project_id, title, description, priority, tag_ids, "order", due_date, assignee FROM task_cards WHERE id = ?`,
      id,
    ) ?? null
  );
}

/**
 * A card's comparable fields (column by name, dates and assignee as plain
 * strings), read before and after an agent call so the transcript can show what
 * changed. Mobile has no blockers, so those lists stay empty.
 */

export function getCardSnapshot(id: string): CardSnapshot | undefined {
  const row = getDb().getFirstSync<Omit<CardSnapshot, "blockedBy" | "blockedByIds">>(
    `SELECT c.title, c.column_id AS columnId, COALESCE(b.name, '') AS columnName, c.priority,
            COALESCE(c.due_date, '') AS dueDate, COALESCE(c.assignee, '') AS assignee,
            CASE WHEN c.archived_at IS NULL THEN '' ELSE 'archived' END AS archived
     FROM task_cards c LEFT JOIN board_columns b ON b.id = c.column_id
     WHERE c.id = ? AND c.deleted_at IS NULL`,
    id,
  );
  return row ? { ...row, blockedBy: [], blockedByIds: [] } : undefined;
}

/**
 * Build an AND-of-terms SQL fragment for keyword search: every whitespace-
 * separated term in `query` must appear (case-insensitively) in AT LEAST ONE of
 * the given columns. Returns the `AND (...)` SQL and the bound params, or null
 * when the query has no terms (caller can early-return / list all).
 *
 * This replaces the old single whole-query `LIKE '%q%'`, which under-matched
 * multi-word queries — "auth flow" now matches "Authentication flow" and
 * "flow for auth", not only the literal phrase. LIKE wildcards in a term are
 * escaped so they match literally (ESCAPE '\').
 */

export function listReadyCards(projectId?: string): CardRow[] {
  const whereProject = projectId ? "AND c.project_id = ?" : "";
  const params = projectId ? [projectId] : [];
  const candidates = getDb().getAllSync<CardRow & { blocked_by_ids: string }>(
    `SELECT c.id, c.column_id, c.project_id, c.title, c.description, c.priority,
            c.tag_ids, c."order", c.due_date, c.assignee, c.blocked_by_ids
     FROM task_cards c
     JOIN board_columns col ON col.id = c.column_id
     WHERE c.deleted_at IS NULL AND c.archived_at IS NULL AND col.type != 'done'
       ${whereProject}
     ORDER BY c."order"`,
    ...params,
  );
  if (candidates.length === 0) return [];

  // Resolve blockers in one batched query (mirrors getKnowledgeGraph's IN(...)
  // pattern) instead of a per-blocker DB round-trip. A blocker is "cleared" when
  // its card is deleted/archived, lives in a done column, or no longer exists
  // (an orphaned blocker is cleared).
  const blockersByCard = candidates.map((c) => parseIds(c.blocked_by_ids));
  const distinctBlockerIds = [...new Set(blockersByCard.flat())];

  const cleared = new Set<string>();
  if (distinctBlockerIds.length > 0) {
    const placeholders = distinctBlockerIds.map(() => "?").join(",");
    const rows = getDb().getAllSync<{ id: string; archived_at: string | null; deleted_at: string | null; type: string }>(
      `SELECT c.id, c.archived_at, c.deleted_at, col.type
       FROM task_cards c JOIN board_columns col ON col.id = c.column_id
       WHERE c.id IN (${placeholders})`,
      ...distinctBlockerIds,
    );
    const rowById = new Map(rows.map((r) => [r.id, r]));
    for (const id of distinctBlockerIds) {
      const row = rowById.get(id);
      // Missing (orphaned) → cleared; otherwise cleared when gone or done.
      if (!row || row.archived_at !== null || row.deleted_at !== null || row.type === "done") {
        cleared.add(id);
      }
    }
  }

  return candidates
    .filter((_c, i) => blockersByCard[i].every((id) => cleared.has(id)))
    .map(({ blocked_by_ids: _omit, ...card }) => card);
}

/**
 * A task card that has a due date, enriched with its project name for the
 * workspace-wide Calendar view. `due_date` is guaranteed non-null here.
 * `is_done` is 1 when the card lives in a done-type column (so the calendar can
 * keep completed tasks out of the overdue tray).
 */

export interface CalendarCard extends CardRow {
  due_date: string;
  project_name: string;
  is_done: number;
}

/**
 * Live task cards that have a due date, for the Calendar view. Ordered by due
 * date so the agenda groups chronologically. Pass a projectId to scope to one
 * project (per-project calendar); omit for the workspace-wide calendar.
 */

export function listCardsWithDueDates(projectId?: string): CalendarCard[] {
  const db = getDb();
  const scope = projectId ? "AND c.project_id = ?" : "";
  const rows = db.getAllSync<CalendarCard>(
    `SELECT c.id, c.column_id, c.project_id, c.title, c.description, c.priority,
            c.tag_ids, c."order", c.due_date, c.assignee, p.name AS project_name,
            CASE WHEN col.type = 'done' THEN 1 ELSE 0 END AS is_done
     FROM task_cards c
     JOIN projects p ON p.id = c.project_id
     LEFT JOIN board_columns col ON col.id = c.column_id
     WHERE c.deleted_at IS NULL AND c.archived_at IS NULL
       AND c.due_date IS NOT NULL AND c.due_date != ''
       ${scope}
     ORDER BY c.due_date ASC, c."order" ASC`,
    ...((projectId ? [projectId] : []) as never[]),
  );
  return rows;
}

/**
 * Live task cards WITHOUT a due date, for the calendar's Unscheduled tray. Drag
 * one onto a day to schedule it. Scope to one project or omit for the
 * workspace-wide calendar. Ordered by most-recently-updated so freshly-created
 * tasks surface first.
 */

export function listUnscheduledCards(projectId?: string): CalendarCard[] {
  const db = getDb();
  const scope = projectId ? "AND c.project_id = ?" : "";
  return db.getAllSync<CalendarCard>(
    `SELECT c.id, c.column_id, c.project_id, c.title, c.description, c.priority,
            c.tag_ids, c."order", COALESCE(c.due_date, '') AS due_date, c.assignee, p.name AS project_name,
            CASE WHEN col.type = 'done' THEN 1 ELSE 0 END AS is_done
     FROM task_cards c
     JOIN projects p ON p.id = c.project_id
     LEFT JOIN board_columns col ON col.id = c.column_id
     WHERE c.deleted_at IS NULL AND c.archived_at IS NULL
       AND (c.due_date IS NULL OR c.due_date = '')
       ${scope}
     ORDER BY c.updated_at DESC`,
     ...((projectId ? [projectId] : []) as never[]),
  );
}

/**
 * A card's column must belong to the card's own project; otherwise the card is
 * filed under one project but sits in another's column, and neither board shows
 * it. Mirrors the desktop guard in electron/db/board-queries.ts.
 */

function assertColumnInProject(columnId: string, projectId: string): void {
  const col = getDb().getFirstSync<{ project_id: string }>(
    "SELECT project_id FROM board_columns WHERE id = ? AND deleted_at IS NULL",
    columnId,
  );
  if (!col) throw new Error(`Column not found: ${columnId}`);
  if (col.project_id !== projectId) {
    throw new Error(`Column ${columnId} belongs to a different project than the card`);
  }
}

/**
 * Move a card to a different column. Plain UPDATE so capture triggers stage it
 * for sync. Mirrors the desktop moveCard's column change (order left as-is).
 */

export function moveCardToColumn(cardId: string, columnId: string): void {
  const card = getDb().getFirstSync<{ project_id: string }>("SELECT project_id FROM task_cards WHERE id = ?", cardId);
  if (card) assertColumnInProject(columnId, card.project_id);
  const now = new Date().toISOString();
  getDb().runSync(
    `UPDATE task_cards SET column_id = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
    columnId,
    now,
    cardId,
  );
  notifyLocalWrite();
}

/**
 * Bidirectionally link a note and a task card (mirrors desktop
 * link_note_to_task). Updates notes.linked_card_ids + task_cards.linked_note_ids.
 * Idempotent. Returns an error object if either side is missing.
 */

export function linkNoteToTask(noteId: string, cardId: string): { error: string } | { noteId: string; cardId: string; linked: true } {
  return applyLinkChange(noteId, cardId, true);
}

/** Bidirectionally remove a note↔task link. */

export function unlinkNoteFromTask(noteId: string, cardId: string): { error: string } | { noteId: string; cardId: string; unlinked: true } {
  const r = applyLinkChange(noteId, cardId, false);
  if ("error" in r) return r;
  return { noteId, cardId, unlinked: true };
}

function applyLinkChange(noteId: string, cardId: string, add: boolean): { error: string } | { noteId: string; cardId: string; linked: true } {
  const db = getDb();
  const note = db.getFirstSync<{ linked_card_ids: string }>(
    "SELECT linked_card_ids FROM notes WHERE id = ? AND deleted_at IS NULL", noteId,
  );
  if (!note) return { error: "Note not found" };
  const card = db.getFirstSync<{ linked_note_ids: string }>(
    "SELECT linked_note_ids FROM task_cards WHERE id = ? AND deleted_at IS NULL", cardId,
  );
  if (!card) return { error: "Task not found" };

  const cardIds = parseIds(note.linked_card_ids);
  const noteIds = parseIds(card.linked_note_ids);
  const nextCardIds = add
    ? Array.from(new Set([...cardIds, cardId]))
    : cardIds.filter((id) => id !== cardId);
  const nextNoteIds = add
    ? Array.from(new Set([...noteIds, noteId]))
    : noteIds.filter((id) => id !== noteId);

  const now = new Date().toISOString();
  db.withTransactionSync(() => {
    db.runSync(
      "UPDATE notes SET linked_card_ids = ?, updated_at = ?, version = version + 1 WHERE id = ?",
      JSON.stringify(nextCardIds), now, noteId,
    );
    db.runSync(
      "UPDATE task_cards SET linked_note_ids = ?, updated_at = ?, version = version + 1 WHERE id = ?",
      JSON.stringify(nextNoteIds), now, cardId,
    );
  });
  notifyLocalWrite();
  return { noteId, cardId, linked: true };
}

/**
 * Move a batch of cards to one column in a single call (mirrors desktop
 * bulk_update_task_status). Reports which ids moved vs. were not found.
 */

export function bulkUpdateTaskStatus(cardIds: string[], targetColumnId: string): { error: string } | { moved: number; failed: string[]; targetColumnId: string } {
  const db = getDb();
  const col = db.getFirstSync<{ project_id: string }>("SELECT project_id FROM board_columns WHERE id = ? AND deleted_at IS NULL", targetColumnId);
  if (!col) return { error: "Target column not found" };
  const now = new Date().toISOString();
  const failed: string[] = [];
  let moved = 0;
  for (const id of cardIds) {
    const card = db.getFirstSync<{ project_id: string }>("SELECT project_id FROM task_cards WHERE id = ? AND deleted_at IS NULL", id);
    // Skip missing cards, and cards from a different project (a column only
    // belongs to one project — a cross-project move would orphan the card).
    if (!card || card.project_id !== col.project_id) { failed.push(id); continue; }
    db.runSync(
      "UPDATE task_cards SET column_id = ?, updated_at = ?, version = version + 1 WHERE id = ?",
      targetColumnId, now, id,
    );
    moved++;
  }
  if (moved > 0) notifyLocalWrite();
  return { moved, failed, targetColumnId };
}

/** Find a note by exact title within a project (for ensure_note upsert). */

export function findCardIdByTitle(title: string): string | null {
  const row = getDb().getFirstSync<{ id: string }>(
    `SELECT id FROM task_cards WHERE ${LIVE} AND lower(title) = lower(?) ORDER BY updated_at DESC LIMIT 1`,
    title,
  );
  return row?.id ?? null;
}

/** Look up a live note's canonical title by id (null if not a live note) — for [[id]] wikilinks. */

export function liveCardTitleById(id: string): string | null {
  const row = getDb().getFirstSync<{ title: string }>(
    `SELECT title FROM task_cards WHERE id = ? AND ${LIVE}`,
    id,
  );
  return row?.title ?? null;
}

/** Create a note. Returns its id. Plain INSERT so capture triggers stage it. */

export function createTask(projectId: string, columnId: string, title: string, opts?: { description?: string; priority?: string }): string {
  assertColumnInProject(columnId, projectId);
  const id = genId();
  const now = new Date().toISOString();
  // Append to the end of the target column: next order = max(order)+1 among the
  // column's live cards (hardcoding 0 made every new card collide at the top).
  const maxRow = getDb().getFirstSync<{ maxOrder: number | null }>(
    `SELECT MAX("order") AS maxOrder FROM task_cards WHERE column_id = ? AND deleted_at IS NULL`,
    columnId,
  );
  const order = (maxRow?.maxOrder ?? -1) + 1;
  getDb().runSync(
    `INSERT INTO task_cards (id, column_id, project_id, workspace_id, title, description, priority, "order", created_at, updated_at, version)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    id,
    columnId,
    projectId,
    workspaceIdForProject(projectId),
    title,
    opts?.description ?? null,
    opts?.priority ?? "medium",
    order,
    now,
    now,
  );
  notifyLocalWrite();
  return id;
}

/** Update a task card's fields (title/description/priority/dueDate/assignee). */

export function updateTask(
  cardId: string,
  patch: { title?: string; description?: string; priority?: string; dueDate?: string | null; assignee?: string | null },
): void {
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (patch.title !== undefined) { sets.push("title = ?"); vals.push(patch.title); }
  if (patch.description !== undefined) { sets.push("description = ?"); vals.push(patch.description); }
  if (patch.priority !== undefined) { sets.push("priority = ?"); vals.push(patch.priority); }
  // dueDate/assignee use explicit-key detection so they can be cleared to NULL.
  if ("dueDate" in patch) { sets.push("due_date = ?"); vals.push(patch.dueDate || null); }
  if ("assignee" in patch) { sets.push("assignee = ?"); vals.push(patch.assignee?.trim() || null); }
  if (sets.length === 0) return;
  sets.push("updated_at = ?"); vals.push(new Date().toISOString());
  sets.push("version = version + 1");
  vals.push(cardId);
  if ("assignee" in patch) dropOwnerOnReassign(createExpoSyncDb(getDb()), cardId, patch.assignee);
  getDb().runSync(`UPDATE task_cards SET ${sets.join(", ")} WHERE id = ?`, ...(vals as never[]));
  notifyLocalWrite();
}

/**
 * Archive a task card (set archived_at). LIVE-scoped lists exclude it, so it
 * disappears from the board — mirroring the desktop archive. Plain UPDATE, so
 * the capture triggers publish the change to peers.
 */

export function archiveCard(cardId: string): void {
  const now = new Date().toISOString();
  getDb().runSync(
    `UPDATE task_cards SET archived_at = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
    now,
    now,
    cardId,
  );
  notifyLocalWrite();
}

/**
 * Soft-delete a task card (set deleted_at). LIVE-scoped lists exclude it and the
 * capture triggers publish the tombstone to peers — mirrors softDeleteNote.
 */

export function deleteCard(cardId: string): void {
  const now = new Date().toISOString();
  getDb().runSync(
    `UPDATE task_cards SET deleted_at = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
    now,
    now,
    cardId,
  );
  notifyLocalWrite();
}

// ── Aggregate context tools (mirror desktop read-tools-pure) ────────────────

/**
 * Workspace orientation — projects (with their columns) + tags. Mirrors the
 * desktop get_context so the agent can get IDs + structure in one call.
 */
