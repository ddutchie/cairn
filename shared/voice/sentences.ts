/**
 * Streaming sentence splitter for a reply that is still arriving.
 *
 * `push()` takes `assistant/delta` text and returns the pieces that are ready
 * to speak; `flush()` returns the rest when the turn ends. The first piece is
 * kept short (one clause) so the voice can start before the sentence is done.
 * Code fences and tables are held until they close so the speakable pass sees
 * them whole. Secrets in the text (keys, tokens, passwords, codes) are never
 * spoken: `SpeechStream` says what they are instead. Pure; no platform APIs.
 */
import { endsWithSecretLabel, secretLabelStart, spokenWithoutSecrets } from "../security/secrets";
import { replaceIds, type NameForId } from "./ids";
import { blockDelimiter, isTableDelimiterRow, SPOKEN_CODE_NOTE, SPOKEN_TABLE_NOTE, speakableText } from "./speakable";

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
  /** Whether the buffer starts at the start of a line, so "12." there can be a list marker. */
  private atLineStart = true;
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
      const consumed = this.buffer.slice(0, cut);
      const piece = consumed.trim();
      this.buffer = this.buffer.slice(cut);
      this.atLineStart = /\n[^\S\n]*$/.test(consumed) || (this.atLineStart && !piece);
      if (piece) { out.push(piece); this.emitted++; }
    }
    return out;
  }

  /** Everything left, once the reply is finished. */
  flush(): string[] {
    const rest = this.buffer.trim();
    this.buffer = "";
    this.atLineStart = true;
    if (!rest) return [];
    this.emitted++;
    return [rest];
  }

  /** Index just after the next complete piece, or -1 while more text is needed. */
  private findCut(final: boolean): number {
    const text = this.buffer;
    /** Inside a code fence or a display-math block: held until its closing line. */
    let inBlock: "fence" | "math" | null = null;
    let lineStart = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (i === lineStart) {
        const nl = text.indexOf("\n", i);
        const line = nl === -1 ? text.slice(i) : text.slice(i, nl);
        const delimiter = blockDelimiter(line);
        if (delimiter && (inBlock === null || inBlock === delimiter)) {
          if (nl === -1) return -1; // delimiter line still arriving
          if (inBlock) return nl + 1; // a whole block is one piece
          inBlock = delimiter;
          i = nl;
          lineStart = nl + 1;
          continue;
        }
        if (!inBlock && line.includes("|")) {
          // A table, with or without outer pipes, runs until a line without a pipe.
          const pipeStart = /^\s*\|/.test(line);
          if (!pipeStart) {
            if (nl === -1) return -1;
            const after = text.indexOf("\n", nl + 1);
            if (after === -1) return -1; // need the next line to know
            if (!isTableDelimiterRow(text.slice(nl + 1, after))) {
              // Not a table; fall through to ordinary splitting.
            } else {
              return this.tableEnd(text, i);
            }
          } else {
            return this.tableEnd(text, i);
          }
        }
      }
      if (ch === "\n") {
        lineStart = i + 1;
        if (inBlock) continue;
        // A line break ends a heading, list item or paragraph line.
        if (text.slice(0, i).trim()) return i + 1;
        continue;
      }
      if (inBlock) continue;
      if (ch === "." || ch === "!" || ch === "?" || ch === "…") {
        let end = i + 1;
        while (end < text.length && /[.!?…"'”’)\]*_]/.test(text[end])) end++;
        if (end >= text.length) return final ? end : -1; // might be "3." of "3.5", or "..." still coming
        if (!/\s/.test(text[end])) continue; // "3.5", "file.ts"
        if (ch === "." && isAbbreviation(text.slice(0, i))) continue;
        // "1." at the start of a line is a list marker, not the end of a sentence.
        // The buffer's own start only counts as a line start when nothing came before it on that line:
        // after "How many came? " is cut off, "12. That's a lot." is a sentence, not a list.
        if (ch === "." && (this.atLineStart ? /(^|\n)[^\S\n]*\d{1,2}$/ : /\n[^\S\n]*\d{1,2}$/).test(text.slice(0, i))) continue;
        return end;
      }
      if (this.emitted === 0 && (ch === "," || ch === ";" || ch === ":" || ch === "—")) {
        const words = wordCount(text.slice(0, i));
        // "id: x7Kq…" stays whole, so the id can be recognised and left out.
        const idLabel = ch === ":" && /\bid\s*$/i.test(text.slice(0, i));
        // "The Wi-Fi password for the office: …" stays whole too, so the value is recognised and left out.
        const secretLabel = ch === ":" && endsWithSecretLabel(text.slice(0, i));
        if (!idLabel && !secretLabel && words >= this.opts.firstClauseMinWords && i + 1 < text.length && /\s/.test(text[i + 1])) return i + 1;
      }
    }
    if (inBlock) return -1;
    if (this.emitted === 0 && wordCount(text) > this.opts.firstClauseTargetWords * 2) {
      // A long opening with no punctuation yet: cut after the target word count.
      const m = new RegExp(`^(\\s*\\S+){${this.opts.firstClauseTargetWords * 2}}\\s`).exec(text);
      if (m) return beforeIdLabel(text, m[0].length);
    }
    if (text.length > this.opts.maxChars) {
      const space = text.lastIndexOf(" ", this.opts.maxChars);
      return space > 0 ? beforeIdLabel(text, space + 1) : this.opts.maxChars;
    }
    return -1;
  }

  /** Index just after the table that starts at `start`, or -1 until it has ended. */
  private tableEnd(text: string, start: number): number {
    let end = start;
    for (;;) {
      const nl = text.indexOf("\n", end);
      if (nl === -1) return -1;
      const next = text.slice(nl + 1);
      if (!next.length) return -1;
      const nextNl = next.indexOf("\n");
      const nextLine = nextNl === -1 ? next : next.slice(0, nextNl);
      // The next line is still arriving: it may yet turn out to be a row.
      if (nextNl === -1) return -1;
      if (!nextLine.includes("|")) return nl + 1;
      end = nl + 1;
    }
  }
}

/**
 * A cut that would part "id:" or a secret's label ("password is") from what
 * follows moves back to before the label, so the value is judged with it.
 */
function beforeIdLabel(text: string, cut: number): number {
  const head = text.slice(0, cut);
  const label = /\bid\s*[:=#]\s*$/i.exec(head);
  if (label && label.index > 0) return label.index;
  const secret = secretLabelStart(head);
  return secret > 0 ? secret : cut;
}

/**
 * A reply as it is spoken: raw deltas in, speakable sentences out. Keeps the
 * "code/table is in the thread" notes to one each per reply.
 */
export class SpeechStream {
  private readonly splitter: SentenceSplitter;
  private saidCode = false;
  private saidTable = false;
  private readonly nameForId?: NameForId;

  /** `nameForId` lets the voice say an item's name where the reply wrote its id. */
  constructor(opts?: SentenceSplitterOptions & { nameForId?: NameForId }) {
    this.splitter = new SentenceSplitter(opts);
    this.nameForId = opts?.nameForId;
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
      // Secrets go first, while keys and codes still have their shape (speakableText turns digits into words).
      let text = speakableText(replaceIds(spokenWithoutSecrets(piece), this.nameForId));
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
export function splitSpeakable(markdown: string, nameForId?: NameForId): string[] {
  const stream = new SpeechStream({ firstClauseMinWords: 4, nameForId });
  return [...stream.push(markdown), ...stream.flush()];
}
