/**
 * Hand-off for "open this note at a heading" (`[[Note#Heading]]`). Like
 * note-find: the editor may not be mounted yet, so the request is parked here
 * and picked up by the editor for that note.
 */
import { stepFence, type Fence } from "../../shared/notes/code";
import { stripComments } from "../../shared/notes/comments";
import { replaceEmojiCodes } from "../../shared/notes/emoji";
import { splitWikilink } from "../../shared/notes/wikilinks";

export const NOTE_HEADING_EVENT = "cairn:note-heading";

let pending: { noteId: string | null; heading: string } | null = null;

/** Ask the editor showing `noteId` (or the open note when null) to scroll to `heading`. */
export function requestNoteHeading(noteId: string | null, heading: string): void {
  pending = { noteId, heading };
  if (typeof window !== "undefined") window.dispatchEvent(new Event(NOTE_HEADING_EVENT));
}

/**
 * The parked request if it targets `noteId`. It stays parked until
 * `clearNoteHeading`, so a Read/Edit switch mid-way does not lose it.
 */
export function peekNoteHeading(noteId: string): string | null {
  if (!pending || (pending.noteId !== null && pending.noteId !== noteId)) return null;
  pending.noteId = noteId;
  return pending.heading;
}

export function clearNoteHeading(noteId: string): void {
  if (pending?.noteId === noteId) pending = null;
}

/** Compare headings by the words shown: markup, link targets, case and spacing don't matter. */
export function headingKey(text: string): string {
  return replaceEmojiCodes(text)
    .replace(/!?\[\[([^\]\n]+)\]\]/g, (_all, inner: string) => splitWikilink(inner).label)
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/[*_`~=[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** 1-based line of the heading in markdown source (skipping code and comments), or null. */
export function findHeadingLine(markdown: string, heading: string): number | null {
  const wanted = headingKey(heading);
  let fence: Fence = null;
  // Removing comments keeps line numbers.
  const lines = stripComments(markdown).split("\n");
  for (let i = 0; i < lines.length; i++) {
    const step = stepFence(lines[i], fence, true);
    fence = step.fence;
    const m = step.isFence || fence ? null : /^#{1,6}\s+(.*?)\s*#*$/.exec(lines[i]);
    if (m && headingKey(m[1]) === wanted) return i + 1;
  }
  return null;
}
