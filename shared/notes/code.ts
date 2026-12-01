/** Finding the code in markdown, so text transforms can leave it alone. Pure. */

/** An open fenced block: the marker character and the length of the opening run. */
export type Fence = { char: string; len: number } | null;

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
/** For callers that also want fences nested inside lists. */
const INDENTED_FENCE_RE = /^\s*(`{3,}|~{3,})(.*)$/;

/**
 * Advance CommonMark fence state by one line. A closing fence uses the same character, is at least as
 * long as the opener and carries nothing but whitespace; a backtick opener can't have a backtick in
 * its info string (that's inline code). `isFence` is true for the opening and closing lines themselves.
 */
export function stepFence(line: string, fence: Fence, anyIndent = false): { fence: Fence; isFence: boolean } {
  const m = (anyIndent ? INDENTED_FENCE_RE : FENCE_RE).exec(line);
  if (!m) return { fence, isFence: false };
  const run = m[1];
  if (fence === null) {
    if (run[0] === "`" && m[2].includes("`")) return { fence, isFence: false };
    return { fence: { char: run[0], len: run.length }, isFence: true };
  }
  if (run[0] === fence.char && run.length >= fence.len && m[2].trim() === "") return { fence: null, isFence: true };
  return { fence, isFence: false };
}

/** A code span: a run of backticks up to the next run of the same length. Group 1 is the run. */
export const CODE_SPAN_SOURCE = "(?<!`)(`+)(?!`)[\\s\\S]*?(?<!`)\\1(?!`)";

/** Apply `fn` to the text around inline code spans, leaving the spans as they are. */
export function mapOutsideInlineCode(text: string, fn: (text: string) => string): string {
  let out = "";
  let last = 0;
  for (const m of text.matchAll(new RegExp(CODE_SPAN_SOURCE, "g"))) {
    out += fn(text.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  return out + fn(text.slice(last));
}
