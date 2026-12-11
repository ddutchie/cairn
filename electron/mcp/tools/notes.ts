/* eslint-disable @typescript-eslint/no-explicit-any */
import Database from "better-sqlite3";
import path from "path";
import * as q from "../../db/queries";
import { newId } from "../../db/utils";
import { normalizeNoteTitle } from "../../host-shared/text-utils";
import { searchNotesSql } from "./sql-reads";
import { dedupeFoldersCaseInsensitive, normalizeFolderPath } from "../../../shared/notes/folder-tree";
import { instantiateTemplate, defaultTitleFromTemplate, templateDisplayName, orderTemplatesForProject } from "../../../shared/notes/templates";
import {
  Snapshot,
  insertNotification,
  lockNote,
  unlockNote,
  getNoteVersion,
  writeNoteFile,
  deleteNoteFile,
  findNoteFilePath,
  resolveTagNames
} from "../db";
import type { NoteFileData } from "../../host-shared/notes-io";
import { traceTool } from "../../lib/tool-trace";

/**
 * Accidental-clobber guard thresholds for ensure_note updates.
 *
 * The guard only fires when BOTH conditions hold, so it never blocks routine
 * edits — only the pathological "a truncated tiny payload lands on a large
 * existing document" case that motivated it.
 *   - CLOBBER_GUARD_MIN_EXISTING: existing note must be at least this many chars
 *     to be considered "substantial" and worth protecting.
 *   - CLOBBER_GUARD_SHRINK_RATIO: new content must be below this fraction of the
 *     old length to count as a "drastic" shrink.
 * A caller that genuinely wants a big shrink passes overwrite:true.
 */
export const CLOBBER_GUARD_MIN_EXISTING = 200;
export const CLOBBER_GUARD_SHRINK_RATIO = 0.2;

/**
 * Run a note's DB write and its .md write as one unit. The file is written
 * before the transaction commits, so if it throws, SQLite rolls back the row
 * and everything the write triggered (sync capture, change baselines, FTS,
 * notifications), and the error reaches the caller. Nothing is committed, so
 * there is no compensating update or tombstone for peers to see.
 *
 * Nests as a savepoint inside an outer transaction. Take lockNote() before
 * calling, so the file watcher (another process) can see the lock.
 */
function commitWithNoteFile<T>(
  db: Database.Database,
  workspacePath: string,
  write: () => T,
  toFile: (written: T) => NoteFileData,
): T {
  // IMMEDIATE: take the write lock up front, so we can't touch the file and
  // then fail to upgrade a read transaction.
  return db.transaction(() => {
    const written = write();
    writeNoteFile(workspacePath, toFile(written));
    return written;
  }).immediate();
}

export function get_note(db: Database.Database, _snap: Snapshot, args: Record<string, any>) {
  const note = q.getNoteById(db, args.noteId as string);
  if (!note) return { error: "Note not found" };
  return {
    id: note.id,
    title: note.title,
    content: note.content,
    projectId: note.projectId,
    folder: (note.folder as string) ?? "",
    isPinned: note.isPinned,
    // `linkedNoteIds` / `linkedCardIds` are part of the documented get_note
    // contract — always emitted, even when empty.
    linkedNoteIds: note.linkedNoteIds,
    linkedCardIds: note.linkedCardIds,
    updatedAt: note.updatedAt,
    version: getNoteVersion(db, note.id) ?? 0,
  };
}

export function search_notes(db: Database.Database, _snap: Snapshot, args: Record<string, any>) {
  return searchNotesSql(db, args);
}

/** Templates are shared across a workspace: the project's own first, then the rest. */
function workspaceTemplates(snap: Snapshot, projectId: string) {
  const project = snap.projects.find((p) => p.id === projectId);
  if (!project) return null;
  const projectIds = new Set(snap.projects.filter((p) => p.workspaceId === project.workspaceId && !p.archivedAt).map((p) => p.id));
  const all = snap.notes.filter((n) => projectIds.has(n.projectId) && !n.archivedAt && n.type === "template");
  return orderTemplatesForProject(all as Array<(typeof all)[number] & { title: string }>, projectId);
}

