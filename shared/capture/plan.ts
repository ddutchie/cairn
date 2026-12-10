import type { CaptureNoteDraft, CaptureProposal, CaptureTaskDraft } from "./types";

/**
 * What a confirmed proposal writes into a project. A project with no board
 * columns can't hold tasks, so its tasks become a checklist in the note instead
 * of being dropped. Used by the mobile and desktop commits so both file alike.
 */
export function planCommit(
  proposal: Pick<CaptureProposal, "note" | "tasks">,
  hasColumns: boolean,
): { note: CaptureNoteDraft | null; tasks: CaptureTaskDraft[] } {
  if (hasColumns || proposal.tasks.length === 0) return { note: proposal.note, tasks: proposal.tasks };
  const checklist = proposal.tasks.map((t) => `- [ ] ${t.title}${t.dueDate ? ` (due ${t.dueDate})` : ""}`).join("\n");
  const note = proposal.note
    ? { ...proposal.note, body: `${proposal.note.body}\n\n${checklist}` }
    : { title: proposal.tasks[0].title, body: checklist };
  return { note, tasks: [] };
}
