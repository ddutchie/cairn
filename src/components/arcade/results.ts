/** What a finished run cleared, matched back to the workspace's tasks so each can be opened. */

import type { ArcadeData } from "./data";

export interface ClearedTask {
  title: string;
  /** The task card to open; absent for demo tasks and ones that can't be matched. */
  id?: string;
}

export function clearedTasks(titles: readonly string[], data: ArcadeData): ClearedTask[] {
  const ids = new Map<string, string>();
  if (!data.demo) {
    for (const p of data.projects) for (const t of p.tasks) if (t.id && !ids.has(t.title)) ids.set(t.title, t.id);
  }
  // A task cleared twice (a second loop, a repeated brick) is listed once.
  return [...new Set(titles)].filter(Boolean).map((title) => {
    const id = ids.get(title);
    return id ? { title, id } : { title };
  });
}
