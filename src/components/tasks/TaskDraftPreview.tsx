"use client";

import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { MicroLabel } from "@/components/ui/labels";
import { cn } from "@/lib/utils";
import { keptDrafts, type TaskPreviewRow } from "../../../shared/capture/note-tasks";
import { PRIORITIES, type CaptureTaskDraft, type Priority } from "../../../shared/capture/types";

const FIELD =
  "min-w-0 px-2 py-1 text-sm rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none focus:border-[var(--accent)]";
const PICKER =
  "shrink-0 px-1.5 py-1 text-xs rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]";

const PRIORITY_LABELS: Record<Priority, string> = { low: "Low", medium: "Medium", high: "High", urgent: "Urgent" };

export interface TaskDraftPreviewProps {
  rows: TaskPreviewRow[];
  onRowsChange: (rows: TaskPreviewRow[]) => void;
  /** Creates the kept cards; reject to show the error and keep the preview. */
  onCreate: (drafts: CaptureTaskDraft[]) => void | Promise<void>;
  onDismiss?: () => void;
  /** Where the cards go, shown above the list ("Backlog in Cairn"). */
  destination?: string;
  busy?: boolean;
}

const createLabel = (n: number) => (n === 0 ? "Create tasks" : n === 1 ? "Create 1 task" : `Create ${n} tasks`);

/**
 * The task preview: every proposed card with its title, priority and due date
 * editable and a tick to keep it. Nothing is created until Create is pressed,
 * and only the ticked cards are. Used by the note's "Turn into tasks" dialog
 * and by chat's `propose_tasks` card.
 */
export function TaskDraftPreview({ rows, onRowsChange, onCreate, onDismiss, destination, busy = false }: TaskDraftPreviewProps) {
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const kept = useMemo(() => keptDrafts(rows), [rows]);
  const update = (i: number, patch: Partial<TaskPreviewRow>) => {
    setError(null);
    onRowsChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  };
  const allKept = rows.length > 0 && rows.every((r) => r.keep);
  const create = async () => {
    setError(null);
    try {
      await onCreate(kept);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div data-testid="task-draft-preview" className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <MicroLabel>{`${kept.length} of ${rows.length} kept`}</MicroLabel>
        {destination && <span className="min-w-0 truncate text-2xs text-[var(--text-tertiary)]">{destination}</span>}
        {rows.length > 1 && (
          <button
            type="button"
            className="ml-auto text-2xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
            onClick={() => onRowsChange(rows.map((r) => ({ ...r, keep: !allKept })))}
            disabled={busy}
          >
            {allKept ? "Untick all" : "Tick all"}
          </button>
        )}
      </div>
      <ul className="flex flex-col gap-1">
        {rows.map((r, i) => {
          const expanded = open.has(i);
          return (
            <li key={i} data-testid="task-draft-row" className={cn("rounded-md border border-[var(--border)] px-1.5 py-1", !r.keep && "opacity-60")}>
              <div className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  aria-label={`Keep “${r.title || "untitled"}”`}
                  checked={r.keep}
                  disabled={busy}
                  onChange={(e) => update(i, { keep: e.target.checked })}
                />
                <input
                  aria-label="Task title"
                  value={r.title}
                  disabled={busy}
                  onChange={(e) => update(i, { title: e.target.value })}
                  className={cn(FIELD, "flex-1", !r.keep && "line-through")}
                />
                <select
                  aria-label="Priority"
                  value={r.priority ?? "medium"}
                  disabled={busy}
                  onChange={(e) => update(i, { priority: e.target.value as Priority })}
                  className={PICKER}
                >
                  {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
                </select>
                <input
                  type="date"
                  aria-label="Due date"
                  value={r.dueDate ?? ""}
                  disabled={busy}
                  onChange={(e) => update(i, { dueDate: e.target.value || undefined })}
                  className={cn(PICKER, "w-[8.5rem]")}
                />
                <IconButton
                  size="sm"
                  label={expanded ? "Hide details" : "Show details"}
                  onClick={() => setOpen((prev) => { const next = new Set(prev); if (next.has(i)) next.delete(i); else next.add(i); return next; })}
                >
                  {expanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                </IconButton>
              </div>
              {r.duplicate && <p className="mt-0.5 pl-5 text-2xs text-[var(--text-tertiary)]">A card with this title is already on the board</p>}
              {expanded && (
                <textarea
                  aria-label="Task details"
                  value={r.description ?? ""}
                  disabled={busy}
                  rows={2}
                  placeholder="Details (optional)"
                  onChange={(e) => update(i, { description: e.target.value })}
                  className={cn(FIELD, "mt-1 w-full resize-none text-xs")}
                />
              )}
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="text-xs text-[var(--danger)]">{error}</p>}
      <div className="flex items-center justify-end gap-1.5 pt-0.5">
        {onDismiss && <Button variant="ghost" size="sm" disabled={busy} onClick={onDismiss}>Dismiss</Button>}
        <Button variant="accent" size="sm" disabled={busy || kept.length === 0} onClick={() => void create()} data-testid="task-draft-create">
          {createLabel(kept.length)}
        </Button>
      </div>
    </div>
  );
}
