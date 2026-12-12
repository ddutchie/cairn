/**
 * iPhone side of "turn a note into tasks" and chat's `propose_tasks`: the
 * proposed cards wait in a preview, and only the ones the user keeps are made.
 * The prompt, reply parsing and preview rows are shared with the desktop
 * (`shared/capture/note-tasks.ts`); this file reads and writes the phone's DB.
 */
import { createTask, deleteCard, getNote, linkNoteToTask, listCards, listColumns, listProjects, updateTask } from "@/db/queries";
import { columnIdFor } from "@cairn/shared/capture/proposal";
import { buildNoteTasksPrompt, parseNoteTasksReply } from "@cairn/shared/capture/note-tasks";
import type { CaptureTaskDraft, ColumnType } from "@cairn/shared/capture/types";
import { aiExcludedNoteIds } from "@cairn/shared/agent/ai-privacy";
import { agentHiddenNoteIds } from "@cairn/shared/people/queries";
import { peopleDb } from "@/db/people";

const missingTable = (e: unknown) => /no such table/i.test(e instanceof Error ? e.message : String(e));

/**
 * True for a note that must not be sent to AI: tagged no-ai, or the persona
 * note of someone marked private from agents. A missing People table only
 * drops the persona half; any other failure counts as hidden (never fail open).
 */
export function noteIsHiddenFromAi(noteId: string): boolean {
  try {
    return agentHiddenNoteIds(peopleDb()).has(noteId);
  } catch (e) {
    if (!missingTable(e)) return true;
    try {
      return aiExcludedNoteIds(peopleDb()).has(noteId);
    } catch (e2) {
      return !missingTable(e2);
    }
  }
}

/** Today on this phone's clock, YYYY-MM-DD. */
export function phoneToday(d = new Date()): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

/** Titles of the live cards in a project, for the preview's "already on the board" marks. */
export function projectTaskTitles(projectId: string): string[] {
  return listCards(projectId).map((c) => c.title);
}

export interface PreviewTarget {
  projectId: string;
  /** Every created card links to this note. */
  linkNoteId?: string;
  /** Column for drafts that don't name one (default Backlog, else the first column). */
  columnType?: ColumnType;
}

/**
 * Create the kept drafts. Each lands in its column, gets its due date and the
 * note link. If any write throws, the cards already made are removed before
 * the error is rethrown, so a failed create never leaves half the list behind.
 */
export function createKeptTasks(target: PreviewTarget, drafts: readonly CaptureTaskDraft[]): string[] {
  if (drafts.length === 0) return [];
  const project = listProjects().find((p) => p.id === target.projectId);
  if (!project) throw new Error("That project no longer exists.");
  const columns = listColumns(project.id);
  if (columns.length === 0) throw new Error(`“${project.name}” has no board columns to add tasks to.`);
  const board = { id: project.id, name: project.name, columns: columns.map((c) => ({ id: c.id, name: c.name, type: c.type })) };
  const made: string[] = [];
  try {
    for (const d of drafts) {
      const columnId = columnIdFor(board, d.columnType ?? target.columnType ?? "backlog");
      if (!columnId) continue;
      const id = createTask(project.id, columnId, d.title, { description: d.description, priority: d.priority });
      made.push(id);
      if (d.dueDate) updateTask(id, { dueDate: d.dueDate });
      if (target.linkNoteId) linkNoteToTask(target.linkNoteId, id);
    }
    return made;
  } catch (e) {
    for (const id of made) deleteCard(id);
    throw e;
  }
}

export interface NoteTaskProposal {
  projectId: string;
  projectName: string;
  drafts: CaptureTaskDraft[];
}

/**
 * Ask the AI once for task drafts from a note. Writes nothing. `ask` is the
 * phone's one-shot text completion (`runTextAction`), passed in for tests.
 */
export async function proposeTasksFromNote(
  noteId: string,
  ask: (prompt: string) => Promise<string>,
  now = new Date(),
): Promise<NoteTaskProposal> {
  const note = getNote(noteId);
  if (!note) throw new Error("That note no longer exists.");
  if (noteIsHiddenFromAi(note.id)) throw new Error("This note is kept away from AI, so Cairn won't send it.");
  const text = (note.content ?? "").trim();
  if (!text) throw new Error("There's nothing in this note to turn into tasks yet.");
  const project = listProjects().find((p) => p.id === note.project_id);
  if (!project) throw new Error("This note's project no longer exists.");
  const today = phoneToday(now);
  const reply = await ask(buildNoteTasksPrompt({ title: note.title ?? "Untitled", text, today, existingTitles: projectTaskTitles(project.id) }));
  const drafts = parseNoteTasksReply(reply, today);
  if (!drafts) throw new Error("The AI reply wasn't a task list. Try again.");
  return { projectId: project.id, projectName: project.name, drafts };
}