export function list_templates(db: Database.Database, snap: Snapshot, args: Record<string, any>) {
  const { projectId } = args;
  const templates = workspaceTemplates(snap, projectId);
  if (!templates) return { error: "Project not found" };
  const names = new Map(snap.projects.map((p) => [p.id, p.name]));
  return templates.map((n) => ({
    id: n.id,
    name: templateDisplayName(n.title),
    ...(n.projectId !== projectId ? { fromProject: names.get(n.projectId) } : {}),
    preview: ((n.content as string) ?? "").slice(0, 200),
  }));
}

export function instantiate_template(db: Database.Database, snap: Snapshot, workspacePath: string, args: Record<string, any>) {
  const { projectId, templateId, templateName, folder } = args;
  const project = snap.projects.find((p) => p.id === projectId);
  if (!project) return { error: "Project not found" };

  const templates = workspaceTemplates(snap, projectId) ?? [];
  if (templates.length === 0) return { error: "This workspace has no templates. Create one first (save a note as a template)." };

  const stripPrefix = templateDisplayName;
  let template = templateId
    ? templates.find((t) => t.id === templateId)
    : undefined;
  if (!template && typeof templateName === "string") {
    const want = templateName.trim().toLowerCase();
    template = templates.find((t) => stripPrefix(t.title as string).toLowerCase() === want)
      ?? templates.find((t) => stripPrefix(t.title as string).toLowerCase().includes(want));
  }
  if (!template) {
    return {
      error: "Template not found. Available templates: " + templates.map((t) => stripPrefix(t.title as string)).join(", "),
    };
  }

  const now = new Date();
  const baseName = stripPrefix(template.title as string);
  const title = (typeof args.title === "string" && args.title.trim())
    ? args.title.trim()
    : defaultTitleFromTemplate(baseName, { now });
  const content = instantiateTemplate((template.content as string) ?? "", { title, now });
  const newFolder = normalizeFolderPath(folder);
  const noteId = newId();

  lockNote(db, noteId);
  try {
    const note = commitWithNoteFile(db, workspacePath, () => {
      const n = q.createNote(db, {
        id: noteId,
        projectId: projectId as string,
        workspaceId: project.workspaceId as string,
        title,
        content,
        tagIds: (template.tagIds as string[]) ?? [],
        folder: newFolder,
        type: "note",
      });
      insertNotification(db, "create_note", "Note created", `"${title}" created from template "${baseName}"`, { type: "note", id: noteId });
      return n;
    }, (n) => ({
      id: noteId, projectId, workspaceId: project.workspaceId, title, content,
      tagIds: (template.tagIds as string[]) ?? [], linkedNoteIds: [], linkedCardIds: [],
      isPinned: false, folder: newFolder, createdAt: n.createdAt, updatedAt: n.updatedAt,
      projectName: project.name,
    }));
    return { id: noteId, title, folder: newFolder, fromTemplate: baseName, action: "created", createdAt: note.createdAt };
  } finally {
    unlockNote(db, noteId);
  }
}

