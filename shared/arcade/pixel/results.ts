import type { ArcadeData } from "./arcade-data";

/** What a finished run cleared, matched back to task cards so each can be opened. */

export interface ClearedTask {
  title: string;
  /** The task card to open; absent for demo tasks and ones that can't be matched. */
  id?: string;
}

/** Each cleared title once (a second loop or a repeated brick lists it once), with its card id when known. */
export function matchCleared(titles: readonly string[], ids: ReadonlyMap<string, string>): ClearedTask[] {
  return [...new Set(titles)].filter(Boolean).map((title) => {
    const id = ids.get(title);
    return id ? { title, id } : { title };
  });
}

/** Resolve only unique titles in the data used by the run. */
export function clearedTasks(titles: readonly string[], data: ArcadeData): ClearedTask[] {
  const ids = new Map<string, string>();
  const ambiguous = new Set<string>();
  if (!data.demo) {
    for (const project of data.projects) {
      for (const task of project.tasks) {
        if (!task.id || ambiguous.has(task.title)) continue;
        const previous = ids.get(task.title);
        if (previous && previous !== task.id) {
          ids.delete(task.title);
          ambiguous.add(task.title);
        } else {
          ids.set(task.title, task.id);
        }
      }
    }
  }
  return matchCleared(titles, ids);
}

/** True only when the whole run is over (suppressing mid-run board-clear overlays such as Breakout's). */
export function isRunOver(sim: { state?: string; runEnded?: boolean }): boolean {
  return sim.runEnded ?? (sim.state === "over" || sim.state === "win");
}
