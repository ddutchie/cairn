/**
 * Desktop write side of "capture that files itself": turn a proposal the user
 * confirmed in Quick Capture into new notes, cards, tags and links through the
 * store, so the board and notes list update at once and each write goes over
 * IPC like any other edit. Always creates new rows, never edits an existing
 * note. Shares the no-board rule with mobile through `planCommit`.
 */
import { planCommit } from "../../../shared/capture/plan";
import { dropRelatedLinks } from "../../../shared/capture/proposal";
import type { CaptureProposal } from "../../../shared/capture/types";
import { TAG_PALETTE } from "@/lib/constants";
import type { BoardColumn, ID, Note, Tag, TaskCard } from "@/types";

/** Backlog first, then To Do, then the left-most column. */
export function captureColumn(columns: readonly BoardColumn[]): BoardColumn | undefined {
  const sorted = [...columns].sort((a, b) => a.order - b.order);
  return sorted.find((c) => c.type === "backlog") ?? sorted.find((c) => c.type === "todo") ?? sorted[0];
}

/** The store actions a commit needs (a narrow slice, so tests can pass a fake). */
export interface CaptureStore {
  projects: readonly { id: ID; name: string; workspaceId: ID }[];
  tags: readonly Tag[];
  getProjectColumns: (projectId: ID) => BoardColumn[];
  createTag: (workspaceId: ID, name: string, color?: string) => Tag;
  createNote: (projectId: ID, title: string, type?: Note["type"], folder?: string, content?: string) => Note;
  updateNote: (id: ID, patch: Partial<Note>) => void;
  deleteNote: (id: ID) => void;
  createCard: (columnId: ID, projectId: ID, title: string, extras?: { dueDate?: string }) => TaskCard;
  updateCard: (id: ID, patch: Partial<TaskCard>) => void;
  deleteCard: (id: ID) => void;
  linkNoteToCard: (noteId: ID, cardId: ID) => void;
}

export interface CaptureCommitResult {
  projectId: ID;
  projectName: string;
  noteId: ID | null;
  cardIds: ID[];
}

/** Existing workspace tags by name (case-insensitive), creating the missing ones. */
function resolveTagIds(store: CaptureStore, workspaceId: ID, names: readonly string[]): ID[] {
  const byName = new Map(store.tags.filter((t) => t.workspaceId === workspaceId).map((t) => [t.name.toLowerCase(), t.id]));
  const ids: ID[] = [];
  for (const name of names) {
    let id = byName.get(name.toLowerCase());
    if (!id) {
      const color = TAG_PALETTE[byName.size % TAG_PALETTE.length].color;
      id = store.createTag(workspaceId, name, color).id;
      byName.set(name.toLowerCase(), id);
    }
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * Write a confirmed proposal. If anything throws midway, what was already
 * created is removed again before rethrowing, so a failed capture never leaves
 * half a filing behind. Tags it created stay (they're harmless and reusable).
 */
export function commitCapture(store: CaptureStore, proposal: CaptureProposal): CaptureCommitResult {
  const project = store.projects.find((p) => p.id === proposal.projectId);
  if (!project) throw new Error("That project no longer exists.");
  const columns = store.getProjectColumns(project.id);
  const { note, tasks } = planCommit(proposal, columns.length > 0);

  const result: CaptureCommitResult = { projectId: project.id, projectName: project.name, noteId: null, cardIds: [] };
  try {
    const tagIds = resolveTagIds(store, project.workspaceId, proposal.tagNames);
    if (note) {
      const created = store.createNote(project.id, note.title.trim() || "Untitled", "note", "", note.body);
      result.noteId = created.id;
      if (tagIds.length > 0) store.updateNote(created.id, { tagIds });
    }
    for (const t of tasks) {
      const column = (t.columnType && columns.find((c) => c.type === t.columnType)) || captureColumn(columns);
      if (!column) continue;
      const card = store.createCard(column.id, project.id, t.title, t.dueDate ? { dueDate: t.dueDate } : undefined);
      result.cardIds.push(card.id);
      const patch: Partial<TaskCard> = {};
      if (t.description) patch.description = t.description;
      if (t.priority) patch.priority = t.priority;
      if (tagIds.length > 0) patch.tagIds = tagIds;
      if (Object.keys(patch).length > 0) store.updateCard(card.id, patch);
      if (result.noteId) store.linkNoteToCard(result.noteId, card.id);
      for (const linkId of proposal.linkNoteIds) store.linkNoteToCard(linkId, card.id);
    }
    return result;
  } catch (e) {
    undoCapture(store, result);
    throw e;
  }
}

/** What the user changed on Quick Capture's review step. */
export interface CaptureEdits {
  projectId: ID;
  noteTitle: string;
  /** Per proposed task: kept (true) or left out (false). */
  keepTask: readonly boolean[];
  tagNames: readonly string[];
  linkNoteIds: readonly string[];
}

/**
 * The proposal as the user left it on the review step. Links to notes that are
 * gone are dropped, and a link the user removed also leaves the note's
 * `Related:` line, so the saved note doesn't still link it.
 */
export function applyCaptureEdits(
  proposal: CaptureProposal,
  edits: CaptureEdits,
  noteTitles: ReadonlyMap<ID, string>,
): CaptureProposal {
  const links = edits.linkNoteIds.filter((id) => noteTitles.has(id));
  const removedTitles = proposal.linkNoteIds
    .filter((id) => !links.includes(id))
    .flatMap((id) => noteTitles.get(id) ?? []);
  const note = proposal.note
    ? { title: edits.noteTitle.trim() || proposal.note.title, body: dropRelatedLinks(proposal.note.body, removedTitles) }
    : null;
  return {
    ...proposal,
    projectId: edits.projectId,
    note,
    tasks: proposal.tasks.filter((_, i) => edits.keepTask[i] !== false),
    tagNames: [...edits.tagNames],
    linkNoteIds: links,
  };
}

/** Remove everything a commit created (the Undo on the saved line). */
export function undoCapture(store: Pick<CaptureStore, "deleteNote" | "deleteCard">, result: Pick<CaptureCommitResult, "noteId" | "cardIds">): void {
  for (const id of result.cardIds) store.deleteCard(id);
  if (result.noteId) store.deleteNote(result.noteId);
}

/** "a note and 2 cards", for the saved line. */
export function describeCommit(result: Pick<CaptureCommitResult, "noteId" | "cardIds">): string {
  const cards = result.cardIds.length === 1 ? "1 card" : `${result.cardIds.length} cards`;
  if (result.noteId && result.cardIds.length > 0) return `a note and ${cards}`;
  if (result.noteId) return "a note";
  return cards;
}
