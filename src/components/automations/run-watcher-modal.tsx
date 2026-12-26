"use client";

import { retryNoticeText, type RetryNotice } from "../../../shared/agent/retry";
import React, { useEffect, useRef, useState } from "react";
import { Bot, CheckCircle2, TerminalSquare, User, XCircle } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { ModalShell } from "@/components/ui/modal-shell";
import { DialogClose } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Automation, AutomationRun } from "@/store/slices/automations";
import { runScratchTodos } from "./automation-format";
import { automationsClient } from "@/lib/ipc/automations";
import { persist } from "@/lib/ipc/client";
import { TodoChecklist } from "@/components/ui/todo-checklist";
import { readTodos, type ChecklistItem } from "../../../shared/agent/todos";

/** Answer the tool call the run is waiting on; a failure shows a toast. */
function sendApproval(callId: string, approved: boolean, grant?: "always") {
  persist(automationsClient.approve(callId, approved, grant), "Couldn't send the approval");
}

/**
 * RunWatcherModal — "step into" a running automation. Subscribes to the live
 * automation:run events for a runId and renders a chat-like transcript:
 * the recipe it's following, streaming assistant tokens, thinking, and tool
 * calls as they happen. Lets you see exactly why a run did (or didn't) do
 * what the script was supposed to.
 */
