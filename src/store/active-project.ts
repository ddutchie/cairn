/**
 * Which project is active after the store loads or refreshes from the database.
 * Only a live project qualifies: an archived one never reopens, and with no
 * live project nothing is selected.
 *
 * - Refresh: keep the current project while it is still live.
 * - Startup: reopen the saved project while it is still live.
 * - Otherwise: the first live project, or null.
 */
export function pickActiveProjectId(
  projects: ReadonlyArray<{ id: string; archivedAt?: string | null }>,
  opts: { isRefresh: boolean; current: string | null; saved: string | null },
): string | null {
  const live = projects.filter((p) => !p.archivedAt);
  const isLive = (id: string | null) => id != null && live.some((p) => p.id === id);
  const preferred = opts.isRefresh ? opts.current : opts.saved;
  return isLive(preferred) ? preferred : (live[0]?.id ?? null);
}
