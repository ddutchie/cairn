/**
 * Shared markdown preprocessing for Cairn-specific syntax — used to bring the
 * mobile renderer (react-native-markdown-display, markdown-it based) toward
 * parity with the desktop remark pipeline.
 *
 * Desktop uses remark plugins for these; RN's markdown-it doesn't, so we
 * rewrite the syntax into standard markdown that the RN renderer + custom
 * link/blockquote rules can handle:
 *
 *   [[Title]]        -> [Title](cairn://note/<id or encoded title>)   (wikilink)
 *   ![[image.png]]   -> _(image: image.png)_                    (embed, out of MVP)
 *   > [!type] Title  -> left intact; the caller styles blockquotes as callouts
 *
 * A wikilink can resolve to either a NOTE or a CARD. When a `resolveWikilink`
 * hook is supplied (chat, where the local DB is available) the concrete id is
 * baked into the URL at preprocess time — matching desktop and making tap-time
 * navigation deterministic (no title re-matching, no rename drift, no
 * LIMIT-1 collision misrouting). Without the hook (plain note bodies) it falls
 * back to encoding the title into a `cairn://note/` URL, resolved on tap.
 */

import { WIKILINK_RE, resolveWikilinkRef, splitWikilink } from "./wikilinks";
import { stripComments, visibleLines } from "./comments";
export { WIKILINK_RE };

/** Matches an Obsidian embed `![[target]]` — group 1 is the target. Same
 * bracket rules as {@link WIKILINK_RE} so `![[img [v2].png]]` resolves. */
export const EMBED_RE = /!\[\[((?:(?!\[\[)(?!\]\])[^\n])+?\]?)\]\](?!\])/g;

/** Scheme used for internal note navigation (intercepted by onLinkPress). */
export const CAIRN_NOTE_SCHEME = "cairn://note/";

/** Scheme for an image embed the mobile renderer resolves from synced attachments. */
export const CAIRN_EMBED_SCHEME = "cairn://embed/";
const IMAGE_EMBED_EXT_RE = /\.(png|jpe?g|gif|webp|svg|avif)$/i;

/** If an image URL is a synced-attachment embed, return the decoded filename. */
export function embedNameFromUrl(url: string): string | null {
  if (!url.startsWith(CAIRN_EMBED_SCHEME)) return null;
  try {
    return decodeURIComponent(url.slice(CAIRN_EMBED_SCHEME.length));
  } catch {
    return url.slice(CAIRN_EMBED_SCHEME.length);
  }
}

/** Scheme used for internal card/task navigation (intercepted by onLinkPress). */
export const CAIRN_CARD_SCHEME = "cairn://task/";

/** Result of resolving a wikilink title against the local data. */
export interface WikilinkTarget {
  kind: "note" | "card";
  id: string;
  /** Canonical title to render as the link label (defaults to the raw title). */
  title?: string;
}

/**
 * Resolve a wikilink title to a concrete note/card id, or null if unknown.
 * Supplied by the caller (mobile chat) so ids are baked in at preprocess time.
 */
export type WikilinkResolver = (title: string) => WikilinkTarget | null;

export interface CalloutMeta {
  type: string;
  title?: string;
}

/** Parse a callout header line `[!type] Optional Title` → meta, or null. */
export function parseCalloutHeader(firstLine: string): CalloutMeta | null {
  const m = /^\s*\[!([^\]]+)\]\s*(.*)$/.exec(firstLine);
  if (!m) return null;
  return { type: m[1].trim().toLowerCase(), title: m[2]?.trim() || undefined };
}

/** For renderers without `<details>`: the summary becomes a bold line, the body stays. */
export function flattenDetails(text: string): string {
  return text.replace(/<\/?details[^>]*>/gi, "").replace(/<\/?summary>/gi, "**");
}

/**
 * Rewrite Cairn syntax to standard markdown for the mobile renderer.
 * Embeds are handled BEFORE wikilinks (the `!` prefix must win).
 *
 * When `resolve` is supplied, each `[[Title]]` is resolved to a concrete
 * note/card id and the id is baked into the URL (`cairn://note/<id>` or
 * `cairn://task/<id>`). Titles that don't resolve fall back to a title-encoded
 * `cairn://note/` URL (tap-time resolution). Without `resolve`, every wikilink
 * uses the title-encoded note form.
 */
export function preprocessCairnMarkdown(
  src: string,
  resolve?: WikilinkResolver,
  opts?: { imageEmbeds?: boolean },
): string {
  if (!src) return "";
  let out = stripComments(src);

  // ![[embed]] -> italic placeholder, except (with `imageEmbeds`) image embeds,
  // which become a standard image whose URL the renderer resolves against the
  // synced attachment store (cairn://embed/<name>).
  out = out.replace(EMBED_RE, (_all, target: string) => {
    const inner = target.trim();
    if (opts?.imageEmbeds) {
      const name = inner.split("|")[0].split("#")[0].trim();
      if (IMAGE_EMBED_EXT_RE.test(name)) {
        const alt = name.replace(/[[\]]/g, "");
        return `![${alt}](${CAIRN_EMBED_SCHEME}${encodeURIComponent(name)})`;
      }
    }
    return `_(embed: ${inner})_`;
  });

  // [[Title]] -> [label](cairn://note|task/<id or encoded title>)
  out = out.replace(WIKILINK_RE, (_all, title: string) => {
    // Without a resolver, show the link as if unresolved; the whole target
    // stays in the URL so the tap can still find a title containing "#".
    const ref = resolve
      ? resolveWikilinkRef(title, resolve)
      : { ...resolveWikilinkRef(title, () => undefined), target: splitWikilink(title).target };
    const { hit } = ref;
    if (hit) {
      const scheme = hit.kind === "card" ? CAIRN_CARD_SCHEME : CAIRN_NOTE_SCHEME;
      // An alias wins over the canonical title.
      const label = ref.label !== ref.target ? ref.label : hit.title ?? ref.label;
      return `[${label}](${scheme}${encodeURIComponent(hit.id)})`;
    }
    return `[${ref.label}](${CAIRN_NOTE_SCHEME}${encodeURIComponent(ref.target)})`;
  });

  return out;
}