export function ensure_note(db: Database.Database, snap: Snapshot, workspacePath: string, args: Record<string, any>) {
  // Idempotent: finds a note by title+projectId and updates it, or creates it.
  // Prevents duplicate notes when agents re-run (e.g. syncing a README).
  const { projectId, title, content, tagIds: ensureTagIds, tagNames, isPinned: ensureIsPinned, overwrite } = args;

  // ── Required-field validation ──────────────────────────────────────────────
  // A fragmented / re-escaped tool-call payload can arrive with required fields
  // missing or garbled. Fail loud with a structured, machine-actionable error so
  // the model retries correctly — never silently no-op on a half-formed call.
  if (typeof projectId !== "string" || projectId.trim() === "") {
    return { error: "missing_required_field", field: "projectId", message: "ensure_note requires a non-empty 'projectId'. The arguments may have been truncated — re-issue the call with all fields.", received_keys: Object.keys(args) };
  }
  if (typeof title !== "string" || title.trim() === "") {
    return { error: "missing_required_field", field: "title", message: "ensure_note requires a non-empty 'title'. The arguments may have been truncated — re-issue the call with all fields.", received_keys: Object.keys(args) };
  }
  if (content !== undefined && typeof content !== "string") {
    return { error: "invalid_field", field: "content", message: "'content' must be a string when provided. Omit it entirely to preserve existing content on update.", received_keys: Object.keys(args) };
  }

  const project = snap.projects.find((p) => p.id === projectId);
  if (!project) return { error: "Project not found" };
  const resolvedFromNameIds = resolveTagNames(db, project.workspaceId, tagNames);
  let ensureResolvedTagIds = Array.isArray(ensureTagIds) ? ensureTagIds as string[] : undefined;
  if (resolvedFromNameIds.length > 0) {
    ensureResolvedTagIds = Array.from(new Set([...(ensureResolvedTagIds ?? []), ...resolvedFromNameIds]));
  }
  const ensureResolvedIsPinned = typeof ensureIsPinned === "boolean" ? ensureIsPinned : undefined;
  // Canonicalise the folder so a whitespace/slash-only value can't file the
  // note under a phantom "unnamed" folder. `undefined` means "leave folder
  // unchanged on update"; an empty string means the project root.
  const ensureFolder = typeof args.folder === "string" ? normalizeFolderPath(args.folder) : undefined;

  // Authoritative existence check against the LIVE DB (not the pre-call
  // snapshot). Two ensure_note calls for the same title can arrive in one agent
  // turn (engine runs a turn's tools concurrently); a snapshot taken
  // before either committed would make both create a duplicate. better-sqlite3
  // is synchronous, so this lookup + the create/update below happen with no
  // interleaving as long as they aren't separated by an await — which they are
  // not. The create path additionally re-checks inside its transaction.
  const existing = q.findLiveNoteByTitle(db, projectId as string, title as string);
  traceTool("lookup", {
    toolName: "ensure_note",
    requestedTitle: typeof title === "string" ? title : "",
    matchedId: existing?.id ?? "none",
  });
  const ensureNoteId = existing?.id ?? newId();

  // ── Accidental-clobber guard ───────────────────────────────────────────────
  // A truncated/fragmented payload can arrive as a tiny content string (e.g.
  // "wip") aimed at a title that already holds a large document. Silently
  // overwriting it would destroy the doc. Refuse the write when new content is
  // BOTH much shorter than existing AND the existing note was substantial —
  // unless the caller explicitly opts in with overwrite:true. This targets the
  // pathological "tiny blob clobbers big note" case without blocking normal
  // edits, condensing, or clearing a small note.
  if (existing && content !== undefined && overwrite !== true) {
    const oldLen = ((existing.content as string) ?? "").length;
    const newLen = (content as string).length;
    if (oldLen >= CLOBBER_GUARD_MIN_EXISTING && newLen < oldLen * CLOBBER_GUARD_SHRINK_RATIO) {
      return {
        error: "possible_accidental_overwrite",
        message: `Refusing to shrink note "${title}" from ${oldLen} to ${newLen} characters. This often means the content arrived truncated. If the shrink is intentional, retry with overwrite:true. To add content instead of replacing, use append_to_note; to edit a section, use patch_note.`,
        existing_length: oldLen,
        new_length: newLen,
        note_id: existing.id,
      };
    }
  }

  lockNote(db, ensureNoteId);
  try {
    if (existing) {
      const updatedNote = commitWithNoteFile(db, workspacePath, () => {
        const u = q.updateNote(db, existing.id, {
          ...(content !== undefined ? { content } : {}),
          ...(ensureResolvedTagIds ? { tagIds: ensureResolvedTagIds } : {}),
          ...(ensureResolvedIsPinned !== undefined ? { isPinned: ensureResolvedIsPinned } : {}),
          ...(ensureFolder !== undefined ? { folder: ensureFolder } : {}),
        });
        insertNotification(db, "update_note", "Note updated", `"${title}" was updated (ensure_note)`, { type: "note", id: existing.id });
        return u;
      }, (u) => ({
        id: existing.id, projectId, workspaceId: existing.workspaceId as string,
        title: existing.title as string, content: u.content,
        tagIds: u.tagIds as string[], linkedNoteIds: u.linkedNoteIds as string[],
        linkedCardIds: u.linkedCardIds as string[], isPinned: u.isPinned as boolean,
        folder: u.folder as string,
        createdAt: existing.createdAt as string, updatedAt: u.updatedAt as string,
        archivedAt: existing.archivedAt as string | undefined,
        projectName: project.name,
      }));
      return { id: existing.id, title, folder: updatedNote.folder, action: "updated", updatedAt: updatedNote.updatedAt };
    } else {
      const newTagIds = ensureResolvedTagIds ?? [];
      const newIsPinned = ensureResolvedIsPinned ?? false;
      const newFolder = ensureFolder ?? "";
      const markdown = (content as string | undefined) ?? "";
      // action carries what the transaction actually did: a racing call that
      // created the row first turns this into an in-transaction update.
      let raceUpdate = false;
      const note = commitWithNoteFile(db, workspacePath, () => {
        // Re-check inside the transaction: if a concurrent ensure_note committed
        // the same-title note between our lookup and here, adopt it (update)
        // instead of inserting a duplicate. Atomic because better-sqlite3 runs
        // the whole transaction synchronously.
        const raced = q.findLiveNoteByTitle(db, projectId as string, title as string);
        if (raced) {
          raceUpdate = true;
          return q.updateNote(db, raced.id, {
            ...(content !== undefined ? { content: markdown } : {}),
            ...(ensureResolvedTagIds ? { tagIds: ensureResolvedTagIds } : {}),
            ...(ensureResolvedIsPinned !== undefined ? { isPinned: ensureResolvedIsPinned } : {}),
            ...(ensureFolder !== undefined ? { folder: ensureFolder } : {}),
          });
        }
        const n = q.createNote(db, {
          id: ensureNoteId,
          projectId: projectId as string,
          workspaceId: project.workspaceId as string,
          title: title as string,
          content: markdown,
          tagIds: newTagIds,
          isPinned: newIsPinned,
          folder: newFolder,
          type: "note",
        });
        insertNotification(db, "create_note", "Note created", `"${title}" added to ${project.name}${newFolder ? ` (${newFolder})` : ""} (ensure_note)`, { type: "note", id: n.id });
        return n;
      }, (n) => ({
        id: n.id, projectId, workspaceId: project.workspaceId, title: n.title as string, content: n.content as string,
        tagIds: n.tagIds as string[], linkedNoteIds: n.linkedNoteIds as string[], linkedCardIds: n.linkedCardIds as string[], isPinned: n.isPinned as boolean,
        folder: n.folder as string, createdAt: n.createdAt as string, updatedAt: n.updatedAt as string, projectName: project.name,
      }));
      return { id: note.id, title, folder: note.folder, action: raceUpdate ? "updated" : "created", createdAt: note.createdAt };
    }
  } finally {
    unlockNote(db, ensureNoteId);
  }
}

