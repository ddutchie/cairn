/**
 * Matches the titles a pixel game cleared back to task cards. A pure leaf query
 * (only getDb). The games shorten and clean titles in different ways, so each
 * card is known by both its raw title and its arcade title.
 */

import { cleanArcadeTitle } from "@cairn/shared/arcade/pixel/arcade-data";
import { matchCleared, type ClearedTask } from "@cairn/shared/arcade/pixel/results";
import { getDb } from "./index";
import { LIVE } from "./sql";

export function listClearedTasks(titles: readonly string[]): ClearedTask[] {
  const rows = getDb().getAllSync<{ id: string; title: string }>(
    `SELECT id, title FROM task_cards WHERE ${LIVE} AND archived_at IS NULL ORDER BY updated_at DESC`,
  );
  const ids = new Map<string, string>();
  for (const row of rows) {
    for (const key of [row.title, row.title.trim(), cleanArcadeTitle(row.title)]) if (!ids.has(key)) ids.set(key, row.id);
  }
  return matchCleared(titles, ids);
}
