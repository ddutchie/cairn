"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { TodoChecklist } from "@/components/ui/todo-checklist";
import { todoProgress, type ChecklistItem } from "../../../shared/agent/todos";

/** A run's checklist: progress and the current step, opening to the full list. */
export function RunTodos({ todos, stopped = false }: { todos: ChecklistItem[]; stopped?: boolean }) {
  const [open, setOpen] = useState(false);
  const { done, total, active } = todoProgress(todos);
  if (total === 0) return null;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-1.5 text-left text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        <Chevron size={11} className="shrink-0" />
        <span className="shrink-0 font-mono">{done}/{total}</span>
        <span className="truncate">{stopped && done < total ? "Stopped at: " : ""}{active?.content}</span>
      </button>
      <div
        role="progressbar"
        aria-label="Checklist progress"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        className="mt-1.5 h-0.5 w-full overflow-hidden rounded-full bg-[var(--accent-dim)]/60"
      >
        <div
          className={cn("h-full rounded-full transition-all duration-500", stopped ? "bg-[var(--text-tertiary)]" : "bg-[var(--accent)]")}
          style={{ width: `${(done / total) * 100}%` }}
        />
      </div>
      {open && <TodoChecklist todos={todos} className="mt-2 max-h-52 overflow-y-auto" />}
    </div>
  );
}
