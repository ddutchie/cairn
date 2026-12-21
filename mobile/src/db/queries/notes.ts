/**
 * Mobile DB queries: notes.
 *
 * Split out of `mobile/src/db/queries.ts`, which re-exports every domain so
 * existing `@/db/queries` imports keep working.
 */
import { getDb } from "../index";
import { LIVE, NOT_CONFLICT } from "../sql";
import type { NoteRow } from "../types";
import { notifyLocalWrite } from "@/sync/write-signal";
import { buildNoteMarkdown } from "@cairn/shared/notes/export";
import { normalizeFolderPath } from "@cairn/shared/notes/folder-tree";
import { buildNoteOutline, sliceLines } from "@cairn/shared/notes/toc";
import { genId, getNote, workspaceIdForProject } from "./common";
import { tagsForNote } from "./tags";

/** Export a single note as a clean, self-contained markdown document. */
export function exportNote(noteId: string): { error: string } | { markdown: string; title: string } {
  const note = getNote(noteId);
  if (!note) return { error: "Note not found" };
  const markdown = buildNoteMarkdown({
    title: note.title,
    content: note.content ?? "",
    tagNames: tagsForNote(note).map((t) => t.name),
    folder: note.folder,
  });
  return { markdown, title: note.title };
}

export function listNotes(projectId?: string): NoteRow[] {
  const db = getDb();
  // Pinned-first, then most-recently-updated — matches the desktop
  // getProjectNotes selector. buildFolderTree preserves this order within each
  // folder + the root list.
  if (projectId) {
    return db.getAllSync<NoteRow>(
      `SELECT id, project_id, title, content, folder, tag_ids, updated_at, is_pinned FROM notes
       WHERE ${LIVE} AND type = 'note' AND ${NOT_CONFLICT} AND project_id = ?
       ORDER BY is_pinned DESC, updated_at DESC`,
      projectId,
    );
  }
  return db.getAllSync<NoteRow>(
    `SELECT id, project_id, title, content, folder, tag_ids, updated_at, is_pinned FROM notes
     WHERE ${LIVE} AND type = 'note' AND ${NOT_CONFLICT}
     ORDER BY is_pinned DESC, updated_at DESC`,
  );
}

/**
 * Token-cheap note read for the chat agent. Small notes return full content;
 * long ones return a line-numbered outline + short intro + totalLines instead of
 * the whole body (the model then calls getNoteRange for the slice it needs).
 * `fullCharBudget` is the content length under which we just return everything.
 */
export function getNoteForAgent(id: string, fullCharBudget = 1500): unknown {
  const note = getNote(id);
  if (!note) return { error: "Note not found" };
  const content = note.content ?? "";
  if (content.length <= fullCharBudget) {
    return { id: note.id, title: note.title, folder: note.folder ?? "", content, mode: "full" };
  }
  const outline = buildNoteOutline(content);
  const intro = content.slice(0, 400);
  return {
    id: note.id,
    title: note.title,
    folder: note.folder ?? "",
    mode: "outline",
    totalLines: outline.totalLines,
    intro: intro + (content.length > 400 ? "…" : ""),
    outline: outline.headings,
    hint: "Large note — call get_item with startLine/endLine to read a section, or full:true for the whole thing.",
  };
}

/** Return an inclusive 1-based line range of a note's content (for get_note_range). */
export function getNoteRange(id: string, startLine: number, endLine?: number): unknown {
  const note = getNote(id);
  if (!note) return { error: "Note not found" };
  return {
    id: note.id,
    title: note.title,
    startLine,
    endLine: endLine ?? null,
    content: sliceLines(note.content ?? "", startLine, endLine),
  };
}

/**
 * The most recently created live notes across all projects, newest first —
 * what the home "cairn" stack is built from. Content length (not content) is
 * selected so the stack never loads note bodies.
 */
export function listRecentNotes(limit: number): { id: string; projectId: string; title: string; size: number; createdAt: string }[] {
  return getDb().getAllSync(
    `SELECT id, project_id AS projectId, title, LENGTH(content) AS size, created_at AS createdAt
     FROM notes
     WHERE ${LIVE} AND type = 'note' AND ${NOT_CONFLICT}
     ORDER BY created_at DESC LIMIT ?`,
    limit,
  );
}