export function append_to_note(db: Database.Database, snap: Snapshot, workspacePath: string, args: Record<string, any>) {
  const { noteId, content: appendContent, separator = "\n\n" } = args;
  const note = snap.notes.find((n) => n.id === noteId);
  if (!note) return { error: "Note not found" };
  const existingContent = (note.content as string) ?? "";
  const newContent = existingContent
    ? existingContent + (separator as string) + (appendContent as string)
    : (appendContent as string);
  lockNote(db, noteId as string);
  try {
    const proj = snap.projects.find((p) => p.id === note.projectId);
    const updated = commitWithNoteFile(db, workspacePath, () => {
      q.updateNote(db, noteId as string, {
        content: newContent,
      });
      insertNotification(db, "update_note", "Note updated", `Content appended to "${note.title}"`, { type: "note", id: note.id });
      return q.getNoteById(db, noteId as string);
    }, (u) => ({
      id: noteId as string, projectId: note.projectId as string, workspaceId: note.workspaceId as string,
      title: note.title as string, content: newContent,
      tagIds: note.tagIds as string[], linkedNoteIds: note.linkedNoteIds as string[],
      linkedCardIds: note.linkedCardIds as string[], isPinned: note.isPinned as boolean,
      createdAt: note.createdAt as string, updatedAt: u?.updatedAt ?? new Date().toISOString(),
      archivedAt: note.archivedAt as string | undefined,
      projectName: proj?.name ?? note.projectId as string,
      folder: (note.folder as string) ?? "",
    }));
    return { id: noteId, title: note.title, updatedAt: updated?.updatedAt, newLength: newContent.length };
  } finally {
    unlockNote(db, noteId as string);
  }
}

