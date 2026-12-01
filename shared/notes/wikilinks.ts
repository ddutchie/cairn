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

/** Split `Title#Heading` (or `#Heading`, a heading in the same note). */
export function splitHeading(target: string): { title: string; heading?: string } {
  const at = target.indexOf("#");
  const heading = at === -1 ? "" : target.slice(at + 1).trim();
  return heading ? { title: target.slice(0, at).trim(), heading } : { title: target };
}

/**
 * Resolve a wikilink with the caller's title lookup. The most literal reading
 * wins, so titles that themselves contain "|" or "#" keep working: the whole
 * text, then without the alias, then without the `#Heading`. A same-note link
 * (`[[#Heading]]`) has an empty `target` and no `hit`.
 */
export function resolveWikilinkRef<T>(
  inner: string,
  find: (title: string) => T | null | undefined,
): { hit: T | undefined; target: string; label: string; heading?: string } {
  const full = inner.trim();
  const whole = find(full);
  if (whole != null) return { hit: whole, target: full, label: full };

  const { target, label } = splitWikilink(full);
  const aliased = target !== full;
  const direct = aliased ? find(target) : undefined;
  if (direct != null) return { hit: direct, target, label };

  const { title, heading } = splitHeading(target);
  if (!heading) return { hit: undefined, target, label };
  const shown = aliased ? label : title ? `${title} › ${heading}` : heading;
  const hit = title ? find(title) ?? undefined : undefined;
  return { hit, target: title, label: shown, heading };
}

/**
 * True when `content` contains a wikilink that resolves to `title`
 * (case-insensitive). `isTitle` says which other (lower-cased) titles exist, so
 * `[[Home | Docs]]` is not also a link to `Home` when a note has the whole name.
 */
export function linksToTitle(content: string, title: string, isTitle: (lower: string) => boolean = () => false): boolean {
  const wanted = title.toLowerCase();
  return parseWikilinks(content).some((l) => {
    const find = (t: string) => (t === wanted || isTitle(t) ? t : undefined);
    return resolveWikilinkRef(l.title.toLowerCase(), find).hit === wanted;
  });
}
