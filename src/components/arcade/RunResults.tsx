"use client";

import type { ClearedTask } from "@cairn/shared/arcade/pixel/results";

/** The card shown when a run ends: the tasks you cleared, each opening beside the game. */
export function RunResults({ tasks, onOpen }: { tasks: ClearedTask[]; onOpen: (id: string) => void }) {
  return (
    <div
      // Presses on the card are not presses on the game (which would restart the run).
      onPointerDown={(e) => e.stopPropagation()}
      className="absolute bottom-3 right-3 z-10 flex max-h-[55%] w-56 flex-col rounded-lg border border-[var(--border)] bg-[var(--surface-1)] p-2 shadow-elev-2"
    >
      <p className="px-1 pb-1 text-xs font-medium text-[var(--text-primary)]">
        You cleared <span className="font-mono">{tasks.length}</span> {tasks.length === 1 ? "task" : "tasks"}
      </p>
      <ul className="min-h-0 overflow-y-auto">
        {tasks.map((t) => (
          <li key={t.title}>
            {t.id ? (
              <button
                type="button"
                onClick={() => onOpen(t.id!)}
                className="w-full truncate rounded-md px-1 py-0.5 text-left text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]"
              >
                {t.title}
              </button>
            ) : (
              <span className="block truncate px-1 py-0.5 text-xs text-[var(--text-tertiary)]">{t.title}</span>
            )}
          </li>
        ))}
      </ul>
      {tasks.some((t) => t.id) && <p className="px-1 pt-1 text-2xs text-[var(--text-tertiary)]">The game changed nothing: open one to finish it for real.</p>}
    </div>
  );
}
