/**
 * Passages and citations for note search results.
 *
 * Search returns the part of a note that matched (a section, cut to a short
 * passage) plus a ready-made citation link the chat can paste after a claim.
 * The link points at the note's ID (`cairn://note/<id>#<heading>`), which the
 * chat already renders as a "Title › Heading" link that opens the note at that
 * heading, so renaming the note doesn't break it.
 *
 * Sections are split exactly like the embedding index (`splitIntoSections`),
 * so a semantic hit's `sectionTitle` names one of these sections.
 *
 * Pure, no platform deps.
 */
import { splitIntoSections, type NoteSection } from "./sections";
import { queryTerms } from "./text";
import { CITE_LINK_TITLE } from "./citations";

/** Longest passage returned for one hit, in characters. */
export const PASSAGE_MAX_CHARS = 400;

export interface NotePassage {
  /** The section heading the passage sits under; absent for text before the first heading. */
  heading?: string;
  /** Up to PASSAGE_MAX_CHARS of the section's markdown, with "…" where it was cut. */
  text: string;
}

function termHits(text: string, terms: string[]): number {
  const lower = text.toLowerCase();
  let hits = 0;
  for (const t of terms) if (lower.includes(t)) hits++;
  return hits;
}

/**
 * The section of a note a search hit should quote: the section named
 * `sectionTitle` (the semantic index's best section) when there is one, else
 * the section with the most query words, else the first.
 */
function pickSection(sections: NoteSection[], terms: string[], sectionTitle?: string): NoteSection {
  let pool = sections;
  if (sectionTitle) {
    const named = sections.filter((s) => s.title.trim().toLowerCase() === sectionTitle.trim().toLowerCase());
    if (named.length > 0) pool = named;
  }
  let best = pool[0];
  let bestHits = -1;
  for (const s of pool) {
    const hits = termHits(`${s.title}\n${s.text}`, terms);
    if (hits > bestHits) {
      best = s;
      bestHits = hits;
    }
  }
  return best;
}

/** Cut `text` to `max` characters around the first query word, on word boundaries. */
export function trimPassage(text: string, terms: string[], max = PASSAGE_MAX_CHARS): string {
  const clean = text.replace(/\n{3,}/g, "\n\n").trim();
  if (clean.length <= max) return clean;
  const lower = clean.toLowerCase();
  let at = -1;
  for (const t of terms) {
    const i = lower.indexOf(t);
    if (i !== -1 && (at === -1 || i < at)) at = i;
  }
  // Start a little before the first match so the sentence reads, or at the top.
  let start = at <= max / 4 ? 0 : at - Math.floor(max / 4);
  if (start > 0) {
    const space = clean.lastIndexOf(" ", start);
    start = space > 0 && start - space < 40 ? space + 1 : start;
  }
  let end = Math.min(clean.length, start + max);
  if (end < clean.length) {
    const space = clean.lastIndexOf(" ", end);
    if (space > start + max / 2) end = space;
  }
  return `${start > 0 ? "…" : ""}${clean.slice(start, end).trim()}${end < clean.length ? "…" : ""}`;
}

/**
 * The passage of a note that answers `query`. Returns null for an empty note.
 * A heading equal to the note's own title (a note that opens with `# Title`)
 * is dropped, since it adds nothing to the citation.
 */
export function notePassage(
  title: string,
  content: string,
  opts: { query?: string; sectionTitle?: string } = {},
): NotePassage | null {
  const sections = splitIntoSections(title, content);
  if (sections.length === 0) return null;
  const terms = queryTerms(opts.query ?? "").map((t) => t.toLowerCase());
  const section = pickSection(sections, terms, opts.sectionTitle);
  const heading = section.title.trim();
  const sameAsTitle = heading.toLowerCase() === (title || "Untitled").trim().toLowerCase();
  return {
    ...(sameAsTitle ? {} : { heading }),
    text: trimPassage(section.text, terms),
  };
}

/** Percent-encode for a markdown link target: also `(` and `)`, which would end it. */
function encodeLinkPart(s: string): string {
  return encodeURIComponent(s).replace(/\(/g, "%28").replace(/\)/g, "%29");
}

/** Link text can't hold unescaped brackets or line breaks. */
function escapeLinkText(s: string): string {
  return s.replace(/\s+/g, " ").replace(/([\\[\]])/g, "\\$1").trim();
}

/**
 * A citation for a note (and optionally one of its headings), keyed by the
 * note's ID: `[Title › Heading](cairn://note/<id>#Heading "source")`. The
 * "source" link title marks it as a citation, so chat shows it as a numbered
 * chip that opens the note at that heading; it keeps working after the note is
 * renamed.
 */
export function noteCitation(noteId: string, title: string, heading?: string): string {
  const label = heading ? `${title} › ${heading}` : title;
  const href = `cairn://note/${encodeLinkPart(noteId)}${heading ? `#${encodeLinkPart(heading)}` : ""}`;
  return `[${escapeLinkText(label || "Untitled")}](${href} "${CITE_LINK_TITLE}")`;
}

/** The fields a search hit gains: the passage, its heading, and its citation. */
export function citedPassage(
  noteId: string,
  title: string,
  content: string,
  opts: { query?: string; sectionTitle?: string } = {},
): { passage: string; heading?: string; cite: string } | null {
  const p = notePassage(title, content, opts);
  if (!p) return null;
  return {
    passage: p.text,
    ...(p.heading ? { heading: p.heading } : {}),
    cite: noteCitation(noteId, title, p.heading),
  };
}
