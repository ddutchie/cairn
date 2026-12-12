/**
 * Markdown → text that sounds right when read aloud.
 *
 * Unlike `markdownToText` (search and previews), this decides what a listener
 * should hear: code blocks and tables are not read out (the voice says the
 * thing is in the thread instead), list items become sentences, links keep
 * their words, bare URLs become "a link", and numbers become words. Pure.
 */
import { numbersToWords } from "./numbers";

export const SPOKEN_CODE_NOTE = "I put the code in the thread.";
export const SPOKEN_TABLE_NOTE = "I put a table in the thread.";

/** Ensure a line ends like a sentence, so the voice pauses between list items and headings. */
function asSentence(line: string): string {
  const t = line.trim();
  if (!t) return "";
  return /[.!?:;,…]["'”’)\]]*$/.test(t) ? t : `${t}.`;
}

function isTableLine(line: string): boolean {
  return /^\s*\|.*\|\s*$/.test(line);
}

/** A GFM table's delimiter row ("--- | :---:"), with or without outer pipes. */
export function isTableDelimiterRow(line: string): boolean {
  return line.includes("|") && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line);
}

/** A fenced code line (```/~~~) or a display-math delimiter line ($$), indented or not. */
export function blockDelimiter(line: string): "fence" | "math" | null {
  if (/^\s*(```|~~~)/.test(line)) return "fence";
  if (/^\s*\$\$/.test(line) && !/^\s*\$\$.*\S.*\$\$\s*$/.test(line)) return "math";
  return null;
}

/** Remove inline markdown, keeping the words. */
function stripInline(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_m, alt: string) => (alt ? `an image of ${alt}` : "an image"))
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2") // [[note|alias]] → alias
    .replace(/\[\[([^\]]+)\]\]/g, "$1") // [[note]] → note
    .replace(/\[([^\]]+)\]\((?:[^)]*)\)/g, "$1") // [words](url) → words
    .replace(/<?https?:\/\/[^\s>)]+>?/g, "a link")
    .replace(/\b[\w.+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\b/g, "an email address")
    // Whole emoji sequences: keycaps (1️⃣), flags (🇺🇸), skin tones (👍🏽) and joined emoji.
    .replace(/[0-9#*]\ufe0f?\u20e3/gu, "")
    .replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\u{E0020}-\u{E007F}\u200d\ufe0f]/gu, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[\s(])[*_](\S(?:.*?\S)?)[*_](?=[\s).,!?:;]|$)/g, "$1$2")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "and")
    .replace(/\s+&\s+/g, " and ")
    .replace(/\s*(?:->|→|=>)\s*/g, " to ")
    .replace(/\s+[—–]\s+/g, ", ")
    .replace(/[*_#>|~`]/g, " ");
}

/**
 * Turn a reply's markdown into text for the voice. Fenced code, tables and
 * math blocks are replaced by one short spoken note each (said once per reply).
 */
export function speakableText(markdown: string): string {
  if (!markdown) return "";
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let inFence = false;
  let inMath = false;
  let saidCode = false;
  let saidTable = false;
  let inPipeTable = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd();
    if (/^\s*(```|~~~)/.test(line)) {
      if (!inFence && !saidCode) { out.push(SPOKEN_CODE_NOTE); saidCode = true; }
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (/^\s*\$\$.*\$\$\s*$/.test(line)) continue; // one-line math block
    if (/^\s*\$\$/.test(line)) { inMath = !inMath; continue; }
    if (inMath) continue;
    // A table without outer pipes: a header row, then a delimiter row, then rows with pipes.
    if (!inPipeTable && line.includes("|") && isTableDelimiterRow(lines[i + 1] ?? "")) inPipeTable = true;
    else if (inPipeTable && !line.includes("|")) inPipeTable = false;
    if (inPipeTable || isTableLine(line)) {
      if (!saidTable) { out.push(SPOKEN_TABLE_NOTE); saidTable = true; }
      continue;
    }
    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) continue; // horizontal rule
    const content = line
      .replace(/^\s*#{1,6}\s+/, "") // heading
      .replace(/^\s*>\s?/, "") // quote
      .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/, "") // task item
      .replace(/^\s*[-*+]\s+/, "") // bullet
      .replace(/^\s*(\d+)[.)]\s+/, ""); // ordered item
    const spoken = asSentence(stripInline(content).replace(/\s+/g, " "));
    if (spoken) out.push(spoken);
  }
  return numbersToWords(out.join(" ").replace(/\s+([.,!?;:])/g, "$1").replace(/\s+/g, " ").trim());
}
