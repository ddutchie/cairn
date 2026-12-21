/**
 * Mobile DB queries: search.
 *
 * Split out of `mobile/src/db/queries.ts`, which re-exports every domain so
 * existing `@/db/queries` imports keep working.
 */
import { getDb } from "../index";
import { LIVE, NOT_CONFLICT } from "../sql";
import type { CardRow, NoteRow } from "../types";
import { ftsMatchQuery, queryTerms } from "@cairn/shared/notes/text";

function buildTermClause(query: string, columns: string[]): { sql: string; params: string[] } | null {
  const terms = queryTerms(query);
  if (terms.length === 0) return null;
  const params: string[] = [];
  const groups = terms.map((term) => {
    // Escape %, _ and the escape char itself so they're matched literally.
    const escaped = term.replace(/[\\%_]/g, (m) => `\\${m}`);
    const like = `%${escaped}%`;
    const ors = columns.map((col) => {
      params.push(like);
      return `${col} LIKE ? ESCAPE '\\'`;
    });
    return `(${ors.join(" OR ")})`;
  });
  return { sql: `AND (${groups.join(" AND ")})`, params };
}

/**
 * The most recently created live notes across all projects, newest first —
 * what the home "cairn" stack is built from. Content length (not content) is
 * selected so the stack never loads note bodies.
 */

export function searchNotes(query: string): NoteRow[] {
  const match = ftsMatchQuery(query);
  if (!match) return [];
  return getDb().getAllSync<NoteRow>(
    `SELECT n.id, n.project_id, n.title, n.content, n.folder, n.tag_ids, n.updated_at
     FROM notes_fts JOIN notes n ON n.rowid = notes_fts.rowid
     WHERE notes_fts MATCH ? AND ${LIVE} AND n.type = 'note' AND ${NOT_CONFLICT}
     ORDER BY n.updated_at DESC LIMIT 50`,
    match,
  );
}

/** Search live (non-archived) task cards by title or description. */

export function searchTasks(query: string, projectId?: string): CardRow[] {
  const clause = buildTermClause(query, ["title", "description"]);
  if (!clause) return [];
  // Scope to the project BEFORE the LIMIT so a project's matches aren't dropped
  // when the workspace-wide match set exceeds the cap.
  const projectClause = projectId ? "AND project_id = ?" : "";
  const params = projectId ? [...clause.params, projectId] : clause.params;
  return getDb().getAllSync<CardRow>(
    `SELECT id, column_id, project_id, title, description, priority, tag_ids, "order", due_date, assignee FROM task_cards
     WHERE ${LIVE} ${clause.sql} ${projectClause}
     ORDER BY updated_at DESC LIMIT 50`,
    ...params,
  );
}

/**
 * Ready-to-work cards: live (not deleted/archived), NOT in a done-type column,
 * and with every blocker resolved (each blocker card is deleted/archived or in a
 * done column). Mirrors the desktop `getReadyCards` semantics so "what should I
 * work on now?" behaves the same across surfaces. Optionally scoped to a project.
 */
