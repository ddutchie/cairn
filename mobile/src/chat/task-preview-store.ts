import type { TaskPreviewRow } from "@cairn/shared/capture/note-tasks";
import type { CaptureTaskDraft } from "@cairn/shared/capture/types";
import type { PendingConfirm } from "./confirm-store";
import { createPendingSlot } from "./pending-slot";

/**
 * The `propose_tasks` preview the running turn is waiting on. The tool's run
 * awaits `askTaskPreview`, the chat screen renders the card from
 * `usePendingTaskPreview`, and the card settles it with the drafts the user kept
 * (`createFromPreview`) or `dismissTaskPreview`. Nothing is created until then.
 */
export interface TaskPreviewRequest {
  projectName: string;
  /** The note the cards will link to, when there is one. */
  noteTitle?: string;
  rows: TaskPreviewRow[];
}

export type PendingTaskPreview = TaskPreviewRequest & { id: number };

export type TaskPreviewOutcome = { drafts: CaptureTaskDraft[] } | { dismissed: true };

const slot = createPendingSlot<TaskPreviewRequest, TaskPreviewOutcome>({ dismissed: true });

/** Edits made in the open card, kept here so they survive the transcript remounting on resume. */
const edits = new Map<number, TaskPreviewRow[]>();
export const getPreviewRows = (pending: PendingTaskPreview): TaskPreviewRow[] => edits.get(pending.id) ?? pending.rows;
export const setPreviewRows = (id: number, rows: TaskPreviewRow[]): void => { edits.set(id, rows); };

export const askTaskPreview = (req: TaskPreviewRequest): Promise<TaskPreviewOutcome> => {
  edits.clear();
  return slot.ask(req);
};
export const createFromPreview = (drafts: CaptureTaskDraft[]): boolean => {
  const settled = slot.settle({ drafts });
  if (settled) edits.clear();
  return settled;
};
/** Close the card without creating anything (Dismiss, Clear chat, a spoken no, leaving the screen). */
export const dismissTaskPreview = (): boolean => {
  const settled = slot.cancel();
  if (settled) edits.clear();
  return settled;
};
export const usePendingTaskPreview: () => PendingTaskPreview | null = slot.usePending;

/**
 * The open preview as a card the voice can read out: it says the tasks need a
 * tap, and a spoken no dismisses them. The id is negated so it never matches a
 * confirm card's id (both slots count from 1).
 */
export function taskPreviewVoiceCard(pending: PendingTaskPreview): PendingConfirm {
  const n = pending.rows.length;
  const titles = pending.rows.slice(0, 5).map((r) => r.title).join(", ");
  const more = n > 5 ? `, and ${n - 5} more` : "";
  return {
    id: -pending.id,
    title: `Create ${n === 1 ? "this task" : `${n} tasks`} in ${pending.projectName}?`,
    detail: `${titles}${more}`,
    confirmLabel: n === 1 ? "Create task" : `Create ${n} tasks`,
    tone: "neutral",
  };
}
