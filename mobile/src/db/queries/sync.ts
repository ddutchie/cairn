/**
 * Mobile DB queries: sync.
 *
 * Split out of `mobile/src/db/queries.ts`, which re-exports every domain so
 * existing `@/db/queries` imports keep working.
 */
import { getDb, getEngine } from "../index";
import { LIVE } from "../sql";
import type { NoteRow } from "../types";
import { notifyLocalWrite } from "@/sync/write-signal";
import { SQL_SYNC_ROW_BASE_NOTE_BODY } from "@cairn/shared/sql/statements";
import { cleanConflictTitle, inspectConflict } from "@cairn/shared/sync/conflict";
import type { RestorableRow, RestoreResult, SyncActivityRow } from "@cairn/shared/sync/engine";
import { getNote } from "./common";
import { softDeleteNote, updateNote } from "./notes";

export interface ConflictCopy {
  /** The conflict-copy row id. */
  id: string;
  /** Clean title (suffix stripped). */
  title: string;
  content: string | null;
  projectId: string;
  folder: string;
  updatedAt: string;
  /** The device that produced the copy. */
  deviceId: string | null;
  /** The id of the original note this conflicts with (may be missing if deleted). */
  originalId: string | null;
  /** The current live original note (null if it was deleted). */
  original: NoteRow | null;
  /** Common-ancestor body (sync_row_base) for a true 3-way merge, if known. */
  baseBody: string | null;
}

/**
 * All conflict-copy notes (body diverged during offline edits and were kept
 * rather than lost). Surfaced in the Conflicts UI for manual resolution.
 */

export function listConflictCopies(): ConflictCopy[] {
  const db = getDb();
  const rows = db.getAllSync<NoteRow>(
    `SELECT id, project_id, title, content, folder, tag_ids, updated_at FROM notes
     WHERE ${LIVE} AND type = 'note' AND id LIKE '%\\_conflict\\_%' ESCAPE '\\'
     ORDER BY updated_at DESC`,
  );
  return rows.map((r) => {
    const info = inspectConflict(r.id, r.title);
    const base = info.originalId
      ? db.getFirstSync<{ base_body: string | null }>(
          SQL_SYNC_ROW_BASE_NOTE_BODY,
          info.originalId,
        )
      : null;
    return {
      id: r.id,
      title: cleanConflictTitle(r.title),
      content: r.content,
      projectId: r.project_id,
      folder: r.folder,
      updatedAt: r.updated_at,
      deviceId: info.deviceId,
      originalId: info.originalId,
      original: info.originalId ? getNote(info.originalId) : null,
      baseBody: base ? base.base_body : null,
    };
  });
}

/** Count of unresolved conflict copies — for the header badge. */

export function conflictCount(): number {
  const row = getDb().getFirstSync<{ c: number }>(
    `SELECT COUNT(*) c FROM notes
     WHERE ${LIVE} AND type = 'note' AND id LIKE '%\\_conflict\\_%' ESCAPE '\\'`,
  );
  return row?.c ?? 0;
}

// ── sync visibility & recovery (plan §4 Phase 4) ─────────────────────────────

/**
 * Notes another device deleted that can genuinely be brought back.
 *
 * Delegates to the shared engine so mobile applies exactly the same rules as
 * desktop — a listed note is always actually restorable (no dead buttons), and
 * the engine excludes tombstone shells, conflict copies, orphans, and deletes
 * this device authored itself.
 */

export function listRestorableNotes(limit = 50): { rows: RestorableRow[]; total: number } {
  return getEngine().listRestorable("notes", limit);
}

/**
 * How many peer-deleted notes are recoverable — for the sync screen row.
 *
 * `listRestorable`'s `total` counts every eligible row (the limit only bounds
 * the returned page), so asking for a single row is enough for the count.
 */

export function restorableCount(): number {
  return getEngine().listRestorable("notes", 1).total;
}

/**
 * Undo a peer's delete for one note.
 *
 * The engine republishes it with proof it observed the delete, so the revival
 * converges instead of being re-deleted on the next exchange. Returns the typed
 * refusal reason when it can't be restored, so the UI can explain rather than
 * silently doing nothing. Mobile has no `.md` file half — this is DB-only.
 */

export function restoreDeletedNote(id: string): RestoreResult {
  const result = getEngine().restoreDeleted("notes", id);
  if (result.restored) notifyLocalWrite();
  return result;
}

/** Recent reconcile decisions (what sync did and why), newest first. */

export function listSyncActivity(limit = 50): SyncActivityRow[] {
  return getEngine().listSyncActivity(limit);
}

/** Peers on an older sync protocol than this build — too old to honour deletes. */

export function stalePeerCount(): number {
  return getEngine().listPeerProtocols().filter((p) => p.behind).length;
}

/** Protocol versions of peers that are behind this build (for the update hint). */

export function stalePeerVersions(): number[] {
  return getEngine().listPeerProtocols().filter((p) => p.behind).map((p) => p.version);
}

/**
 * Resolve a conflict by keeping the CONFLICT-COPY's body: overwrite the
 * original note with the copy's content, then delete the copy. If the original
 * no longer exists, the copy is simply promoted (renamed to its clean title).
 * Plain writes so the capture triggers publish the resolution to peers.
 */

export function resolveConflictKeepCopy(copyId: string): void {
  const copy = getNote(copyId);
  if (!copy) return;
  const info = inspectConflict(copy.id, copy.title);
  const cleanTitle = cleanConflictTitle(copy.title);
  const original = info.originalId ? getNote(info.originalId) : null;

  if (original && !isTombstoned(original.id)) {
    updateNote(original.id, cleanTitle, copy.content ?? "");
    softDeleteNote(copy.id);
  } else {
    // No live original — just strip the conflict suffix so the copy stands in.
    updateNote(copy.id, cleanTitle, copy.content ?? "");
  }
}

/**
 * Resolve a conflict by keeping the ORIGINAL note as-is and discarding the
 * conflict copy (soft delete → tombstone syncs to peers).
 */

export function resolveConflictKeepOriginal(copyId: string): void {
  softDeleteNote(copyId);
}

/**
 * Resolve a conflict by writing a MERGED body onto the original note, then
 * deleting the copy. `mergedContent` is produced by the shared 3-way merge (or
 * the user's manual edit) in the conflict UI. If the original is gone, the copy
 * is promoted with the merged body.
 */

export function resolveConflictKeepMerged(copyId: string, mergedContent: string): void {
  const copy = getNote(copyId);
  if (!copy) return;
  const info = inspectConflict(copy.id, copy.title);
  const cleanTitle = cleanConflictTitle(copy.title);
  const original = info.originalId ? getNote(info.originalId) : null;

  if (original && !isTombstoned(original.id)) {
    updateNote(original.id, cleanTitle, mergedContent);
    softDeleteNote(copy.id);
  } else {
    updateNote(copy.id, cleanTitle, mergedContent);
  }
}

/** Soft-delete a note (tombstone) so the deletion propagates via sync. */

function isTombstoned(id: string): boolean {
  const row = getDb().getFirstSync<{ deleted_at: string | null }>(
    `SELECT deleted_at FROM notes WHERE id = ?`,
    id,
  );
  return !row || row.deleted_at != null;
}


// ── Writing style (synced from desktop) ─────────────────────────────────────
// The single-row user_style table replicates from desktop so mobile chat can
// draft in the user's voice (get_user_writing_style tool). Read-only here —
// desktop is the writer; sync applies inbound puts/deletes.
