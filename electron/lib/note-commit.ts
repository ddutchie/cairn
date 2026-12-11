/**
 * Pairing a note's DB write with its .md write, so a file that can't be written
 * (disk full, permissions) never leaves the two disagreeing.
 *
 * Shared by the app and the MCP server.
 */

import type Database from "better-sqlite3";
import { rewriteInboundWikilinks } from "../db/notes-queries";
import { writeNoteFile, type NoteFileData } from "../host-shared/notes-io";
import { errMsg } from "../host-shared/errors";

type RelinkedNote = ReturnType<typeof rewriteInboundWikilinks>[number];

/**
 * Run a note's DB write and its .md write as one unit. The file is written
 * before the transaction commits, so if it throws, SQLite rolls back the row
 * and everything the write triggered (sync capture, change baselines, FTS,
 * notifications), and the error reaches the caller. Nothing is committed, so
 * there is no compensating update or tombstone for peers to see.
 *
 * Nests as a savepoint inside an outer transaction. Take any watcher lock or
 * suppression before calling.
 */
export function commitWithNoteFile<T>(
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

/**
 * After a rename, rewrite inbound [[wikilinks]], committing each linked note
 * together with its file. One that can't be written keeps its old link in both
 * places and is returned in `failedIds`; the others still go through.
 *
 * Call inside the rename's transaction, after the renamed note's own file has
 * been written: nothing here throws for a file error.
 */
export function relinkWithNoteFiles(
  db: Database.Database,
  workspacePath: string,
  renamedNoteId: string,
  oldTargets: string[],
  newTitle: string,
  toFile: (note: RelinkedNote) => NoteFileData,
): { updated: RelinkedNote[]; failedIds: string[] } {
  const failedIds: string[] = [];
  const updated = rewriteInboundWikilinks(db, renamedNoteId, oldTargets, newTitle, (id, rewrite) => {
    try {
      return commitWithNoteFile(db, workspacePath, rewrite, toFile);
    } catch (e) {
      failedIds.push(id);
      console.warn("[notes] failed to persist relinked note file:", errMsg(e));
      return null;
    }
  });
  return { updated, failedIds };
}
