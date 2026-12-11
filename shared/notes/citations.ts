/**
 * Citations in chat answers.
 *
 * Note search hands the model a ready-made `cite` link per hit
 * (`[Title › Heading](cairn://note/<id>#Heading "source")`, see passages.ts).
 * The `"source"` link title is what marks a link as a citation rather than an
 * ordinary mention of a note, so both apps can show citations as numbered
 * chips with a Sources list, and leave other note links as they are.
 *
 * This file reads those links back out of an answer, and reads the notes a
 * turn actually searched or opened out of its tool calls, so a chip can show
 * the passage it came from and flag a note the turn never read.
 *
 * Pure, no platform deps.
 */

/** The link title that marks a note link as a citation. */
export const CITE_LINK_TITLE = "source";

const NOTE_SCHEME = "cairn://note/";

export interface NoteHref {
  noteId: string;
  heading?: string;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** The note id and heading of a `cairn://note/<id>#<heading>` link, or null for any other link. */
export function parseNoteHref(href: string | undefined | null): NoteHref | null {
  if (!href?.startsWith(NOTE_SCHEME)) return null;
  const rest = href.slice(NOTE_SCHEME.length);
  const hash = rest.indexOf("#");
  const noteId = safeDecode(hash === -1 ? rest : rest.slice(0, hash));
  if (!noteId) return null;
  const heading = hash === -1 ? "" : safeDecode(rest.slice(hash + 1)).trim();
  return heading ? { noteId, heading } : { noteId };
}

export interface Citation extends NoteHref {
  /** 1-based, in the order sources are first cited in the answer. */
  n: number;
  /** The link's own text, usually "Title › Heading". */
  label: string;
  /** The link target as written, so a chip can be matched back to its number. */
  href: string;
}

// A markdown link whose title is "source": [label](cairn://note/... "source").
const CITE_LINK = /\[((?:\\.|[^\]\\\n])*)\]\((cairn:\/\/note\/[^)\s]+)\s+"source"\)/g;

function unescapeLabel(s: string): string {
  return s.replace(/\\([\\[\]])/g, "$1").trim();
}

/** A stable key for one source: the note and the section cited, so two sections of a note are two sources. */
export function citationKey(c: NoteHref): string {
  return `${c.noteId}#${(c.heading ?? "").toLowerCase()}`;
}

/**
 * The sources an answer cites, numbered in the order each is first cited.
 * Citing the same note and section again reuses its number. While an answer
 * streams, numbers already given never change.
 */
export function collectCitations(markdown: string): Citation[] {
  const out: Citation[] = [];
  const seen = new Set<string>();
  for (const m of markdown.matchAll(CITE_LINK)) {
    const parsed = parseNoteHref(m[2]);
    if (!parsed) continue;
    const key = citationKey(parsed);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...parsed, n: out.length + 1, label: unescapeLabel(m[1]), href: m[2] });
  }
  return out;
}

/** The citation a link stands for, given the link's target and title, or null when it isn't one. */
export function citationFor(citations: readonly Citation[], href: string | undefined, title: string | undefined | null): Citation | null {
  if (title !== CITE_LINK_TITLE) return null;
  const parsed = parseNoteHref(href);
  if (!parsed) return null;
  const key = citationKey(parsed);
  return citations.find((c) => citationKey(c) === key) ?? null;
}

/**
 * For renderers that can't draw a chip from a link (the iPhone's native
 * markdown): each citation becomes a short numbered link `[1](<scheme><id>#heading)`
 * and a Sources list of ordinary note links is added at the end. `scheme` lets
 * the caller give the numbers their own link style; it defaults to the note scheme.
 */
export function citationsToNumberedLinks(markdown: string, scheme = NOTE_SCHEME): string {
  const citations = collectCitations(markdown);
  if (citations.length === 0) return markdown;
  const target = (c: NoteHref, base = scheme) =>
    `${base}${encodeURIComponent(c.noteId)}${c.heading ? `#${encodeURIComponent(c.heading)}` : ""}`.replace(/\(/g, "%28").replace(/\)/g, "%29");
  const body = markdown.replace(CITE_LINK, (whole, _label: string, href: string) => {
    const parsed = parseNoteHref(href);
    const c = parsed ? citations.find((x) => citationKey(x) === citationKey(parsed)) : undefined;
    return c ? `[${c.n}](${target(c)})` : whole;
  });
  const escape = (s: string) => s.replace(/([\\[\]])/g, "\\$1");
  const list = citations.map((c) => `${c.n}. [${escape(c.label)}](${target(c, NOTE_SCHEME)})`).join("\n");
  return `${body.trimEnd()}\n\n**Sources**\n\n${list}\n`;
}

// ── What a turn read ─────────────────────────────────────────────────────────

export interface TurnSource {
  noteId: string;
  title?: string;
  /** Passages search returned for this note, by section heading ("" before the first heading). */
  passages: Map<string, string>;
}

/** Note tools whose results name notes the model read. */
const SEARCH_TOOLS = new Set(["search_notes", "search_notes_semantic"]);
const READ_TOOLS = new Set(["get_item", "get_note"]);

interface ToolCallLike {
  name: string;
  output?: string;
  ok?: boolean;
  running?: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function hitsOf(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.filter(isRecord);
  if (isRecord(value)) {
    for (const key of ["results", "hits", "notes", "items"]) {
      if (Array.isArray(value[key])) return (value[key] as unknown[]).filter(isRecord);
    }
    return [value];
  }
  return [];
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/**
 * The notes a turn searched or opened, from its tool calls: each with the
 * passages search returned for it. A result cut short in the transcript still
 * yields the note ids its `cite` links name, without passages.
 */
export function collectTurnSources(toolCalls: readonly ToolCallLike[] | undefined): Map<string, TurnSource> {
  const sources = new Map<string, TurnSource>();
  const source = (noteId: string, title?: string) => {
    let s = sources.get(noteId);
    if (!s) {
      s = { noteId, title, passages: new Map() };
      sources.set(noteId, s);
    } else if (!s.title && title) s.title = title;
    return s;
  };
  for (const call of toolCalls ?? []) {
    if (call.running || call.ok === false || !call.output) continue;
    // MCP clients prefix tool names (`mcp__cairn__search_notes`).
    const name = call.name.split("__").pop() ?? call.name;
    const isSearch = SEARCH_TOOLS.has(name);
    if (!isSearch && !READ_TOOLS.has(name)) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(call.output);
    } catch {
      parsed = undefined;
    }
    if (parsed === undefined) {
      // Cut short: keep what the cite links name.
      for (const m of call.output.matchAll(/cairn:\/\/note\/([^#)\s"\\]+)/g)) source(safeDecode(m[1]));
      continue;
    }
    for (const hit of hitsOf(parsed)) {
      const cite = parseNoteHref(/\((cairn:\/\/note\/[^)\s]+)/.exec(str(hit.cite) ?? "")?.[1]);
      const id = cite?.noteId ?? str(hit.id) ?? str(hit.noteId);
      if (!id) continue;
      const s = source(id, str(hit.title));
      const passage = str(hit.passage);
      if (isSearch && passage) s.passages.set((str(hit.heading) ?? cite?.heading ?? "").toLowerCase(), passage);
    }
  }
  return sources;
}

/** The passage a turn's search returned for a cited section, if it has one. */
export function passageFor(sources: ReadonlyMap<string, TurnSource>, c: NoteHref): string | undefined {
  const s = sources.get(c.noteId);
  if (!s) return undefined;
  return s.passages.get((c.heading ?? "").toLowerCase()) ?? (s.passages.size === 1 ? [...s.passages.values()][0] : undefined);
}
