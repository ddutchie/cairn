/** Reading and summarising a `todo_write` checklist. */
import type { SessionTodo } from "./session-wire";

export type ChecklistItem = Pick<SessionTodo, "content" | "status">;

const STATUSES: ReadonlyArray<ChecklistItem["status"]> = ["pending", "in_progress", "completed", "cancelled"];

/** The list in a `todo_write` call's `todos` value; anything that isn't an item is dropped. */
export function readTodos(value: unknown): ChecklistItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((t: { content?: unknown; status?: unknown } | null) =>
    t && typeof t.content === "string"
      ? [{ content: t.content, status: STATUSES.find((s) => s === t.status) ?? "pending" }]
      : []);
}

export const isTodoDone = (t: ChecklistItem): boolean => t.status === "completed" || t.status === "cancelled";

/** How far a list has got, and the item to name in a one-line summary. */
export function todoProgress(todos: ChecklistItem[]): { done: number; total: number; active: ChecklistItem | undefined } {
  return {
    done: todos.filter(isTodoDone).length,
    total: todos.length,
    active:
      todos.find((t) => t.status === "in_progress") ??
      todos.find((t) => t.status === "pending") ??
      todos.filter(isTodoDone).at(-1),
  };
}
