/**
 * Desktop "turn a note into tasks" (`ai:tasks:proposeFromNote`): asks the saved
 * AI connection once for task drafts from a note, or from the part of it the
 * user selected. Reads only. The renderer shows the drafts in a preview and
 * creates the cards the user keeps, the same way Quick Capture does.
 */
import type Database from "better-sqlite3";
import { getNoteById } from "../db/notes-queries";
import { agentHiddenNoteIds } from "../db/people-queries";
import { getCards } from "../db/board-queries";
import { localDate } from "../../shared/today/brief";
import { buildNoteTasksPrompt, parseNoteTasksReply } from "../../shared/capture/note-tasks";
import type { CaptureTaskDraft } from "../../shared/capture/types";

export interface NoteTasksRequest {
  noteId: string;
  /** The selected text, when the user picked part of the note. */
  text?: string;
}

export interface NoteTasksResult {
  noteId: string;
  projectId: string;
  drafts: CaptureTaskDraft[];
}

export interface NoteTasksDeps {
  /** One model call; null when AI isn't set up. */
  ask: (prompt: string) => Promise<string | null>;
  now?: () => Date;
}

export async function proposeNoteTasks(db: Database.Database, req: NoteTasksRequest, deps: NoteTasksDeps): Promise<NoteTasksResult> {
  const note = getNoteById(db, req.noteId);
  if (!note) throw new Error("That note no longer exists.");
  if (agentHiddenNoteIds(db).has(note.id)) throw new Error("This note is tagged #no-ai, so Cairn doesn't send it to AI.");
  const text = (req.text?.trim() || note.content || note.contentText || "").trim();
  if (!text) throw new Error("There's nothing in this note to turn into tasks yet.");
  const today = localDate(deps.now?.() ?? new Date());
  const existingTitles = getCards(db, { projectId: note.projectId }).filter((c) => !c.archivedAt).map((c) => c.title);
  const reply = await deps.ask(buildNoteTasksPrompt({ title: note.title, text, today, existingTitles }));
  if (reply === null) throw new Error("Set up an AI connection in Settings → AI to turn notes into tasks.");
  const drafts = parseNoteTasksReply(reply, today);
  if (!drafts) throw new Error("The AI reply wasn't a task list. Try again.");
  return { noteId: note.id, projectId: note.projectId, drafts };
}
