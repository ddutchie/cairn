"use client";

import { useEffect, useState } from "react";
import { useCairnStore } from "@/store";
import { ModalShell } from "@/components/ui/modal-shell";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { aiClient } from "@/lib/ipc/ai";
import { createPreviewTasks, projectCardTitles } from "@/lib/capture/task-preview";
import { previewRows, type TaskPreviewRow } from "../../../shared/capture/note-tasks";
import { TaskDraftPreview } from "./TaskDraftPreview";

type Phase =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "empty" }
  | { kind: "review"; projectId: string; rows: TaskPreviewRow[] }
  | { kind: "done"; count: number };

/**
 * "Turn into tasks" for a note, or for the text selected in it: AI proposes
 * cards, the user edits and unticks them, and only the kept ones are created,
 * each linked back to the note.
 */
export function NoteTasksDialog({ noteId, noteTitle, text, onClose }: { noteId: string; noteTitle: string; text?: string; onClose: () => void }) {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const projectName = useCairnStore((s) => {
    const projectId = s.notes.find((n) => n.id === noteId)?.projectId;
    return s.projects.find((p) => p.id === projectId)?.name;
  });

  useEffect(() => {
    let live = true;
    aiClient.proposeNoteTasks({ noteId, text })
      .then((res) => {
        if (!live) return;
        if (res.drafts.length === 0) { setPhase({ kind: "empty" }); return; }
        const titles = projectCardTitles(useCairnStore.getState().cards, res.projectId);
        setPhase({ kind: "review", projectId: res.projectId, rows: previewRows(res.drafts, titles) });
      })
      .catch((e: unknown) => { if (live) setPhase({ kind: "error", message: e instanceof Error ? e.message : String(e) }); });
    return () => { live = false; };
  }, [noteId, text, attempt]);

  const retry = () => { setPhase({ kind: "loading" }); setAttempt((n) => n + 1); };
  const source = text ? "the selected text" : `“${noteTitle || "Untitled"}”`;

  return (
    <ModalShell
      open
      onClose={onClose}
      size="md"
      scrollable
      title="Turn into tasks"
      description={`Review the tasks proposed from ${source} before any are created`}
      subtitle={phase.kind === "review" ? `From ${source}. Nothing is created until you press Create.` : undefined}
    >
      <div className="px-5 pt-1 pb-4" data-testid="note-tasks-dialog">
        {phase.kind === "loading" && (
          <div role="status" className="flex items-center gap-2 py-6 text-sm text-[var(--text-tertiary)]">
            <Spinner size={12} tone="accent" /> Reading {source}…
          </div>
        )}
        {phase.kind === "error" && (
          <div className="flex flex-col items-start gap-2 py-4">
            <p role="alert" className="text-sm text-[var(--danger)]">{phase.message}</p>
            <Button variant="default" size="sm" onClick={retry}>Try again</Button>
          </div>
        )}
        {phase.kind === "empty" && (
          <div className="flex flex-col items-start gap-2 py-4">
            <p className="text-sm text-[var(--text-secondary)]">No tasks found in {source}.</p>
            <Button variant="default" size="sm" onClick={onClose}>Close</Button>
          </div>
        )}
        {phase.kind === "review" && (
          <TaskDraftPreview
            rows={phase.rows}
            onRowsChange={(rows) => setPhase({ ...phase, rows })}
            destination={projectName ? `${projectName} · linked to this note` : "Linked to this note"}
            onDismiss={onClose}
            onCreate={(drafts) => {
              const cardIds = createPreviewTasks(useCairnStore.getState(), { projectId: phase.projectId, linkNoteId: noteId }, drafts);
              setPhase({ kind: "done", count: cardIds.length });
            }}
          />
        )}
        {phase.kind === "done" && (
          <div className="flex flex-col items-start gap-2 py-4">
            <p data-testid="note-tasks-done" className="text-sm text-[var(--text-primary)]">
              {phase.count === 1 ? "Created 1 task" : `Created ${phase.count} tasks`}{projectName ? ` in ${projectName}` : ""}, linked to this note.
            </p>
            <Button variant="accent" size="sm" autoFocus onClick={onClose}>Done</Button>
          </div>
        )}
      </div>
    </ModalShell>
  );
}
