import { Check, Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import { isTodoDone, type ChecklistItem } from "../../../shared/agent/todos";

/** The rows of a `todo_write` checklist. The caller supplies the box around them. */
export function TodoChecklist({ todos, className }: { todos: ChecklistItem[]; className?: string }) {
  return (
    <ul className={cn("flex flex-col gap-0.5", className)}>
      {todos.map((todo, i) => {
        const done = isTodoDone(todo);
        const current = todo.status === "in_progress";
        return (
          <li key={i} className="flex items-start gap-2 py-0.5">
            <span
              aria-hidden="true"
              className={cn(
                "flex items-center justify-center w-3.5 h-3.5 rounded-sm shrink-0 mt-px",
                done ? "bg-[var(--accent)] text-[var(--accent-fg)]" : current ? "text-[var(--accent)]" : "text-[var(--text-tertiary)]",
              )}
            >
              {done ? <Check size={12} /> : current ? <Minus size={12} /> : <span className="w-3 h-3 rounded-full border border-[var(--text-tertiary)] box-border" />}
            </span>
            <span
              className={cn(
                "text-xs leading-relaxed",
                done ? "line-through text-[var(--text-tertiary)]" : current ? "text-[var(--text-primary)] font-medium" : "text-[var(--text-secondary)]",
              )}
            >
              <span className="sr-only">{done ? "Done: " : current ? "In progress: " : "To do: "}</span>
              {todo.content}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