export function patch_note(db: Database.Database, snap: Snapshot, workspacePath: string, args: Record<string, any>) {
  const { noteId, oldString, newString: replacement, replaceAll: all = false } = args as {
    noteId: string; oldString: string; newString: string; replaceAll?: boolean;
  };
  const note = snap.notes.find((n) => n.id === noteId);
  if (!note) return { error: `Note not found: no note has id '${noteId}'. The id may be wrong or stale — call search_notes to find the correct note id, then retry. Do not retry with the same id.` };
  const existing = (note.content as string) ?? "";
  const count = existing.split(oldString).length - 1;
  if (count === 0) return { error: `oldString not found in note content — the exact text you provided does not appear in the note, so nothing was changed. Do NOT retry with the same oldString; it will fail again. Call get_note to read the current content, copy the exact text (including whitespace/markdown) you want to replace, then retry. To add new content instead, use append_to_note.` };
  if (count > 1 && !all) return { error: `oldString matches ${count} times — set replaceAll: true to replace every occurrence, or add more surrounding context to oldString so it matches exactly one location. Do not retry the same oldString without one of these changes.` };
  const newContent = all ? existing.split(oldString).join(replacement) : existing.replace(oldString, replacement);
  lockNote(db, noteId);
  try {
    const proj = snap.projects.find((p) => p.id === note.projectId);
    const updated = commitWithNoteFile(db, workspacePath, () => {
      q.updateNote(db, noteId, {
        content: newContent,
      });
      insertNotification(db, "update_note", "Note updated", `Patch applied to "${note.title}"`, { type: "note", id: note.id });
      return q.getNoteById(db, noteId);
    }, (u) => ({
      id: noteId, projectId: note.projectId as string, workspaceId: note.workspaceId as string,
      title: note.title as string, content: newContent,
      tagIds: note.tagIds as string[], linkedNoteIds: note.linkedNoteIds as string[],
      linkedCardIds: note.linkedCardIds as string[], isPinned: note.isPinned as boolean,
      createdAt: note.createdAt as string, updatedAt: u?.updatedAt ?? new Date().toISOString(),
      archivedAt: note.archivedAt as string | undefined,
      projectName: proj?.name ?? note.projectId as string,
      folder: (note.folder as string) ?? "",
    }));
    return { id: noteId, title: note.title, updatedAt: updated?.updatedAt, replacements: all ? count : 1 };
  } finally {
    unlockNote(db, noteId);
  }
}

export function delete_note(db: Database.Database, snap: Snapshot, workspacePath: string, args: Record<string, any>) {
  const note = snap.notes.find((n) => n.id === args.noteId);
  if (!note) return { error: "Note not found" };
  const delProj = snap.projects.find((pr) => pr.id === note.projectId);
  q.deleteNote(db, args.noteId as string);
  deleteNoteFile(workspacePath, delProj?.name ?? note.projectId as string, args.noteId as string);
  // Keep the knowledge graph + embeddings clean (mirrors db:note:delete IPC).
  try {
    db.prepare("DELETE FROM relationship_cache WHERE source_id = ? OR target_id = ?").run(args.noteId, args.noteId);
  } catch { /* best-effort */ }
  try {
    q.deleteNoteEmbedding(db, args.noteId as string);
  } catch { /* best-effort */ }
  insertNotification(db, "delete_note", "Note deleted", `"${note.title}" was deleted`);
  return { deleted: true, id: args.noteId, title: note.title };
}