/** If a tapped URL is an internal note wikilink, return the decoded value. */
export function noteTitleFromUrl(url: string): string | null {
  if (!url.startsWith(CAIRN_NOTE_SCHEME)) return null;
  try {
    return decodeURIComponent(url.slice(CAIRN_NOTE_SCHEME.length));
  } catch {
    return url.slice(CAIRN_NOTE_SCHEME.length);
  }
}

/** If a tapped URL is an internal card/task wikilink, return the decoded value. */
export function cardIdFromUrl(url: string): string | null {
  if (!url.startsWith(CAIRN_CARD_SCHEME)) return null;
  try {
    return decodeURIComponent(url.slice(CAIRN_CARD_SCHEME.length));
  } catch {
    return url.slice(CAIRN_CARD_SCHEME.length);
  }
}

/**
 * Matches a CSS colour literal in its entirety (hex 3/4/6/8, or rgb(a)/hsl(a)).
 * Used to render an inline colour swatch beside colour-valued inline code —
 * mirrors the desktop `InlineCode` COLOR_RE.
 */
export const COLOR_RE =
  /^(#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|(rgba?|hsla?)\s*\([^)]+\))$/;

/** True when `text` is exactly a CSS colour literal. */
export function isColorLiteral(text: string): boolean {
  return COLOR_RE.test(text.trim());
}

/**
 * Matches a task-list checkbox token as it can appear *inside a table cell*.
 *
 * GFM only parses inline content inside table cells, so a whole checklist can be
 * crammed into one cell — e.g. `- [ ] a - [x] b` or `- [ ] a<br>- [x] b`. Each
 * item may (but need not) carry a leading list marker (`- `, `* `, `+ `). This
 * global regex enumerates every checkbox token in a cell, in left-to-right
 * order, so the renderer and the source-toggle logic agree on checkbox order.
 *
 *   group 1 — the optional leading list marker + whitespace (may be empty)
 *   group 2 — the checkbox state character: " ", "x", or "X"
 */
export const CELL_CHECKBOX_RE = /(^|[^\S\r\n]|<br\s*\/?>)((?:[-*+][^\S\r\n]+)?)\[([ xX])\]/gi;

/**
 * Toggle the Nth rendered task-list checkbox in a markdown source string.
 *
 * Shared with the desktop editor (was note-editor-utils.ts). Scans line by line
 * so it can distinguish list-marker checkboxes (one per line, at the start) from
 * table-cell checkboxes (potentially several per cell, inside `| … |`). `index`
 * is the zero-based order in which checkboxes render.
 *
 * Table cells can hold a whole checklist (multiple `[ ]`/`[x]` tokens, optionally
 * dash-prefixed and/or separated by `<br>`), so within a table row we walk every
 * token in every cell rather than only the leading one.
 */
export function toggleCheckboxInSource(source: string, index: number): string {
  if (index < 0) return source;

  const listLineRe = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]/;
  const tableRowRe = /^\s*\|.*\|/;

  // Count on the text that is rendered (comments removed); edit the original at
  // the matching offset.
  const lines = source.split("\n");
  const visible = visibleLines(source);
  let seen = 0;

  for (let i = 0; i < lines.length; i++) {
    const { text: line, offsets } = visible[i];
    // Offsets of the state character of each checkbox on this line.
    const states: number[] = [];
    const list = listLineRe.exec(line);
    if (list) {
      states.push(list[0].length - 2);
    } else if (tableRowRe.test(line)) {
      for (const m of line.matchAll(new RegExp(CELL_CHECKBOX_RE.source, CELL_CHECKBOX_RE.flags))) {
        states.push(m.index + m[0].length - 2);
      }
    }
    if (index < seen + states.length) {
      const at = offsets[states[index - seen]];
      const flipped = lines[i][at] === " " ? "x" : " ";
      lines[i] = lines[i].slice(0, at) + flipped + lines[i].slice(at + 1);
      return lines.join("\n");
    }
    seen += states.length;
  }

  return source;
}

/**
 * Split off a leading `# Title` heading that merely repeats the note's own title.
 * Many notes (Obsidian imports, markdown exported from elsewhere) open with an H1
 * equal to the title; a screen that already shows the title as a heading would
 * then show it twice. `prefix` is the removed text (heading line plus following
 * blank lines, "" when nothing matched) so a caller that edits the rendered body
 * (e.g. toggling a checkbox) can write `prefix + edited` back without losing it.
 */
export function splitLeadingTitleHeading(
  content: string | null | undefined,
  title: string | null | undefined,
): { prefix: string; body: string } {
  const src = content ?? "";
  const t = (title ?? "").trim().toLowerCase();
  if (!t) return { prefix: "", body: src };
  const m = /^(\s*\n)*#[ \t]+(.+?)[ \t]*#*[ \t]*(\r?\n|$)(\s*\n)*/.exec(src);
  if (!m || m[2].trim().toLowerCase() !== t) return { prefix: "", body: src };
  return { prefix: m[0], body: src.slice(m[0].length) };
}
