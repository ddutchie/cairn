/** Matches a run's cleared titles to the workspace tasks the game was built from. */

import { matchCleared, type ClearedTask } from "@cairn/shared/arcade/pixel/results";
import type { ArcadeData } from "./data";

export type { ClearedTask };

export function clearedTasks(titles: readonly string[], data: ArcadeData): ClearedTask[] {
  const ids = new Map<string, string>();
  if (!data.demo) {
    for (const p of data.projects) for (const t of p.tasks) if (t.id && !ids.has(t.title)) ids.set(t.title, t.id);
  }
  return matchCleared(titles, ids);
}