/** Find a note by exact title within a project (for ensure_note upsert). */
export function findNoteByTitle(projectId: string, title: string): NoteRow | null {
  return (
    getDb().getFirstSync<NoteRow>(
      `SELECT id, project_id, title, content, folder, tag_ids, updated_at FROM notes
       WHERE ${LIVE} AND type='note' AND project_id = ? AND title = ? LIMIT 1`,
      projectId,
      title,
    ) ?? null
  );
}

/** Resolve a note id by title across the whole workspace (case-insensitive) — for wikilinks.
 *  Deterministic: on a title collision, the most-recently-updated note wins (not arbitrary). */
export function findNoteIdByTitle(title: string): string | null {
  const row = getDb().getFirstSync<{ id: string }>(
    `SELECT id FROM notes WHERE ${LIVE} AND type='note' AND lower(title) = lower(?) ORDER BY updated_at DESC LIMIT 1`,
    title,
  );
  return row?.id ?? null;
}

/** Look up a live note's canonical title by id (null if not a live note) — for [[id]] wikilinks. */
export function liveNoteTitleById(id: string): string | null {
  const row = getDb().getFirstSync<{ title: string }>(
    `SELECT title FROM notes WHERE id = ? AND ${LIVE} AND type='note'`,
    id,
  );
  return row?.title ?? null;
}

/** Create a note. Returns its id. Plain INSERT so capture triggers stage it. */
export function createNote(projectId: string, title: string, content: string, folder = ""): string {
  const id = genId();
  const now = new Date().toISOString();
  // Canonicalise the folder at the write boundary so a whitespace/slash-only
  // value (e.g. from an AI tool call) can never persist as a phantom "unnamed"
  // folder — it collapses to "" (project root). Mirrors buildFolderTree.
  const normalizedFolder = normalizeFolderPath(folder);
  getDb().runSync(
    `INSERT INTO notes (id, project_id, workspace_id, title, content, folder, type, created_at, updated_at, version)
     VALUES (?, ?, ?, ?, ?, ?, 'note', ?, ?, 0)`,
    id,
    projectId,
    workspaceIdForProject(projectId),
    title,
    content,
    normalizedFolder,
    now,
    now,
  );
  notifyLocalWrite();
  return id;
}

/** Create-or-update a note by title within a project. Returns its id. */
export function ensureNote(projectId: string, title: string, content: string, folder = ""): string {
  const existing = findNoteByTitle(projectId, title);
  if (existing) {
    updateNote(existing.id, title, content);
    return existing.id;
  }
  return createNote(projectId, title, content, folder);
}

/** Append text to a note's body. */
export function appendToNote(noteId: string, text: string): boolean {
  const note = getNote(noteId);
  if (!note) return false;
  const next = `${note.content ?? ""}${note.content ? "\n\n" : ""}${text}`;
  updateNote(noteId, note.title, next);
  return true;
}

/** Replace an exact substring in a note's body. Returns false if not found. */
export function patchNote(
  noteId: string,
  oldString: string,
  newString: string,
): { ok: true } | { ok: false; error: string } {
  const note = getNote(noteId);
  if (!note) {
    return {
      ok: false,
      error: `Note not found: no note has id '${noteId}'. The id may be wrong or stale — call search_notes to find the correct note id, then retry. Do not retry with the same id.`,
    };
  }
  if (!note.content || !note.content.includes(oldString)) {
    return {
      ok: false,
      error: `oldString not found in note content — the exact text you provided does not appear in the note, so nothing was changed. Do NOT retry with the same oldString; it will fail again. Call get_note to read the current content, copy the exact text (including whitespace/markdown) you want to replace, then retry. To add new content instead, use append_to_note.`,
    };
  }
  updateNote(noteId, note.title, note.content.replace(oldString, newString));
  return { ok: true };
}

/**
 * Update a note's title/body locally. A plain UPDATE so the capture triggers
 * stage the change into sync_pending; syncNow() drains + publishes it.
 */
export function updateNote(id: string, title: string, content: string): void {
  const now = new Date().toISOString();
  getDb().runSync(
    `UPDATE notes SET title = ?, content = ?, updated_at = ?, version = version + 1
     WHERE id = ?`,
    title,
    content,
    now,
    id,
  );
  notifyLocalWrite();
}

