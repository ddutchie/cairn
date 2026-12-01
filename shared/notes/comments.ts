/**
 * Obsidian-style `%%hidden%%` comments: kept in the note, left out when it is
 * rendered. Either on one line, or a block between two lines that are just
 * `%%`. A lone `%%` in prose stays as typed, and code is never touched.
 */

import { CODE_SPAN_SOURCE, stepFence, type Fence } from "./code";

/** Marks a commented character. Never appears in note text. */
const HIDDEN = "\u0000";

const LIST_ITEM_RE = /^\s*(?:[-*+]|\d+[.)])\s/;

/** Replace every commented character (not newlines) with HIDDEN: same length, same lines. */
function mask(source: string): string {
  const blank = (text: string) => HIDDEN.repeat(text.length);
  const inline = new RegExp(`${CODE_SPAN_SOURCE}|%%.*?%%`, "g");
  const lines = source.split("\n");
  let fence: Fence = null;
  let indented = false;
  /** Start of the paragraph being collected; code spans can run over its lines. */
  let start = -1;
  /** The last line with text that was not indented, to tell list content from code. */
  let lead = "";

  const flush = (end: number) => {
    if (start === -1) return;
    const text = lines.slice(start, end).join("\n").replace(inline, (m) => (m.startsWith("`") ? m : blank(m)));
    lines.splice(start, end - start, ...text.split("\n"));
    start = -1;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const deep = /^(?: {4}|\t)/.test(line);
    // Indented code starts after a blank line, outside a list.
    indented = !fence && deep && (indented || ((i === 0 || !lines[i - 1].trim()) && !LIST_ITEM_RE.test(lead)));
    if (indented) {
      flush(i);
      continue;
    }
    const step = stepFence(line, fence, true);
    fence = step.fence;
    if (step.isFence || fence || !line.trim()) {
      flush(i);
      continue;
    }
    if (!deep) lead = line;
    if (line.trim() === "%%") {
      const close = lines.findIndex((l, n) => n > i && l.trim() === "%%");
      if (close !== -1) {
        flush(i);
        for (; i < close; i++) lines[i] = blank(lines[i]);
        lines[close] = blank(lines[close]);
        continue;
      }
    }
    if (start === -1) start = i;
  }
  flush(lines.length);
  return lines.join("\n");
}

/** One line as rendered, with where each of its characters sits in the source line. */
export interface VisibleLine {
  text: string;
  offsets: number[];
}

/** The source line by line with comments removed. */
export function visibleLines(source: string): VisibleLine[] {
  const original = source.split("\n");
  const masked = source.includes("%%") ? mask(source).split("\n") : original;
  return masked.map((line, i) => {
    // Drop the commented runs rather than leaving spaces, which could indent a
    // line into a code block.
    let offsets: number[] = [];
    for (let n = 0; n < line.length; n++) if (line[n] !== HIDDEN) offsets.push(n);
    let text = offsets.map((n) => line[n]).join("");
    if (offsets.length !== line.length) {
      if (!text.trim()) return { text: "", offsets: [] };
      if (original[i].startsWith("%%")) {
        const lead = text.length - text.replace(/^ +/, "").length;
        text = text.slice(lead);
        offsets = offsets.slice(lead);
      }
    }
    return { text, offsets };
  });
}

/** The markdown to render: comments removed, line numbers unchanged. */
export function stripComments(source: string): string {
  if (!source.includes("%%")) return source;
  return visibleLines(source).map((line) => line.text).join("\n");
}
