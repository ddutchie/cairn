/**
 * Hand-off for "open this note at a heading" (`[[Note#Heading]]`). Like
 * note-find: the editor may not be mounted yet, so the request is parked here
 * and consumed by the editor for that note.
 */
import { replaceEmojiCodes } from "../../shared/notes/emoji";

export const NOTE_HEADING_EVENT = "cairn:note-heading";

let pending: { noteId: string | null; heading: string } | null = null;

/** Ask the editor showing `noteId` (or the open note when null) to scroll to `heading`. */
export function requestNoteHeading(noteId: string | null, heading: string): void {
  pending = { noteId, heading };
  if (typeof window !== "undefined") window.dispatchEvent(new Event(NOTE_HEADING_EVENT));
}

/** Take the parked request if it targets `noteId`. */
export function consumeNoteHeading(noteId: string): string | null {
  if (!pending || (pending.noteId !== null && pending.noteId !== noteId)) return null;
  const { heading } = pending;
  pending = null;
  return heading;
}

/** Compare headings by their words: markup, case and spacing don't matter. */
export function headingKey(text: string): string {
  return replaceEmojiCodes(text).replace(/[*_`~=[\]]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

/** 1-based line of the heading in markdown source (skipping fenced code), or null. */
export function findHeadingLine(markdown: string, heading: string): number | null {
  const wanted = headingKey(heading);
  let fenced = false;
  const lines = markdown.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) fenced = !fenced;
    const m = fenced ? null : /^#{1,6}\s+(.*?)\s*#*$/.exec(lines[i]);
    if (m && headingKey(m[1]) === wanted) return i + 1;
  }
  return null;
}
