/**
 * Mobile DB queries: tags.
 *
 * Split out of `mobile/src/db/queries.ts`, which re-exports every domain so
 * existing `@/db/queries` imports keep working.
 */
import { getDb } from "../index";
import { parseIds } from "../row-helpers";
import type { TagRow } from "../types";
import { notifyLocalWrite } from "@/sync/write-signal";
import { getCard } from "./cards";
import { genId, getNote, workspaceIdForProject } from "./common";

/** Resolve an array of tag ids to full tag rows (name + colour), skipping unknowns. */
export function tagsForIds(tagIds: string[]): TagRow[] {
  if (tagIds.length === 0) return [];
  const db = getDb();
  const placeholders = tagIds.map(() => "?").join(",");
  const rows = db.getAllSync<TagRow>(
    `SELECT id, name, color FROM tags WHERE deleted_at IS NULL AND id IN (${placeholders})`,
    ...(tagIds as never[]),
  );
  // Preserve the stored order.
  const byId = new Map(rows.map((r) => [r.id, r]));
  return tagIds.map((id) => byId.get(id)).filter((r): r is TagRow => !!r);
}

/** Tags attached to a note, resolved from its tag_ids JSON. */
export function tagsForNote(note: { tag_ids: string }): TagRow[] {
  return tagsForIds(parseIds(note.tag_ids));
}

/** Tags attached to a card, resolved from its tag_ids JSON. */
export function tagsForCard(card: { tag_ids: string }): TagRow[] {
  return tagsForIds(parseIds(card.tag_ids));
}

/** Distinct tags used across a set of notes, for a project's filter chip row. */
export function tagsForNotes(notes: { tag_ids: string }[]): TagRow[] {
  const seen = new Set<string>();
  for (const n of notes) for (const id of parseIds(n.tag_ids)) seen.add(id);
  return tagsForIds([...seen]);
}

/**
 * Batch-resolve tags for a whole list of rows in a SINGLE query, returning a
 * `Map<rowId, TagRow[]>` that preserves each row's stored tag order.
 *
 * This replaces the per-row `tagsForNote()`/`tagsForCard()` calls that fired one
 * `SELECT … IN` per list item on the JS thread (an N+1 that stalled note-list /
 * board / calendar renders). Call it once per list (memoised on the rows) and
 * look each row up by id when rendering.
 */
export function tagsByRow<T extends { id: string; tag_ids: string }>(
  rows: T[],
): Map<string, TagRow[]> {
  const result = new Map<string, TagRow[]>();
  if (rows.length === 0) return result;

  // Collect every distinct tag id across all rows, then resolve them at once.
  const perRow = new Map<string, string[]>();
  const all = new Set<string>();
  for (const r of rows) {
    const ids = parseIds(r.tag_ids);
    perRow.set(r.id, ids);
    for (const id of ids) all.add(id);
  }
  if (all.size === 0) {
    for (const r of rows) result.set(r.id, []);
    return result;
  }

  const byId = new Map(tagsForIds([...all]).map((tag) => [tag.id, tag]));
  for (const r of rows) {
    const ids = perRow.get(r.id) ?? [];
    result.set(
      r.id,
      ids.map((id) => byId.get(id)).filter((tag): tag is TagRow => !!tag),
    );
  }
  return result;
}

/** Parse a note/card tag_ids JSON column to an id array (exported for filters). */
export function noteTagIds(note: { tag_ids: string }): string[] {
  return parseIds(note.tag_ids);
}

/** All workspace tags, alphabetical — the source list for a tag picker. */
export function listAllTags(): TagRow[] {
  return getDb().getAllSync<TagRow>(
    "SELECT id, name, color FROM tags WHERE deleted_at IS NULL ORDER BY name",
  );
}

/** Tags with how many live notes and tasks use each, alphabetical (the Settings, Tags list). */
export function listTagsWithUsage(): (TagRow & { uses: number })[] {
  const db = getDb();
  const tags = listAllTags();
  const counts = new Map<string, number>();
  const rows = [
    ...db.getAllSync<{ tag_ids: string }>("SELECT tag_ids FROM notes WHERE deleted_at IS NULL AND tag_ids != '[]'"),
    ...db.getAllSync<{ tag_ids: string }>("SELECT tag_ids FROM task_cards WHERE deleted_at IS NULL AND tag_ids != '[]'"),
  ];
  for (const r of rows) for (const id of parseIds(r.tag_ids)) counts.set(id, (counts.get(id) ?? 0) + 1);
  return tags.map((t) => ({ ...t, uses: counts.get(t.id) ?? 0 }));
}

/** Rename and/or recolour a tag. A plain UPDATE, so the capture triggers stage it for sync. */
export function updateTag(id: string, patch: { name?: string; color?: string }): void {
  const name = patch.name?.trim();
  getDb().runSync(
    "UPDATE tags SET name = COALESCE(?, name), color = COALESCE(?, color), updated_at = ? WHERE id = ?",
    name || null,
    patch.color ?? null,
    new Date().toISOString(),
    id,
  );
  notifyLocalWrite();
}

