/**
 * Wikilink (`[[Note Title]]`) parsing — the single source of truth for the
 * renderer, the Electron main process (backlinks, auto-relationships), the MCP
 * server and mobile. Pure, no platform deps.
 *
 * `WIKILINK_RE` is a global regex; callers that loop with `exec` should build
 * their own instance (`new RegExp(WIKILINK_RE.source, "g")`) or reset
 * `lastIndex`, since the exported object's state is shared module-wide.
 */

/** Matches `[[Title]]` — capture group 1 is the (untrimmed) title.
 * Titles may contain single `[`/`]` (e.g. `[[Project [WIP]]]`) but not
 * `[[`, newlines or `]]`. The closing `]]` must not be followed by another `]`
 * (so a title ending in `]` + its `]]` close — three `]` in a row — resolves
 * to the full title rather than truncating the final `]`); four or more `]`
 * in a row is malformed and does not match. */
export const WIKILINK_RE = /\[\[((?:(?!\[\[)(?!\]\])[^\n])+?\]?)\]\](?!\])/g;

export interface WikilinkMatch {
  /** Full raw match including brackets, e.g. `[[My Note]]` */
  raw: string;
  /** Inner title text, trimmed */
  title: string;
  /** Start index (character offset in the source string) */
  index: number;
  /** End index (exclusive) */
  end: number;
}

/**
 * Extract all `[[Title]]` wikilinks from a markdown string, in source order.
 * Empty `[[ ]]` links are skipped.
 */
export function parseWikilinks(content: string): WikilinkMatch[] {
  const results: WikilinkMatch[] = [];
  const re = new RegExp(WIKILINK_RE.source, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    const title = m[1].trim();
    if (title.length === 0) continue;
    results.push({ raw: m[0], title, index: m.index, end: m.index + m[0].length });
  }
  return results;
}

/**
 * Split the inside of `[[Title|shown text]]` into the title it links to and the
 * text to show. `\|` is accepted too, for links written inside tables.
 */
export function splitWikilink(inner: string): { target: string; label: string } {
  const full = inner.trim();
  const m = /^(.+?)\\?\|(.*)$/.exec(full);
  const target = m?.[1].trim();
  if (!m || !target) return { target: full, label: full };
  return { target, label: m[2].trim() || target };
}

/**
 * Resolve a wikilink with the caller's title lookup. The whole text is tried
 * first, so a title that itself contains "|" keeps working.
 */
export function resolveWikilinkRef<T>(
  inner: string,
  find: (title: string) => T | null | undefined,
): { hit: T | undefined; target: string; label: string } {
  const full = inner.trim();
  const whole = find(full);
  if (whole != null) return { hit: whole, target: full, label: full };
  const { target, label } = splitWikilink(full);
  return { hit: (target === full ? undefined : find(target)) ?? undefined, target, label };
}

/** True when `content` contains a wikilink to `title` (case-insensitive). */
export function linksToTitle(content: string, title: string): boolean {
  const wanted = title.toLowerCase();
  return parseWikilinks(content).some(
    (l) => l.title.toLowerCase() === wanted || splitWikilink(l.title).target.toLowerCase() === wanted,
  );
}
