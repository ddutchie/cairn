/**
 * Obsidian-style `%%hidden%%` comments: kept in the note, left out when it is
 * rendered. Either on one line, or a block between two lines that are just
 * `%%`. A lone `%%` in prose stays as typed, and code is never touched.
 */

/** Replace every commented character (not newlines) with a space: same length, same lines. */
export function maskComments(source: string): string {
  if (!source.includes("%%")) return source;
  const blank = (text: string) => " ".repeat(text.length);
  const lines = source.split("\n");
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const mark = /^\s*(```|~~~)/.exec(lines[i])?.[1];
    if (fence) {
      if (mark === fence) fence = null;
      continue;
    }
    if (mark) {
      fence = mark;
      continue;
    }
    if (lines[i].trim() === "%%") {
      const close = lines.findIndex((l, n) => n > i && l.trim() === "%%");
      if (close === -1) continue;
      for (; i < close; i++) lines[i] = blank(lines[i]);
      lines[close] = blank(lines[close]);
      continue;
    }
    // Skip inline code spans, which are matched first.
    lines[i] = lines[i].replace(/(`+)[^`]*\1|%%.*?%%/g, (m) => (m.startsWith("`") ? m : blank(m)));
  }
  return lines.join("\n");
}

/** The markdown to render: comments removed, line numbers unchanged. */
export function stripComments(source: string): string {
  const masked = maskComments(source);
  if (masked === source) return source;
  const original = source.split("\n");
  return masked
    .split("\n")
    .map((line, i) => {
      if (line === original[i]) return line;
      // Drop the masked runs rather than leaving spaces, which could indent a
      // line into a code block.
      let out = "";
      for (let n = 0; n < line.length; n++) if (line[n] === original[i][n]) out += line[n];
      return out.trim() ? out.replace(/^ +(?=\S)/, original[i].startsWith("%%") ? "" : "$&") : "";
    })
    .join("\n");
}
