/**
 * What each session worktree holds that its base branch doesn't (`git:worktreeStatus`), read once
 * and shared: the session's worktree bar and its rows in the session lists show the same numbers.
 * Re-read when asked (after a turn, a merge) and, for every worktree on screen, when the window
 * comes back into focus.
 */
import { useEffect, useSyncExternalStore } from "react";
import { gitClient } from "@/lib/ipc/git";
import type { SessionWorktreeStatus } from "../../shared/types/git";

const statuses = new Map<string, SessionWorktreeStatus | null>();
const listeners = new Set<() => void>();
const watched = new Map<string, number>();
const inFlight = new Map<string, Promise<void>>();

function emit() {
  for (const l of listeners) l();
}

/** Read a session's worktree status again; concurrent asks share one read. */
export function refreshWorktreeStatus(sessionId: string): Promise<void> {
  const running = inFlight.get(sessionId);
  if (running) return running;
  const read = gitClient.worktreeStatus(sessionId)
    .then((status) => { statuses.set(sessionId, status); })
    .catch(() => { /* kept as it was: shown without counts */ })
    .finally(() => { inFlight.delete(sessionId); emit(); });
  inFlight.set(sessionId, read);
  return read;
}

/** Forget a session's status (its worktree went). */
export function clearWorktreeStatus(sessionId: string): void {
  if (statuses.delete(sessionId)) emit();
}

function onFocus() {
  for (const id of watched.keys()) void refreshWorktreeStatus(id);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * The status of a session's worktree, or null until read (and for a session without one: pass
 * `enabled: false`). `version` re-reads it when it changes (the bar passes its turn count).
 */
export function useWorktreeStatus(sessionId: string, enabled: boolean, version: unknown = null): SessionWorktreeStatus | null {
  const status = useSyncExternalStore(subscribe, () => (enabled ? statuses.get(sessionId) ?? null : null), () => null);
  useEffect(() => {
    if (!enabled) return;
    if (watched.size === 0) window.addEventListener("focus", onFocus);
    watched.set(sessionId, (watched.get(sessionId) ?? 0) + 1);
    return () => {
      const n = (watched.get(sessionId) ?? 1) - 1;
      if (n > 0) watched.set(sessionId, n); else watched.delete(sessionId);
      if (watched.size === 0) window.removeEventListener("focus", onFocus);
    };
  }, [sessionId, enabled]);
  useEffect(() => {
    if (enabled) void refreshWorktreeStatus(sessionId);
  }, [sessionId, enabled, version]);
  return status;
}

/** "3 changed", "2 commits", "3 changed · 2 commits": a row's short form. Empty when there is nothing. */
export function worktreeCountLabel(status: Pick<SessionWorktreeStatus, "changedFiles" | "commitsAhead"> | null): string {
  if (!status) return "";
  const parts: string[] = [];
  if (status.changedFiles > 0) parts.push(`${status.changedFiles} changed`);
  if (status.commitsAhead > 0) parts.push(`${status.commitsAhead} ${status.commitsAhead === 1 ? "commit" : "commits"}`);
  return parts.join(" · ");
}
