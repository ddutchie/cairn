/**
 * Streaming sentence splitter for a reply that is still arriving.
 *
 * `push()` takes `assistant/delta` text and returns the pieces that are ready
 * to speak; `flush()` returns the rest when the turn ends. The first piece is
 * kept short (one clause) so the voice can start before the sentence is done.
 * Code fences and tables are held until they close so the speakable pass sees
 * them whole. Pure; no platform APIs.
 */
import { SPOKEN_CODE_NOTE, SPOKEN_TABLE_NOTE, speakableText } from "./speakable";

const ABBREVIATIONS = new Set([
  "mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "mt", "vs", "etc", "inc", "ltd", "co", "dept",
  "e.g", "i.e", "a.m", "p.m", "u.s", "u.k", "approx", "fig", "no", "jan", "feb", "mar", "apr", "jun",
  "jul", "aug", "sep", "sept", "oct", "nov", "dec",
]);

export interface SentenceSplitterOptions {
  /** Words the first piece needs before it may end at a comma (default 4). */
  firstClauseMinWords?: number;
  /** Cut the first piece at a clause once it has this many words (default 6). */
  firstClauseTargetWords?: number;
  /** A piece with no sentence end is cut at a space once it is this long (default 280). */
  maxChars?: number;
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function isAbbreviation(textBeforeDot: string): boolean {
  const word = textBeforeDot.split(/\s+/).pop()?.toLowerCase().replace(/^[("'“]+/, "") ?? "";
  if (!word) return false;
  if (ABBREVIATIONS.has(word)) return true;
  // Single letters and dotted initials ("J.", "U.S.") don't end a sentence.
  return /^([a-z]\.)*[a-z]$/.test(word);
}

export class SentenceSplitter {
  private buffer = "";
  private emitted = 0;
  private readonly opts: Required<SentenceSplitterOptions>;

  constructor(opts: SentenceSplitterOptions = {}) {
    this.opts = { firstClauseMinWords: 4, firstClauseTargetWords: 6, maxChars: 280, ...opts };
  }

  /** Add streamed text; returns the raw markdown pieces that are complete. */
  push(delta: string): string[] {
    this.buffer += delta;
    const out: string[] = [];
    for (;;) {
      const cut = this.findCut(false);
      if (cut <= 0) break;
      const piece = this.buffer.slice(0, cut).trim();
      this.buffer = this.buffer.slice(cut);
      if (piece) { out.push(piece); this.emitted++; }
    }
    return out;
  }

  /** Everything left, once the reply is finished. */
  flush(): string[] {
    const rest = this.buffer.trim();
    this.buffer = "";
    if (!rest) return [];
    this.emitted++;
    return [rest];
  }

  /** Index just after the next complete piece, or -1 while more text is needed. */
  private findCut(final: boolean): number {
    const text = this.buffer;
    let inFence = false;
    let lineStart = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (i === lineStart) {
        if (text.startsWith("```", i) || text.startsWith("~~~", i)) {
          const close = text.indexOf("\n", i);
          if (close === -1) return -1; // fence line still arriving
          inFence = !inFence;
          if (!inFence) return close + 1; // a whole fenced block is one piece
          i = close;
          lineStart = close + 1;
          continue;
        }
        if (!inFence && text[i] === "|") {
          // A table runs until a line that isn't one.
          let end = i;
          for (;;) {
            const nl = text.indexOf("\n", end);
            if (nl === -1) return -1;
            const next = text.slice(nl + 1);
            if (!next.length) return -1;
            if (!/^\s*\|/.test(next)) return nl + 1;
            end = nl + 1;
          }
        }
      }
      if (ch === "\n") {
        lineStart = i + 1;
        if (inFence) continue;
        // A line break ends a heading, list item or paragraph line.
        if (text.slice(0, i).trim()) return i + 1;
        continue;
      }
      if (inFence) continue;
      if (ch === "." || ch === "!" || ch === "?" || ch === "…") {
        let end = i + 1;
        while (end < text.length && /[.!?…"'”’)\]*_]/.test(text[end])) end++;
        if (end >= text.length) return final ? end : -1; // might be "3." of "3.5", or "..." still coming
        if (!/\s/.test(text[end])) continue; // "3.5", "file.ts"
        if (ch === "." && isAbbreviation(text.slice(0, i))) continue;
        return end;
      }
      if (this.emitted === 0 && (ch === "," || ch === ";" || ch === ":" || ch === "—")) {
        const words = wordCount(text.slice(0, i));
        if (words >= this.opts.firstClauseMinWords && i + 1 < text.length && /\s/.test(text[i + 1])) return i + 1;
      }
    }
    if (inFence) return -1;
    if (this.emitted === 0 && wordCount(text) > this.opts.firstClauseTargetWords * 2) {
      // A long opening with no punctuation yet: cut after the target word count.
      const m = new RegExp(`^(\\s*\\S+){${this.opts.firstClauseTargetWords * 2}}\\s`).exec(text);
      if (m) return m[0].length;
    }
    if (text.length > this.opts.maxChars) {
      const space = text.lastIndexOf(" ", this.opts.maxChars);
      return space > 0 ? space + 1 : this.opts.maxChars;
    }
    return -1;
  }
}

/**
 * A reply as it is spoken: raw deltas in, speakable sentences out. Keeps the
 * "code/table is in the thread" notes to one each per reply.
 */
export class SpeechStream {
  private readonly splitter: SentenceSplitter;
  private saidCode = false;
  private saidTable = false;

  constructor(opts?: SentenceSplitterOptions) {
    this.splitter = new SentenceSplitter(opts);
  }

  push(delta: string): string[] {
    return this.speak(this.splitter.push(delta));
  }

  flush(): string[] {
    return this.speak(this.splitter.flush());
  }

  private speak(pieces: string[]): string[] {
    const out: string[] = [];
    for (const piece of pieces) {
      let text = speakableText(piece);
      if (text.includes(SPOKEN_CODE_NOTE)) {
        text = this.saidCode ? text.replace(SPOKEN_CODE_NOTE, "").trim() : text;
        this.saidCode = true;
      }
      if (text.includes(SPOKEN_TABLE_NOTE)) {
        text = this.saidTable ? text.replace(SPOKEN_TABLE_NOTE, "").trim() : text;
        this.saidTable = true;
      }
      if (/[a-z0-9]/i.test(text)) out.push(text);
    }
    return out;
  }
}

/** Split finished text into sentences (for "read aloud" on a whole message). */
export function splitSpeakable(markdown: string): string[] {
  const stream = new SpeechStream({ firstClauseMinWords: 4 });
  return [...stream.push(markdown), ...stream.flush()];
}
