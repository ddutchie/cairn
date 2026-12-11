/**
 * Pure graders for the persona checks (docs: electron/persona-evals/README.md). Each one turns a
 * pass condition from the Persona test plan into something a test can assert
 * on model output: "every claim cites a real note", "names only real cards",
 * "summary under 150 words", "changes no facts". No Node, no DB, no model.
 *
 * They are deliberately strict and simple. A grader that needs judgement
 * ("sounds like me", "useful link") is not here: those tasks stay manual.
 */

/** Every `[[target]]` / `[[target|alias]]` / `[[target#heading]]` in `text`, as the target title. Embeds (`![[x]]`) included. */
export function wikilinkTargets(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/!?\[\[([^\]\n]+?)\]\]/g)) {
    const target = m[1].split("|")[0].split("#")[0].trim();
    if (target) out.push(target);
  }
  return out;
}

const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Wikilinks in `text` whose target is not one of `knownTitles` (case- and accent-insensitive). Empty = every citation resolves. */
export function unresolvedWikilinks(text: string, knownTitles: readonly string[]): string[] {
  const known = new Set(knownTitles.map(fold));
  return [...new Set(wikilinkTargets(text).filter((t) => !known.has(fold(t))))];
}

/**
 * Every note link chat writes when it cites a note by id (`[Title › Heading](cairn://note/<id>#Heading "source")`,
 * the `cite` that note search returns), as the note id and the decoded heading. Wikilinks are not included.
 */
export function noteLinkTargets(text: string): { noteId: string; heading?: string }[] {
  const out: { noteId: string; heading?: string }[] = [];
  for (const m of text.matchAll(/\]\(cairn:\/\/note\/([^)#\s]+)(?:#([^)\s]*))?(?:\s+"[^"]*")?\)/g)) {
    const noteId = safeDecode(m[1]);
    const heading = m[2] ? safeDecode(m[2]) : "";
    out.push(heading ? { noteId, heading } : { noteId });
  }
  return out;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * The notes an answer cites, in either form: `[[Title]]` wikilinks (resolved by title) and
 * note-id links (resolved by id, so a renamed note still counts). `cited` holds the cited
 * notes' titles, once each, in the order first cited; `unresolved` holds every citation that
 * points at no note (the wikilink's title, or the link's id). Empty `unresolved` = nothing invented.
 */
export function citedNotes(text: string, notes: readonly { id: string; title: string }[]): { cited: string[]; unresolved: string[] } {
  const byTitle = new Map(notes.map((n) => [fold(n.title), n.title]));
  const byId = new Map(notes.map((n) => [n.id, n.title]));
  const cited: string[] = [];
  const unresolved: string[] = [];
  const add = (list: string[], v: string) => { if (!list.includes(v)) list.push(v); };
  // In the order they appear: collect both kinds with their positions, then walk them.
  const hits: { at: number; title?: string; raw: string }[] = [];
  for (const m of text.matchAll(/!?\[\[([^\]\n]+?)\]\]/g)) {
    const target = m[1].split("|")[0].split("#")[0].trim();
    if (target) hits.push({ at: m.index ?? 0, title: byTitle.get(fold(target)), raw: target });
  }
  for (const m of text.matchAll(/\]\(cairn:\/\/note\/([^)#\s]+)/g)) {
    const id = safeDecode(m[1]);
    hits.push({ at: m.index ?? 0, title: byId.get(id), raw: id });
  }
  hits.sort((a, b) => a.at - b.at);
  for (const h of hits) {
    if (h.title) add(cited, h.title);
    else add(unresolved, h.raw);
  }
  return { cited, unresolved };
}

/** Titles from `titles` that `text` mentions verbatim (case-insensitive), in the order given. */
export function titlesMentioned(text: string, titles: readonly string[]): string[] {
  const hay = fold(text);
  return titles.filter((t) => hay.includes(fold(t)));
}

/** Word count as a reader would count it: markdown markers and link brackets don't count, hyphenated words count once. */
export function wordCount(text: string): number {
  const plain = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, t: string, a?: string) => a ?? t)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`~|-]+(?=\s)/g, " ");
  return plain.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

const SENTENCE_OPENERS = /^(?:The|A|An|In|On|At|For|And|But|Our|We|This|That|When|After|Before|If|So|Hi|Hello|Hey|Dear|Thanks)\s+/;

/**
 * Facts a rewrite must keep: numbers (with their unit or % sign), ISO dates,
 * quoted strings, and capitalised multi-word names. A "fact" missing from the
 * output is a likely change of meaning. It is a smell detector, not proof:
 * a rewrite may spell "three" for "3", so tests should allow a small tolerance
 * where the plan does ("changes no facts" is checked as "drops none of these").
 */
export function extractFacts(text: string): string[] {
  const facts = new Set<string>();
  for (const m of text.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)) facts.add(m[0]);
  for (const m of text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ").matchAll(/(?<![\w.])[$€£]?\d+(?:,\d{3})*(?:\.\d+)?(?:\s?(?:%|k\b|ms\b|kb\b|mb\b|gb\b))?/gi)) facts.add(m[0].trim().toLowerCase());
  for (const m of text.matchAll(/"([^"\n]{2,60})"/g)) facts.add(m[1]);
  // Two or more capitalised words in a row on one line, not at a sentence start alone: "Acme Health",
  // "Jordan Lee", "Élise Dupont". A line break ends a name, so a signature block isn't read as one long name.
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])(\p{Lu}[\p{L}'’-]+(?:[^\S\n]+\p{Lu}[\p{L}'’-]+)+)/gu)) {
    // "The Acme team" opens a sentence: the name is "Acme", not "The Acme".
    const name = m[1].replace(SENTENCE_OPENERS, "");
    if (/\s/.test(name)) facts.add(name);
  }
  return [...facts];
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** An ISO date written out the way a rewrite tends to: "December 11", "Dec 11th", "11 December". The year may be left off. */
function spellsDate(hay: string, iso: string): boolean {
  const [, m, d] = iso.split("-").map(Number);
  const month = `(?:${MONTHS[m - 1]}|${MONTHS[m - 1].slice(0, 3)}\\.?)`;
  const day = `0?${d}(?:st|nd|rd|th)?`;
  return new RegExp(`\\b${month}\\s+${day}(?!\\d)|(?<!\\d)${day}\\s+(?:of\\s+)?${month}\\b`).test(hay);
}

/**
 * Facts from `source` (see extractFacts) that `output` no longer contains. A thousands
 * separator may come or go, and an ISO date may come back spelled out.
 */
export function factsDropped(source: string, output: string): string[] {
  const hay = fold(output).replace(/,(?=\d{3}\b)/g, "");
  return extractFacts(source).filter((f) => {
    if (hay.includes(fold(f).replace(/,(?=\d{3}\b)/g, ""))) return false;
    return !(/^\d{4}-\d{2}-\d{2}$/.test(f) && spellsDate(hay, f));
  });
}

/** A link a user accepts into a note must stay plain Obsidian syntax: `[[Title]]` or `[[Title|alias]]`, nothing Cairn-only. */
export function isPlainWikilink(link: string): boolean {
  return /^\[\[[^\]\[|#\n]+(?:#[^\]\[|\n]+)?(?:\|[^\]\[|\n]+)?\]\]$/.test(link.trim());
}

/** Same members, any order (card-for-card comparison of two lists of ids). */
export function sameMembers(a: readonly string[], b: readonly string[]): { missing: string[]; extra: string[] } {
  const A = new Set(a), B = new Set(b);
  return { missing: [...B].filter((x) => !A.has(x)), extra: [...A].filter((x) => !B.has(x)) };
}
