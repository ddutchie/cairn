/**
 * Mobile DB queries: common.
 *
 * Split out of `mobile/src/db/queries.ts`, which re-exports every domain so
 * existing `@/db/queries` imports keep working.
 */
import { getDb } from "../index";
import type { NoteRow } from "../types";
import { SQL_PROJECT_WORKSPACE_ID } from "@cairn/shared/sql/statements";

/** Client-generated collision-free id (mirrors desktop nanoid(12) scheme). */
const ID_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_";

export function genId(len = 12): string {
  let out = "";
  for (let i = 0; i < len; i++) out += ID_ALPHABET[Math.floor(Math.random() * ID_ALPHABET.length)];
  return out;
}

/** The workspace id for a project (AI writes inherit the project's workspace). */
export function workspaceIdForProject(projectId: string): string {
  const row = getDb().getFirstSync<{ workspace_id: string }>(
    SQL_PROJECT_WORKSPACE_ID,
    projectId,
  );
  return row?.workspace_id ?? "";
}

/** The workspace a person belongs to, or undefined when there is no such live person. */
export function workspaceIdForPerson(personId: string): string | undefined {
  return getDb().getFirstSync<{ workspace_id: string }>(
    "SELECT workspace_id FROM people WHERE id = ? AND deleted_at IS NULL",
    personId,
  )?.workspace_id;
}

export function getNote(id: string): NoteRow | null {
  return (
    getDb().getFirstSync<NoteRow>(
      `SELECT id, project_id, title, content, folder, tag_ids, updated_at, is_pinned FROM notes WHERE id = ?`,
      id,
    ) ?? null
  );
}

