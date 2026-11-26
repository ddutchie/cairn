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