/** Soft-delete a tag. Notes and tasks keep the stale id, which every reader skips (`tagsForIds`). */
export function softDeleteTag(id: string): void {
  const now = new Date().toISOString();
  getDb().runSync("UPDATE tags SET deleted_at = ?, updated_at = ? WHERE id = ?", now, now, id);
  notifyLocalWrite();
}

/**
 * Write a note's tag set. Stored as a JSON id array (matching desktop's
 * tag_ids). Plain UPDATE so the capture triggers stage it for sync.
 */
export function setNoteTags(noteId: string, tagIds: string[]): void {
  getDb().runSync(
    `UPDATE notes SET tag_ids = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
    JSON.stringify(tagIds),
    new Date().toISOString(),
    noteId,
  );
  notifyLocalWrite();
}

/** Write a card's tag set (JSON id array). Plain UPDATE → staged for sync. */
export function setCardTags(cardId: string, tagIds: string[]): void {
  getDb().runSync(
    `UPDATE task_cards SET tag_ids = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
    JSON.stringify(tagIds),
    new Date().toISOString(),
    cardId,
  );
  notifyLocalWrite();
}

/**
 * Resolve tag NAMES to ids within a workspace, creating any that don't exist
 * (mirrors desktop `resolveTagNames`). Case-insensitive match on name.
 */
export function resolveTagNames(workspaceId: string, tagNames: string[]): string[] {
  const db = getDb();
  const ids: string[] = [];
  for (const raw of tagNames) {
    const name = (raw ?? "").trim();
    if (!name) continue;
    const existing = db.getFirstSync<{ id: string }>(
      "SELECT id FROM tags WHERE workspace_id = ? AND LOWER(name) = ? AND deleted_at IS NULL",
      workspaceId,
      name.toLowerCase(),
    );
    if (existing) {
      ids.push(existing.id);
    } else {
      const id = genId();
      const now = new Date().toISOString();
      db.runSync(
        "INSERT INTO tags (id, workspace_id, name, color, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        id, workspaceId, name, "#6366f1", now, now,
      );
      ids.push(id);
    }
  }
  notifyLocalWrite();
  return ids;
}

type TagMode = "add" | "remove" | "set";

/**
 * Resolve tag NAMES to ids WITHOUT creating missing ones — used for `remove`,
 * where a name that doesn't exist should be a no-op rather than creating (then
 * removing) a tag.
 */
function resolveExistingTagNames(workspaceId: string, tagNames: string[]): string[] {
  const db = getDb();
  const ids: string[] = [];
  for (const raw of tagNames) {
    const name = (raw ?? "").trim();
    if (!name) continue;
    const row = db.getFirstSync<{ id: string }>(
      "SELECT id FROM tags WHERE workspace_id = ? AND LOWER(name) = ? AND deleted_at IS NULL",
      workspaceId, name.toLowerCase(),
    );
    if (row) ids.push(row.id);
  }
  return ids;
}

function mergeTagIds(current: string[], resolved: string[], mode: TagMode): string[] {
  if (mode === "remove") return current.filter((id) => !resolved.includes(id));
  if (mode === "set") return Array.from(new Set(resolved));
  return Array.from(new Set([...current, ...resolved])); // add
}

/**
 * Apply tags by NAME to an existing note. Returns the resulting tag ids, or an
 * error object if the note is missing. `add`/`set` create missing tags; `remove`
 * only matches existing ones.
 */
export function tagNote(noteId: string, tagNames: string[], mode: TagMode = "add"): { error: string } | { id: string; tagIds: string[] } {
  const note = getNote(noteId);
  if (!note) return { error: "Note not found" };
  const wsId = workspaceIdForProject(note.project_id);
  const resolved = mode === "remove"
    ? resolveExistingTagNames(wsId, tagNames)
    : resolveTagNames(wsId, tagNames);
  const next = mergeTagIds(parseIds(note.tag_ids), resolved, mode);
  setNoteTags(noteId, next);
  return { id: noteId, tagIds: next };
}

/** Apply tags by NAME to an existing task card. */
export function tagTask(cardId: string, tagNames: string[], mode: TagMode = "add"): { error: string } | { id: string; tagIds: string[] } {
  const card = getCard(cardId);
  if (!card) return { error: "Task not found" };
  const wsId = workspaceIdForProject(card.project_id);
  const resolved = mode === "remove"
    ? resolveExistingTagNames(wsId, tagNames)
    : resolveTagNames(wsId, tagNames);
  const next = mergeTagIds(parseIds(card.tag_ids), resolved, mode);
  setCardTags(cardId, next);
  return { id: cardId, tagIds: next };
}

