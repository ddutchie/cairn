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