export function rename_note(db: Database.Database, snap: Snapshot, workspacePath: string, args: Record<string, any>) {
  const { noteId, newTitle } = args;
  if (!newTitle || typeof newTitle !== "string") return { error: "newTitle is required and must be a string" };
  const note = snap.notes.find((n) => n.id === noteId);
  if (!note) return { error: "Note not found" };
  const project = snap.projects.find((p) => p.id === note.projectId);

  // Reject title collisions within the same project before updating.
  const normalizedNew = normalizeNoteTitle(newTitle);
  const collision = snap.notes.some(
    (n) => n.id !== noteId && !n.archivedAt && n.projectId === note.projectId && normalizeNoteTitle(n.title as string) === normalizedNew
  );
  if (collision) return { error: `A note with the title "${newTitle}" already exists in this project` };

  // Rewrite the renamed note's title AND all inbound [[wikilinks]] in other
  // notes atomically. rewriteInboundWikilinks is the shared source of truth
  // (also used by the desktop db:note:update handler) and returns the affected
  // note rows so we can persist their .md files below.
  //
  // Old targets = the current title AND the note's on-disk filename stem. An
  // adopted vault note is often linked by FILENAME ([[EP]]) rather than its
  // frontmatter title, so both must be rewritten. Resolve the filename before
  // the transaction (it relocates the file).
  const existingFp = findNoteFilePath(workspacePath, project?.name ?? note.projectId as string, note.id as string);
  const filenameStem = existingFp ? path.basename(existingFp, ".md") : null;
  const oldTargets = [note.title as string, ...(filenameStem ? [filenameStem] : [])];

  // The renamed note's file is written first: if that fails, the whole rename
  // (title and inbound links) rolls back. Each linked note then commits with its
  // own file, so one that can't be written keeps its old link in both places
  // without aborting the rename.
  //
  // Lock the renamed note across the file write: the title change relocates its
  // .md (new slug path), so writeNoteFile unlinks the old path. Without the
  // lock, the file watcher would see that unlink, find no matching suppression,
  // and delete the row — destroying the note we just renamed.
  const failedRelinkIds: string[] = [];
  let updatedNote: ReturnType<typeof q.updateNote> | undefined;
  lockNote(db, noteId as string);
  try {
    db.transaction(() => {
      // renameFile:true — this is an explicit rename, so the .md filename is
      // re-derived from the new title (inbound wikilinks are rewritten below).
      // This is the ONE writer that intentionally renames files.
      updatedNote = commitWithNoteFile(db, workspacePath, () => q.updateNote(db, noteId, { title: newTitle }), (u) => ({
        id: note.id,
        projectId: note.projectId,
        workspaceId: note.workspaceId as string,
        title: newTitle,
        content: u.content,
        tagIds: note.tagIds as string[],
        linkedNoteIds: note.linkedNoteIds as string[],
        linkedCardIds: note.linkedCardIds as string[],
        isPinned: note.isPinned as boolean,
        folder: (note.folder as string) ?? "",
        createdAt: note.createdAt as string,
        updatedAt: u.updatedAt as string,
        archivedAt: note.archivedAt as string | undefined,
        projectName: project?.name ?? note.projectId as string,
        renameFile: true,
      }));

      q.rewriteInboundWikilinks(db, noteId as string, oldTargets, newTitle, (otherId, rewrite) => {
        try {
          return commitWithNoteFile(db, workspacePath, rewrite, (other) => ({
            id: other.id,
            projectId: other.projectId,
            workspaceId: other.workspaceId as string,
            title: other.title as string,
            content: other.content,
            tagIds: other.tagIds as string[],
            linkedNoteIds: other.linkedNoteIds as string[],
            linkedCardIds: other.linkedCardIds as string[],
            isPinned: other.isPinned as boolean,
            folder: (other.folder as string) ?? "",
            createdAt: other.createdAt as string,
            updatedAt: other.updatedAt as string,
            archivedAt: other.archivedAt as string | undefined,
            projectName: snap.projects.find((p) => p.id === other.projectId)?.name ?? other.projectId as string,
          }));
        } catch (e) {
          failedRelinkIds.push(otherId);
          console.warn("[rename_note] failed to persist relinked note file:", e instanceof Error ? e.message : e);
          return null;
        }
      });
    }).immediate();
  } finally {
    unlockNote(db, noteId as string);
  }

  insertNotification(db, "update_note", "Note renamed", `"${note.title}" renamed to "${newTitle}"`, { type: "note", id: note.id });
  return {
    id: note.id,
    title: newTitle,
    action: "renamed",
    updatedAt: updatedNote?.updatedAt,
    // Surface partial failure: the rename is committed, but these linked notes'
    // .md files could not be rewritten, so they still link to the old title.
    ...(failedRelinkIds.length > 0
      ? {
          partialWarning: `Renamed, but ${failedRelinkIds.length} linked note(s) could not be updated and still use the old title: ${failedRelinkIds.join(", ")}`,
          failedRelinkIds,
        }
      : {}),
  };
}

