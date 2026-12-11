/**
 * When the user has started and finished speaking, read from the streaming
 * transcript of the phone's speech recognizer.
 *
 * The desktop listens to raw audio with a voice activity detector. On iPhone
 * the recognizer runs the whole session (in the voice-chat audio session, so
 * Apple's echo cancellation removes most of Cairn's own voice), and this turns
 * its partial results into the two signals the shared voice machine wants:
 * speech started (first words heard), and an utterance (the text, once the
 * recognizer says it's final or the words stop changing for a moment).
 *
 * While Cairn is speaking, a stricter test applies before the user counts as
 * talking over it: at least `bargeInWords` words (or a lone "stop"), and not just Cairn's own
 * sentence leaking back through the speaker. Pure.
 */

import { isStopCommand } from "@cairn/shared/voice/approvals";

export interface EndpointOptions {
  /** Quiet time after the last change before an utterance is complete (default 900 ms). */
  silenceMs?: number;
  /** Words needed to interrupt Cairn while it speaks (default 2). */
  bargeInWords?: number;
}

export type EndpointSignal = { type: "speech-start" } | { type: "utterance"; text: string };

export interface HeardContext {
  /** Cairn is speaking right now. */
  speaking: boolean;
  /** What Cairn is saying, to tell its own voice leaking back from the user's. */
  spoken?: string;
  /** What Cairn finished saying a moment ago, when it isn't speaking any more. */
  trailing?: string;
}


const words = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/[^\p{L}\p{N}' ]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

const isNegation = (word: string): boolean => /^(no|not|never|nope|dont)$|n't$/.test(word);

/** Short answers that stay the user's even when Cairn's last sentence held the same word. */
const isShortReply = (text: string): boolean => {
  const w = words(text);
  return w.length === 1 && /^(yes|yeah|yep|no|nope|ok|okay|sure|stop)$/.test(w[0]!);
};

/** How many of `got` appear in `said` in the same order (the longest common subsequence). */
function inOrder(got: string[], said: string[]): number {
  let row = new Array<number>(said.length + 1).fill(0);
  for (const word of got) {
    const next = new Array<number>(said.length + 1).fill(0);
    for (let j = 1; j <= said.length; j++) {
      next[j] = said[j - 1] === word ? row[j - 1]! + 1 : Math.max(next[j - 1]!, row[j]!);
    }
    row = next;
  }
  return row[said.length]!;
}

/** How many of `got` are words that appear in `said`, each counted no more often than it does there. */
function inBoth(got: string[], said: string[]): number {
  const left = new Map<string, number>();
  for (const word of said) left.set(word, (left.get(word) ?? 0) + 1);
  let count = 0;
  for (const word of got) {
    const n = left.get(word) ?? 0;
    if (n === 0) continue;
    left.set(word, n - 1);
    count += 1;
  }
  return count;
}

/**
 * True when what was heard runs across a "not" or "never" that Cairn said but skips it:
 * Cairn said "do not move it", the user said "do move it". Matched in order, first word
 * found first; a fragment from after the negation ("move it") doesn't cross it.
 */
function dropsNegation(got: string[], said: string[]): boolean {
  let first = -1;
  let last = -1;
  let at = 0;
  for (const word of got) {
    const i = said.indexOf(word, at);
    if (i < 0) continue;
    if (first < 0) first = i;
    last = i;
    at = i + 1;
  }
  if (first < 0) return false;
  return said.slice(first + 1, last).some((w) => isNegation(w) && !got.includes(w));
}

/**
 * True when most of what was heard is words Cairn is saying right now, in the order
 * it says them: the same words rearranged ("to Archive, not Done") are the user. So
 * is a "no" or "never" that Cairn didn't say, however much else matches, and Cairn's
 * sentence with its "not" left out.
 */
export function looksLikeEcho(heard: string, spoken: string | undefined): boolean {
  if (!spoken) return false;
  const said = words(spoken);
  const got = words(heard);
  if (got.length === 0 || said.length === 0) return false;
  if (got.some((w) => isNegation(w) && !said.includes(w))) return false;
  if (dropsNegation(got, said)) return false;
  const matched = inOrder(got, said);
  // A word Cairn did say, but not at that point, was moved by the user, however long the rest.
  // Words it didn't say at all are the recognizer mishearing, and a few are allowed.
  if (matched < inBoth(got, said)) return false;
  return matched / got.length >= 0.8;
}

/**
 * What the microphone could be hearing of Cairn: the sentence playing now and the
 * one before it (the recognizer runs a little behind). Sentences still waiting to
 * be played are left out, so their words can't swallow the user's.
 */
export class EchoReference {
  private before = "";
  private now = "";

  started(sentence: string): void {
    this.before = this.now;
    this.now = sentence;
  }

  clear(): void {
    this.before = "";
    this.now = "";
  }

  get text(): string {
    return `${this.before} ${this.now}`.trim();
  }
}

export class UtteranceTracker {
  private readonly silenceMs: number;
  private readonly bargeInWords: number;
  private started = false;
  private text = "";
  /** What Cairn was saying (or had just said) when this utterance started. */
  private heardOver: string | undefined;
  private lastChange = 0;

  constructor(opts: EndpointOptions = {}) {
    this.silenceMs = opts.silenceMs ?? 900;
    this.bargeInWords = opts.bargeInWords ?? 2;
  }

  /** Whether the user is mid-utterance. */
  get hearing(): boolean {
    return this.started;
  }

  /** Forget the current utterance (the recognizer restarted). */
  reset(): void {
    this.started = false;
    this.text = "";
    this.heardOver = undefined;
  }

  /** A recognizer result: the whole transcript so far, and whether the recognizer called it final. */
  result(transcript: string, isFinal: boolean, now: number, ctx: HeardContext): EndpointSignal[] {
    const text = transcript.replace(/\s+/g, " ").trim();
    const out: EndpointSignal[] = [];
    if (!text) return out;
    if (!this.started) {
      // "Stop" on its own still talks over Cairn; the echo check keeps Cairn from stopping itself.
      const tooShort = words(text).length < this.bargeInWords && !isStopCommand(text);
      if (ctx.speaking && (tooShort || looksLikeEcho(text, ctx.spoken))) return out;
      // The recognizer can deliver Cairn's last sentence after it has finished playing.
      if (!ctx.speaking && !isShortReply(text) && looksLikeEcho(text, ctx.trailing)) return out;
      this.started = true;
      this.heardOver = ctx.speaking ? ctx.spoken : ctx.trailing;
      out.push({ type: "speech-start" });
    }
    if (text !== this.text) {
      this.text = text;
      this.lastChange = now;
    }
    if (isFinal) out.push(...this.finish());
    return out;
  }

  /** Call on a short timer: completes the utterance once the words stop changing. */
  tick(now: number): EndpointSignal[] {
    if (!this.started || !this.text || now - this.lastChange < this.silenceMs) return [];
    return this.finish();
  }

  private finish(): EndpointSignal[] {
    const text = this.text;
    const heardOver = this.heardOver;
    this.reset();
    if (!text) return [];
    // It started on a word or two ("okay") and grew into Cairn's own sentence: an empty
    // utterance, so the machine goes back to listening without a prompt.
    if (!isShortReply(text) && !isStopCommand(text) && looksLikeEcho(text, heardOver)) return [{ type: "utterance", text: "" }];
    return [{ type: "utterance", text }];
  }
}