export function RunWatcherModal({
  automation,
  runId,
  savedRun,
  onClose,
}: {
  automation: Automation | null;
  runId: string | null;
  /** The automation's latest run row: its checklist covers one written before this view opened. */
  savedRun: AutomationRun | undefined;
  onClose: () => void;
}) {
  interface ToolChip {
    key: string;
    name: string;
    label: string;
    status: "running" | "done" | "error";
    output?: string;
  }

  const [recipe, setRecipe] = useState<string | null>(null);
  const [assistant, setAssistant] = useState("");
  const [thought, setThought] = useState("");
  const [tools, setTools] = useState<ToolChip[]>([]);
  const [finished, setFinished] = useState(false);
  const [liveTodos, setLiveTodos] = useState<ChecklistItem[] | null>(null);
  // Kept, because the next scheduled run replaces `savedRun` while this one is still on screen.
  const [keptRun, setKeptRun] = useState<AutomationRun | undefined>(undefined);
  if (savedRun && savedRun.id === runId && savedRun !== keptRun) setKeptRun(savedRun);
  const todos = liveTodos ?? runScratchTodos(keptRun?.id === runId ? keptRun : undefined);
  // Every call the run is waiting on, oldest first; the card shows the first.
  const [approvals, setApprovals] = useState<Array<{ tool: string; label: string; callId: string }>>([]);
  const approval = approvals[0] ?? null;
  const [waiting, setWaiting] = useState<RetryNotice | null>(null);
  const dropApproval = (callId: string) => setApprovals((p) => p.filter((a) => a.callId !== callId));
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setRecipe(null); setAssistant(""); setThought(""); setTools([]); setLiveTodos(null); setFinished(false); setApprovals([]); setWaiting(null); /* eslint-disable-line react-hooks/set-state-in-effect */
    if (!runId) return;
    const toolSeq = { n: 0 };
    // A refused todo_write still sends its call, so a list is shown once its result succeeds.
    const proposed = new Map<string, ChecklistItem[]>();
    const addApproval = (a: { tool: string; label: string; callId: string }) =>
      setApprovals((p) => (p.some((x) => x.callId === a.callId) ? p : [...p, a]));
    // Asks raised before this modal opened are not replayed as events: fetch them.
    // The snapshot can land after events about the same calls, so it is merged
    // against what those events already settled.
    let cancelled = false;
    let runFinished = false;
    const resolved = new Set<string>();
    automationsClient.pendingApprovals(runId)
      .then((pending) => {
        if (cancelled || runFinished) return;
        pending.filter((a) => !resolved.has(a.callId)).forEach(addApproval);
      })
      .catch(() => { /* the live events still arrive */ });
    const unsubscribe = automationsClient.onRunEvent((e) => {
      if (e.runId !== runId) return;
      setWaiting(e.event === "waiting" ? e.waiting ?? null : null);
      switch (e.event) {
        case "started": setRecipe(e.recipe ?? ""); break;
        case "token": setAssistant((p) => p + (e.delta ?? "")); break;
        case "thought": setThought((p) => p + (e.delta ?? "")); break;
        case "tool": {
          // Compute the key + sequence OUTSIDE the updater — React may invoke
          // updaters twice in StrictMode, so mutating toolSeq.n inside would
          // skip keys and leave the counter inconsistent.
          const key = `${e.tool}:${toolSeq.n++}`;
          if (e.tool === "todo_write" && e.callId && Array.isArray(e.args?.todos)) proposed.set(e.callId, readTodos(e.args.todos));
          setTools((p) => [...p, { key, name: e.tool ?? "?", label: e.label ?? e.tool ?? "tool", status: "running" }]);
          break;
        }
        case "toolDone": {
          const next = e.callId ? proposed.get(e.callId) : undefined;
          if (next && e.ok) setLiveTodos(next);
          setTools((p) => p.map((t) =>
            t.name === e.tool && t.status === "running"
              ? { ...t, status: e.ok ? "done" : "error", output: e.output }
              : t,
          ));
          break;
        }
        case "approval":
          if (e.callId) addApproval({ tool: e.tool ?? "tool", label: e.label ?? e.tool ?? "tool", callId: e.callId });
          break;
        case "approvalResolved":
          if (e.callId) { const id = e.callId; resolved.add(id); setApprovals((p) => p.filter((a) => a.callId !== id)); }
          break;
        case "finished": runFinished = true; setFinished(true); setApprovals([]); break;
      }
    });
    return () => { cancelled = true; unsubscribe(); };
  }, [runId]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [assistant, tools.length, thought, approval?.callId]);

  const isLive = !finished && runId !== null;

  return (
    <ModalShell
      open={automation !== null && runId !== null}
      onClose={onClose}
      size="xl"
      title={
        automation ? (
          <span className="flex items-center gap-2">
            <TerminalSquare size={13} className="text-[var(--accent)]" />
            <span className="truncate">Watching: {automation.name}</span>
            {isLive && <Spinner size={11} tone="accent" />}
          </span>
        ) : ""
      }
      footer={
        <>
          {finished && (
            <span className="text-xs text-[var(--ok)] flex items-center gap-1 mr-auto">
              <CheckCircle2 size={12} /> Run finished
            </span>
          )}
          <DialogClose asChild>
            <Button variant="ghost" size="sm">Close</Button>
          </DialogClose>
        </>
      }
    >
      {todos.length > 0 && (
        <TodoChecklist todos={todos} className="mb-2 max-h-[20vh] overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3" />
      )}
      <div ref={scrollRef} className="h-[55vh] overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 space-y-3 text-sm">
        {recipe && (
          <div className="flex gap-2 items-start">
            <User size={13} className="text-[var(--text-tertiary)] mt-0.5 shrink-0" />
            <div className="whitespace-pre-wrap text-[var(--text-primary)] min-w-0">{recipe}</div>
          </div>
        )}

        {tools.map((t) => (
          <div key={t.key} className="flex gap-2 items-start">
            <TerminalSquare size={13} className={cn("mt-0.5 shrink-0", t.status === "running" ? "text-[var(--accent)]" : t.status === "error" ? "text-[var(--danger)]" : "text-[var(--ok)]")} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-xs text-[var(--text-secondary)]">{t.label}</span>
                {t.status === "running" && <Spinner size={10} tone="accent" />}
                {t.status === "done" && <CheckCircle2 size={10} className="text-[var(--ok)]" />}
                {t.status === "error" && <XCircle size={10} className="text-[var(--danger)]" />}
              </div>
              {t.output && (
                <pre className="mt-1 text-xs text-[var(--text-tertiary)] whitespace-pre-wrap font-mono max-h-40 overflow-y-auto rounded bg-[var(--surface-2)] p-2">
                  {t.output}
                </pre>
              )}
            </div>
          </div>
        ))}

        {(assistant || thought) && (
          <div className="flex gap-2 items-start">
            <Bot size={13} className="text-[var(--accent)] mt-0.5 shrink-0" />
            <div className="min-w-0 flex-1">
              {thought && (
                <details className="mb-1">
                  <summary className="text-xs text-[var(--text-tertiary)] cursor-pointer select-none">
                    Thinking
                  </summary>
                  <pre className="mt-1 text-xs text-[var(--text-tertiary)] whitespace-pre-wrap font-mono max-h-40 overflow-y-auto rounded bg-[var(--surface-2)] p-2">
                    {thought}
                  </pre>
                </details>
              )}
              <div className={cn("whitespace-pre-wrap min-w-0", assistant ? "text-[var(--text-primary)]" : "text-[var(--text-tertiary)]")}>
                {assistant || (isLive ? "…" : "")}
                {isLive && assistant && <span aria-hidden="true" className="inline-block w-1.5 h-3.5 bg-[var(--accent)] align-middle animate-pulse ml-0.5" />}
              </div>
            </div>
          </div>
        )}

        {waiting && isLive && <div className="text-xs text-[var(--text-secondary)]">{retryNoticeText(waiting)}</div>}

        {approval && (
          <div className="rounded-lg border border-[var(--accent)] bg-[var(--accent)]/10 p-3 space-y-2">
            <div className="flex items-center gap-2 text-sm text-[var(--text-primary)]">
              <Bot size={13} className="text-[var(--accent)] shrink-0" />
              <span>
                The agent wants to run <span className="font-medium">{approval.label}</span>. This tool needs your approval.
                {approvals.length > 1 && <span className="text-[var(--text-tertiary)]"> {approvals.length - 1} more waiting.</span>}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" onClick={() => { sendApproval(approval.callId, true); dropApproval(approval.callId); }}>
                Approve
              </Button>
              <Button size="sm" variant="outline" onClick={() => { sendApproval(approval.callId, true, "always"); dropApproval(approval.callId); }}>
                Always allow
              </Button>
              <Button size="sm" variant="ghost" onClick={() => { sendApproval(approval.callId, false); dropApproval(approval.callId); }}>
                Deny
              </Button>
            </div>
          </div>
        )}

        {!recipe && !assistant && tools.length === 0 && (
          <p role="status" className="text-xs text-[var(--text-tertiary)]">{isLive ? "Waiting for activity…" : "No live activity."}</p>
        )}
      </div>
    </ModalShell>
  );
}