export function bulk_move_notes(db: Database.Database, snap: Snapshot, workspacePath: string, args: Record<string, any>) {
  const { noteIds, folder } = args;
  if (!Array.isArray(noteIds) || noteIds.length === 0) return { error: "noteIds must be a non-empty array" };
  // Canonicalise the target: trim, drop empty/whitespace segments, collapse
  // stray slashes — so a note can never be filed under a phantom "unnamed"
  // folder. An empty result means the project root.
  const targetFolder = normalizeFolderPath(folder);
  const results: Array<{ id: string; ok: boolean; error?: string }> = [];

  for (const noteId of noteIds) {
    const note = snap.notes.find((n) => n.id === noteId);
    if (!note) {
      results.push({ id: noteId, ok: false, error: "Note not found" });
      continue;
    }
    lockNote(db, noteId);
    try {
      const project = snap.projects.find((p) => p.id === note.projectId);
      // Use moveNoteFolder (direct SET) rather than updateNote (COALESCE) so a
      // move to root (folder="") is never silently ignored — matching the
      // desktop db:note:moveToFolder handler.
      commitWithNoteFile(db, workspacePath, () => q.moveNoteFolder(db, noteId, targetFolder), (updatedNote) => ({
        id: note.id,
        projectId: note.projectId,
        workspaceId: note.workspaceId as string,
        title: note.title as string,
        content: note.content as string,
        tagIds: note.tagIds as string[],
        linkedNoteIds: note.linkedNoteIds as string[],
        linkedCardIds: note.linkedCardIds as string[],
        isPinned: note.isPinned as boolean,
        folder: targetFolder,
        createdAt: note.createdAt as string,
        updatedAt: updatedNote.updatedAt as string,
        archivedAt: note.archivedAt as string | undefined,
        projectName: project?.name ?? note.projectId as string,
      }));
      results.push({ id: noteId, ok: true });
    } finally {
      unlockNote(db, noteId);
    }
  }

  const moved = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok);
  if (moved > 0) {
    insertNotification(db, "bulk_move_notes", "Notes moved", `${moved} note${moved === 1 ? "" : "s"} moved to "${targetFolder || "root"}"`);
  }
  return { moved, failed, folder: targetFolder };
}

export function list_folders(db: Database.Database, snap: Snapshot, args: Record<string, any>) {
  const { projectId } = args;
  const project = snap.projects.find((p) => p.id === projectId);
  if (!project) return { error: "Project not found" };

  const rows = db.prepare("SELECT DISTINCT folder FROM notes WHERE project_id = ? AND archived_at IS NULL").all(projectId) as Array<{ folder: string }>;
  // Case-insensitive dedupe (first-seen casing wins) so the AI sees "Mobile"
  // and "mobile" as one folder — mirrors the notes-tree grouping.
  const folders = dedupeFoldersCaseInsensitive(rows.map((r) => r.folder));
  return { projectId, folders };
}