/**
 * Rename a note and rewrite inbound `[[wikilinks]]` in other notes so links stay
 * intact — mirrors the desktop rename_note (minus the .md file write; mobile is
 * SQLite-only). Rejects a title collision within the same project. Returns an
 * error object on failure, or the new title on success.
 */
export function renameNote(id: string, newTitle: string): { error: string } | { title: string } {
  const title = newTitle.trim();
  if (!title) return { error: "newTitle is required" };
  const note = getNote(id);
  if (!note) return { error: "Note not found" };
  if (note.title === title) return { title };

  // Reject a same-project title collision (case-insensitive, live notes only).
  const collision = getDb().getFirstSync<{ id: string }>(
    `SELECT id FROM notes WHERE ${LIVE} AND type='note' AND project_id = ? AND id <> ? AND lower(title) = lower(?) LIMIT 1`,
    note.project_id,
    id,
    title,
  );
  if (collision) return { error: `A note titled "${title}" already exists in this project` };

  const oldLink = `[[${note.title}]]`;
  const newLink = `[[${title}]]`;
  const now = new Date().toISOString();

  // Rewrite wikilinks in every other live note that references the old title.
  const linked = getDb().getAllSync<{ id: string; content: string }>(
    `SELECT id, content FROM notes WHERE ${LIVE} AND id <> ? AND content LIKE ?`,
    id,
    `%${oldLink}%`,
  );
  getDb().withTransactionSync(() => {
    getDb().runSync(
      `UPDATE notes SET title = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
      title,
      now,
      id,
    );
    for (const other of linked) {
      const next = other.content.split(oldLink).join(newLink);
      getDb().runSync(
        `UPDATE notes SET content = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
        next,
        now,
        other.id,
      );
    }
  });
  notifyLocalWrite();
  return { title };
}

/** Move notes to a folder (empty string = project root). Returns the count moved. */
export function moveNotesToFolder(noteIds: string[], folder: string): number {
  if (noteIds.length === 0) return 0;
  const now = new Date().toISOString();
  // Canonicalise so a whitespace/slash-only target collapses to root rather
  // than creating a phantom "unnamed" folder (mirrors createNote).
  const normalizedFolder = normalizeFolderPath(folder);
  const placeholders = noteIds.map(() => "?").join(", ");
  const res = getDb().runSync(
    `UPDATE notes SET folder = ?, updated_at = ?, version = version + 1
     WHERE ${LIVE} AND type='note' AND id IN (${placeholders})`,
    normalizedFolder,
    now,
    ...(noteIds as never[]),
  );
  notifyLocalWrite();
  return res.changes ?? 0;
}

/**
 * Move a note to a different project (and its owning workspace).
 *
 * Mobile is DB-only (no .md files), so this is a plain UPDATE of project_id +
 * workspace_id — no file relocation like the desktop equivalent. Writing both
 * columns matters: notes are scoped by project_id everywhere (lists, search,
 * graph), and the sync engine carries them in the row's full snapshot, so a
 * partial move (project without workspace) would desync. Returns the new
 * project/workspace, or an error if the target project doesn't exist.
 */
export function moveNoteToProject(
  noteId: string,
  targetProjectId: string,
): { error: string } | { projectId: string; workspaceId: string } {
  const note = getNote(noteId);
  if (!note) return { error: "Note not found" };
  const workspaceId = workspaceIdForProject(targetProjectId);
  if (!workspaceId) return { error: "Target project not found" };
  const now = new Date().toISOString();
  getDb().runSync(
    `UPDATE notes SET project_id = ?, workspace_id = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
    targetProjectId,
    workspaceId,
    now,
    noteId,
  );
  notifyLocalWrite();
  return { projectId: targetProjectId, workspaceId };
}

/** Pin or unpin a note. Plain UPDATE so the capture triggers publish it. */
export function pinNote(id: string, pinned: boolean): void {
  const now = new Date().toISOString();
  getDb().runSync(
    `UPDATE notes SET is_pinned = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
    pinned ? 1 : 0,
    now,
    id,
  );
  notifyLocalWrite();
}

// ── Conflict copies ─────────────────────────────────────────────────────────

/** Soft-delete a note (tombstone) so the deletion propagates via sync. */
export function softDeleteNote(id: string): void {
  const now = new Date().toISOString();
  getDb().runSync(
    `UPDATE notes SET deleted_at = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
    now,
    now,
    id,
  );
  notifyLocalWrite();
}
