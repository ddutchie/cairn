/**
 * Cairn — the only door to gray-matter.
 *
 * gray-matter ships a JavaScript engine that `eval`s the header of any file
 * starting with `---js` or `---javascript`. Cairn reads markdown it didn't
 * write (imported vaults, git pulls, synced folders, skill files), so calling
 * `matter()` directly would let such a file run code in this process. Read and
 * write frontmatter through these functions instead.
 */

import matter from "gray-matter";

const OPTIONS = {
  engines: {
    // Also covers the `js` alias, in any letter case.
    javascript: (): object => {
      throw new Error("JavaScript frontmatter is not supported");
    },
  },
};

export type ParsedFrontmatter = matter.GrayMatterFile<string>;

/** Split a markdown file into frontmatter and body. Throws on a header it can't or won't parse. */
export function parseFrontmatter(raw: string): ParsedFrontmatter {
  // Passing options also skips gray-matter's cache, which otherwise remembers a
  // file that failed to parse and returns it as parsed the next time.
  return matter(raw, OPTIONS);
}

/**
 * Put a frontmatter header on a note body, keeping the body verbatim.
 *
 * Never pass `matter.stringify` a string body: gray-matter parses it first, so
 * a body that starts with `---` (a horizontal rule, or the user's own
 * frontmatter block) is merged into the header and disappears from the file.
 * The object form skips that parse.
 */
export function stringifyNoteFile(body: string, frontmatter: Record<string, unknown>): string {
  return matter.stringify({ content: body }, frontmatter);
}
