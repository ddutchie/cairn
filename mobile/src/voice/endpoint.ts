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
}

const words = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/[^\p{L}\p{N}' ]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

const isNegation = (word: string): boolean => /^(no|not|never|nope|dont)$|n't$/.test(word);

/**
 * True when most of what was heard is words Cairn is saying right now. A "no" or
 * "never" that Cairn didn't say is the user correcting it, however much else matches.
 */
export function looksLikeEcho(heard: string, spoken: string | undefined): boolean {
  if (!spoken) return false;
  const said = new Set(words(spoken));
  const got = words(heard);
  if (got.length === 0 || said.size === 0) return false;
  if (got.some((w) => isNegation(w) && !said.has(w))) return false;
  const shared = got.filter((w) => said.has(w)).length;
  return shared / got.length >= 0.8;
}

export class UtteranceTracker {
  private readonly silenceMs: number;
  private readonly bargeInWords: number;
  private started = false;
  private text = "";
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
      this.started = true;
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
    this.reset();
    return text ? [{ type: "utterance", text }] : [];
  }
}
