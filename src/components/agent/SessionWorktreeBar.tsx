"use client";

/**
 * On an agent session that runs in its own worktree: its branch, what it holds
 * that its base branch doesn't, and the ways to finish it: merge it back, keep
 * the branch for later, or discard it. Renders nothing for other sessions.
 */

import { useState } from "react";
import { GitBranch, GitMerge, MoreHorizontal, Trash2, Archive } from "lucide-react";
import { useCairnStore } from "@/store";
import { gitClient } from "@/lib/ipc/git";
import { clearWorktreeStatus, refreshWorktreeStatus, useWorktreeStatus } from "@/lib/worktree-status";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown";
import { useConfirmAction } from "@/components/ui/confirm-button";
import type { SessionWorktreeStatus } from "../../../shared/types/git";
import type { TerminalSession } from "@/types";

/** "3 files changed · 2 commits", or "No changes yet". */
export function worktreeSummary(status: Pick<SessionWorktreeStatus, "changedFiles" | "commitsAhead"> | null): string {
  if (!status) return "";
  const parts: string[] = [];
  if (status.changedFiles > 0) parts.push(`${status.changedFiles} ${status.changedFiles === 1 ? "file" : "files"} changed`);
  if (status.commitsAhead > 0) parts.push(`${status.commitsAhead} ${status.commitsAhead === 1 ? "commit" : "commits"}`);
  return parts.length ? parts.join(" · ") : "No changes yet";
}

/**
 * The worktree went: each session that worked in it (a fork shares its parent's) now works in
 * its folder in the main checkout. Store and history follow.
 */
function leaveWorktree(sessionId: string, cwd: string | null, moved: readonly { sessionId: string; cwd: string }[] = []) {
  const next = new Map<string, string | null>(moved.map((m) => [m.sessionId, m.cwd]));
  if (!next.has(sessionId)) next.set(sessionId, cwd);
  useCairnStore.setState((s) => ({
    terminalSessions: s.terminalSessions.map((t) => {
      const to = next.get(t.sessionId);
      return to ? { ...t, cwd: to } : t;
    }),
    codingSessionHistory: s.codingSessionHistory.map((h) => {
      if (!next.has(h.id)) return h;
      const to = next.get(h.id);
      return { ...h, worktree: null, ...(to ? { cwd: to } : {}) };
    }),
  }));
  for (const id of next.keys()) clearWorktreeStatus(id);
}

export function SessionWorktreeBar({ session }: { session: TerminalSession }) {
  const worktree = useCairnStore((s) => s.codingSessionHistory.find((h) => h.id === session.sessionId)?.worktree ?? null);
  // A running turn is writing in the folder: merging would commit half-done work, removing
  // would pull the folder out from under it. (The main process refuses too.)
  const running = useCairnStore((s) => s.codingLive[session.sessionId]?.running ?? false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const discard = useConfirmAction();
  const sessionId = session.sessionId;
  const title = session.taskTitle;

  // Re-read after each turn (the transcript grows) and when the window comes back (shared with the session rows).
  const turns = session.messages?.length ?? 0;
  const status = useWorktreeStatus(sessionId, !!worktree, turns);
  const refresh = () => refreshWorktreeStatus(sessionId);

  if (!worktree) return null;
  const base = worktree.baseBranch;
  const nothing = status ? status.changedFiles === 0 && status.commitsAhead === 0 : false;

  async function merge() {
    setBusy(true);
    setNotice(null);
    try {
      const { commits } = await gitClient.worktreeMerge(sessionId, title);
      setNotice({ tone: "ok", text: commits ? `Merged ${commits} ${commits === 1 ? "commit" : "commits"} into ${base}.` : `Nothing to merge: ${base} already has this work.` });
      await refresh();
    } catch (e) {
      setNotice({ tone: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  async function remove(discardBranch: boolean) {
    setBusy(true);
    setNotice(null);
    try {
      const { cwd, moved } = await gitClient.worktreeRemove(sessionId, title, discardBranch);
      leaveWorktree(sessionId, cwd, moved);
    } catch (e) {
      setNotice({ tone: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col border-b border-[var(--border)] bg-[var(--surface)] flex-shrink-0" data-testid="session-worktree">
      <div className="flex items-center gap-1.5 min-w-0 px-3 py-1 text-xs text-[var(--text-tertiary)]">
        <GitBranch size={11} className="flex-shrink-0" aria-hidden />
        <span className="font-mono text-[var(--text-secondary)] truncate" title={worktree.branch}>{worktree.branch}</span>
        {base && <span className="flex-shrink-0">from <span className="font-mono">{base}</span></span>}
        {status && !status.exists && <span className="flex-shrink-0 text-[var(--warning)]">· folder missing</span>}
        {status?.exists && <span className="flex-shrink-0 truncate">· {worktreeSummary(status)}</span>}
        <span className="flex-1" aria-hidden />
        {base && (
          <Button size="sm" variant="outline" className="h-6 px-2 text-xs flex-shrink-0" disabled={busy || running || nothing || (status ? !status.exists : false)} onClick={() => void merge()}>
            <GitMerge size={11} aria-hidden /> Merge into {base}
          </Button>
        )}
        <DropdownMenu onOpenChange={(open) => { if (!open) discard.disarm(); }}>
          <DropdownMenuTrigger asChild>
            <IconButton label="Worktree actions" disabled={busy || running} className="size-6 flex-shrink-0">
              <MoreHorizontal size={12} />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuItem onSelect={() => void remove(false)} className="items-start py-2">
              <Archive size={13} className="mt-0.5 flex-shrink-0" aria-hidden />
              <span>
                <span className="block font-medium text-[var(--text-primary)]">Remove worktree, keep branch</span>
                <span className="block text-2xs text-[var(--text-tertiary)]">Unfinished work is committed to the branch. The session carries on in your main checkout.</span>
              </span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={(e) => {
                if (!discard.armed) { e.preventDefault(); discard.arm(); return; }
                discard.fire();
                void remove(true);
              }}
              className="items-start py-2"
            >
              <Trash2 size={13} className="mt-0.5 flex-shrink-0 text-[var(--danger)]" aria-hidden />
              <span>
                <span className="block font-medium text-[var(--danger)]">{discard.armed ? "Click again to discard" : "Discard branch and changes"}</span>
                <span className="block text-2xs text-[var(--text-tertiary)]">Deletes the folder and the branch, with everything on it.</span>
              </span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {notice && (
        <p role={notice.tone === "error" ? "alert" : "status"} className={notice.tone === "error" ? "px-3 pb-1.5 text-xs text-[var(--danger)]" : "px-3 pb-1.5 text-xs text-[var(--text-secondary)]"}>
          {notice.text}
        </p>
      )}
    </div>
  );
}
