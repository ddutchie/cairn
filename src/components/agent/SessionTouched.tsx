"use client";

/**
 * The Agent view's "Touched" tab: what the project's coding session changed (files it wrote or
 * edited, notes and tasks it created or updated), each with "Open" and, for files, "View diff".
 */

import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { FileCode, FileText, SquareCheck } from "lucide-react";
import { useCairnStore } from "@/store";
import { collectTouched, type TouchedItem } from "@/lib/conversation/session-touched";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionLabel } from "@/components/ui/labels";
import { FOCUS_RING } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { TerminalSession } from "@/types";

const EMPTY: never[] = [];

/** The coding session the Agent view shows for the active project. */
export function useShownCodingSession(): TerminalSession | undefined {
  return useCairnStore((s) => s.terminalSessions.find((t) =>
    t.sessionId === s.activeCodingSessionId && t.sessionType === "coding" && t.role !== "automation-dev" && t.projectId === s.activeProjectId));
}

/** What the shown session touched (recomputed only when its transcript changes). */
export function useShownSessionTouched(): { session: TerminalSession | undefined; items: TouchedItem[] } {
  const session = useShownCodingSession();
  const messages = session?.messages ?? EMPTY;
  const items = useMemo(() => collectTouched(messages, session?.cwd), [messages, session?.cwd]);
  return { session, items };
}

const GROUPS: { kind: TouchedItem["kind"]; label: string }[] = [
  { kind: "file", label: "Files" },
  { kind: "note", label: "Notes" },
  { kind: "task", label: "Tasks" },
];

export function SessionTouched() {
  const { session, items } = useShownSessionTouched();
  const { openWorkbenchItem, setAgentWorkbenchTab, showInAgentWorkbench } = useCairnStore(useShallow((s) => ({
    openWorkbenchItem: s.openWorkbenchItem,
    setAgentWorkbenchTab: s.setAgentWorkbenchTab,
    showInAgentWorkbench: s.showInAgentWorkbench,
  })));

  if (!session) {
    return <EmptyState icon={FileCode} title="No agent session" description="Start or pick a session: what it changes shows here." className="p-8" />;
  }
  if (items.length === 0) {
    return <EmptyState icon={FileCode} title="Nothing changed yet" description="Files, notes and tasks this session writes show here." className="p-8" />;
  }

  const open = (item: TouchedItem) => {
    openWorkbenchItem(item.kind === "file" ? { kind: "file", path: item.path } : { kind: item.kind, id: item.id }, { preview: true });
    setAgentWorkbenchTab("editor");
  };
  const root = session.cwd?.replace(/\\/g, "/").replace(/\/+$/, "");
  const shownPath = (path: string) => (root && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-4" data-testid="session-touched">
      <p className="text-xs text-[var(--text-tertiary)]">
        What this session changed, from its log. Shell commands are not included.
      </p>
      {GROUPS.map(({ kind, label }) => {
        const rows = items.filter((item) => item.kind === kind);
        if (rows.length === 0) return null;
        return (
          <section key={kind} aria-label={label} className="space-y-1">
            <SectionLabel>{label} <span className="font-mono text-[var(--text-tertiary)]">{rows.length}</span></SectionLabel>
            <ul className="space-y-0.5">
              {rows.map((item) => (
                <li key={item.key} className="group flex items-center gap-2 rounded-md px-2 py-1 hover:bg-[var(--surface-2)]">
                  <span className="flex-shrink-0 text-[var(--text-tertiary)]" aria-hidden>
                    {item.kind === "file" ? <FileCode size={12} /> : item.kind === "note" ? <FileText size={12} /> : <SquareCheck size={12} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate text-sm text-[var(--text-primary)]", item.kind === "file" && "font-mono text-xs")} title={item.kind === "file" ? item.path : item.title}>
                      {item.kind === "file" ? shownPath(item.path) : item.title}
                    </span>
                    <span className="block truncate text-2xs text-[var(--text-tertiary)]">
                      {item.actions.join(", ")}{item.count > 1 ? ` · ${item.count} times` : ""}
                    </span>
                  </span>
                  {item.kind === "file" && (
                    <button type="button" onClick={() => showInAgentWorkbench({ type: "diff", path: item.path })} className={cn("flex-shrink-0 rounded-sm px-1 text-xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)]", FOCUS_RING)}>
                      View diff
                    </button>
                  )}
                  <button type="button" onClick={() => open(item)} aria-label={`Open ${item.title}`} className={cn("flex-shrink-0 rounded-sm px-1 text-xs text-[var(--accent)] hover:underline", FOCUS_RING)}>
                    Open
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
