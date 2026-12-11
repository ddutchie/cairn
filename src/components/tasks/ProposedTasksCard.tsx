"use client";

import { useState } from "react";
import { CheckCircle } from "lucide-react";
import { useCairnStore } from "@/store";
import { Button } from "@/components/ui/button";
import { TaskDraftPreview } from "./TaskDraftPreview";
import { createPreviewTasks, previewOutcome, projectCardTitles, rememberPreviewOutcome, type PreviewOutcome } from "@/lib/capture/task-preview";
import { parseProposedTasks, previewRows, type TaskPreviewRow } from "../../../shared/capture/note-tasks";
import { COLUMN_TYPES, type CaptureTaskDraft, type ColumnType } from "../../../shared/capture/types";

/** What a settled `propose_tasks` call returned (see the chat executor). */
export interface ProposedTasks {
  projectId: string;
  projectName?: string;
  linkNoteId?: string;
  noteTitle?: string;
  columnType?: ColumnType;
  tasks: CaptureTaskDraft[];
}

/** The proposal in a `propose_tasks` result, or null when the call didn't produce one. */
export function proposedTasksFromResult(result: Record<string, unknown> | undefined): ProposedTasks | null {
  if (!result || result.status !== "awaiting_review" || typeof result.projectId !== "string" || !Array.isArray(result.tasks)) return null;
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  const columnType = (COLUMN_TYPES as readonly string[]).includes(String(result.columnType)) ? (result.columnType as ColumnType) : undefined;
  const tasks = (result.tasks as unknown[]).filter((t): t is CaptureTaskDraft => !!t && typeof (t as CaptureTaskDraft).title === "string");
  if (tasks.length === 0) return null;
  return { projectId: result.projectId, projectName: str(result.projectName), linkNoteId: str(result.linkNoteId), noteTitle: str(result.noteTitle), columnType, tasks };
}

/**
 * The proposal rebuilt from the call's own arguments, for a transcript that
 * kept the arguments but cut the result short. Cleaned the way the tool cleans them.
 */
export function proposedTasksFromArgs(args: Record<string, unknown> | undefined, today: string): ProposedTasks | null {
  if (!args || typeof args.projectId !== "string") return null;
  const parsed = parseProposedTasks(args.tasks, today);
  if ("error" in parsed) return null;
  const columnType = (COLUMN_TYPES as readonly string[]).includes(String(args.columnType)) ? (args.columnType as ColumnType) : undefined;
  const linkNoteId = typeof args.linkNoteId === "string" && args.linkNoteId ? args.linkNoteId : undefined;
  return { projectId: args.projectId, linkNoteId, columnType, tasks: parsed.tasks };
}

/**
 * Chat's preview for a `propose_tasks` call: the proposed cards, editable,
 * created only when the user presses Create. Once answered it stays answered
 * (remembered per call id), so a reload never offers the same cards again.
 */
export function ProposedTasksCard({ callId, proposal }: { callId?: string; proposal: ProposedTasks }) {
  // The duplicate marks are a starting point taken once, not live.
  const [rows, setRows] = useState<TaskPreviewRow[]>(() => previewRows(proposal.tasks, projectCardTitles(useCairnStore.getState().cards, proposal.projectId)));
  const [outcome, setOutcome] = useState<PreviewOutcome | undefined>(() => previewOutcome(callId));
  const [busy, setBusy] = useState(false);
  const openBoard = useCairnStore((s) => s.setView);
  const setActiveProject = useCairnStore((s) => s.setActiveProject);
  const storeProjectName = useCairnStore((s) => s.projects.find((p) => p.id === proposal.projectId)?.name);
  const projectName = proposal.projectName ?? storeProjectName;

  const settle = (o: PreviewOutcome) => { rememberPreviewOutcome(callId, o); setOutcome(o); };

  if (outcome?.status === "created") {
    const n = outcome.cardIds.length;
    return (
      <div data-testid="proposed-tasks-done" className="mt-1 flex max-w-xl items-center gap-1.5 text-xs text-[var(--text-secondary)]">
        <CheckCircle size={11} className="shrink-0 text-[var(--accent)]" />
        <span>{n === 1 ? "Created 1 task" : `Created ${n} tasks`}{projectName ? ` in ${projectName}` : ""}</span>
        <Button variant="ghost" size="xs" onClick={() => { setActiveProject(proposal.projectId); openBoard("board"); }}>Open board</Button>
      </div>
    );
  }
  if (outcome?.status === "dismissed") {
    return <p data-testid="proposed-tasks-dismissed" className="mt-1 text-xs text-[var(--text-tertiary)]">Proposed tasks dismissed</p>;
  }

  const where = [projectName, proposal.noteTitle ? `linked to “${proposal.noteTitle}”` : undefined].filter(Boolean).join(", ");
  return (
    <div data-testid="proposed-tasks-card" className="mt-1 max-w-xl rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5">
      <TaskDraftPreview
        rows={rows}
        onRowsChange={setRows}
        destination={where || undefined}
        busy={busy}
        onDismiss={() => settle({ status: "dismissed" })}
        onCreate={(drafts) => {
          setBusy(true);
          try {
            const cardIds = createPreviewTasks(useCairnStore.getState(), {
              projectId: proposal.projectId,
              linkNoteId: proposal.linkNoteId,
              columnType: proposal.columnType,
            }, drafts);
            settle({ status: "created", cardIds });
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}
