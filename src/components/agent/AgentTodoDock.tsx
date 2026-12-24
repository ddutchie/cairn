"use client";

/**
 * AgentTodoDock — collapsible todo list for a coding-agent session.
 *
 * Rendered above the input area in AgentChatPane. Data comes from the
 * `todowrite` tool (via the coding-agent todos IPC events + SQLite). Mirrors opencode's
 * SessionTodoDock: a compact summary line ([3/5 todos - Current task]) that
 * expands to the full checklist. Status is derived purely from each todo's
 * `status` field.
 */

import { useMemo, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SessionTodo } from "@/types";
import { Tooltip } from "@/components/ui/tooltip";
import { TodoChecklist } from "@/components/ui/todo-checklist";
import { todoProgress } from "../../../shared/agent/todos";

interface AgentTodoDockProps {
  todos: SessionTodo[];
  live?: boolean;
}

export function AgentTodoDock({ todos, live = true }: AgentTodoDockProps) {
  const [expanded, setExpanded] = useState(false);

  const { done, total, active } = useMemo(() => todoProgress(todos), [todos]);

  if (total === 0) return null;

  const summary = `[${done}/${total} todos${active ? ` - ${active.content}` : ""}]`;

  return (
    <div className="border-b border-[var(--border)] bg-[var(--surface)] flex-shrink-0">
      {/* Expanded list — upward from the summary bar */}
      {expanded && (
        <TodoChecklist todos={todos} className="px-3 pt-2 pb-1 max-h-52 overflow-y-auto" />
      )}

      {/* Summary / toggle row — always visible */}
      <Tooltip content={expanded ? "Collapse todos" : "Expand todos"}>
        <button
          onClick={() => setExpanded((v) => !v)}
          className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[var(--surface-2)] transition-colors text-left"
        >
          <span
            className={cn(
              "text-xs font-medium flex-1 truncate",
              live ? "text-[var(--text-secondary)]" : "text-[var(--text-tertiary)]",
            )}
          >
            {summary}
          </span>
          <span
            className={cn(
              "h-1 w-8 rounded-full bg-[var(--border)] overflow-hidden shrink-0",
              total > 0 && "relative",
            )}
          >
            <span
              className="absolute inset-y-0 left-0 bg-[var(--accent)] rounded-full transition-all duration-500"
              style={{ width: `${total > 0 ? (done / total) * 100 : 0}%` }}
            />
          </span>
          {expanded
            ? <ChevronDown size={10} className="text-[var(--text-tertiary)] shrink-0" />
            : <ChevronUp   size={10} className="text-[var(--text-tertiary)] shrink-0" />}
        </button>
      </Tooltip>
    </div>
  );
}
