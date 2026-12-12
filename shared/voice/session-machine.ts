/**
 * The voice session as a pure state machine: events in, effects out.
 *
 * The renderer hook owns the microphone, the player and the IPC calls; it feeds
 * this machine what happened (speech started, a transcript arrived, a reply
 * sentence is ready, an approval was asked, playback finished) and carries out
 * the effects it returns. Keeping the rules here makes them testable and lets
 * the iPhone app drive its own agent loop with the same machine later.
 *
 * Rules worth knowing:
 * - Speaking over Cairn (barge-in) stops playback at once but never aborts the
 *   agent's turn; only "stop" / "cancel" said on its own aborts.
 * - Speech said while a turn runs is sent as the next prompt (the chat queues it).
 * - An approval is read aloud and listened for only after the question has
 *   finished playing, so Cairn's own voice can't answer it. A spoken yes counts
 *   only where `canApproveBySpeech` allows; unclear answers leave the card.
 * - A long reply is read in full up to `maxSpokenChars` (a backstop), then "The rest is in the thread."
 */
import { canApproveBySpeech, isStopCommand, needsCardLine, parseSpokenAnswer, type CardAction, type VoiceAsk } from "./approvals";
import { REST_IN_THREAD } from "./context";
import { SPOKEN_CODE_NOTE, SPOKEN_TABLE_NOTE } from "./speakable";
import { spokenWithoutSecrets } from "../security/secrets";
import { numbersToWords } from "./numbers";

export type VoiceMode = "push-to-talk" | "hands-free";

export type VoicePhase =
  | "off"
  /** Waiting for the user (hands-free listening, or push-to-talk idle). */
  | "listening"
  /** The user is speaking. */
  | "hearing"
  /** Turning the recording into text. */
  | "transcribing"
  /** A turn runs and nothing is being said. */
  | "thinking"
  /** Cairn is speaking. */
  | "speaking";

export interface PendingApproval {
  ask: VoiceAsk;
  /** True once the spoken question finished playing; answers count only after that. */
  asked: boolean;
}

export interface VoiceState {
  phase: VoicePhase;
  mode: VoiceMode;
  turnRunning: boolean;
  /** Sentences queued for or being played. */
  speakingCount: number;
  spokenChars: number;
  /** Set when the reply passed the spoken limit; the rest of it is skipped. */
  replyCapped: boolean;
  approval: PendingApproval | null;
  /**
   * The approval the user was answering when they started speaking (its
   * callId), so a late transcript can't answer a different ask.
   */
  answering: string | null;
}

/** Said when a recording reaches its longest length (two minutes). */
export const LIMIT_NOTICE = "That's the two minute limit, so I stopped listening there and sent what you said.";

export type VoiceEvent =
  /** `turnRunning`: the thread already has a reply on its way (asked at start). */
  | { type: "start"; mode: VoiceMode; turnRunning?: boolean }
  | { type: "stop" }
  /** The chat moved to another thread: what was known about the last one's turn no longer applies. */
  | { type: "session-changed" }
  | { type: "speech-start" }
  /** The user tapped to cut Cairn off. Like talking over it, but nothing is being said. */
  | { type: "interrupt" }
  /** `limit`: the recording reached its longest length and was cut there. */
  | { type: "speech-end"; limit?: boolean }
  | { type: "transcript"; text: string }
  | { type: "turn-start" }
  | { type: "reply-sentence"; text: string }
  | { type: "tool-status"; text: string }
  | { type: "approval-asked"; ask: VoiceAsk; action?: string; prompt: string }
  | { type: "approval-resolved"; callId: string }
  | { type: "turn-end"; ok: boolean }
  /** One queued sentence finished playing (or was dropped). */
  | { type: "sentence-done" };

export type VoiceEffect =
  | { type: "begin-recording" }
  | { type: "end-recording"; transcribe: boolean }
  | { type: "prompt"; text: string }
  | { type: "abort-turn" }
  | { type: "speak"; text: string; kind: "reply" | "status" | "notice" | "approval" }
  | { type: "stop-playback" }
  | { type: "respond-approval"; callId: string; nonce: string; approved: boolean };

/**
 * The voice is for hands-free use, so a reply is read in full. This is only a
 * backstop for a runaway reply (about four minutes of speech); the model is
 * asked for short, complete spoken answers instead (see `VOICE_PROMPT_CONTEXT`).
 */
export const DEFAULT_MAX_SPOKEN_CHARS = 4000;

export interface MachineOptions {
  /** Characters of one reply read aloud before "The rest is in the thread." (default DEFAULT_MAX_SPOKEN_CHARS). */
  maxSpokenChars?: number;
  /** How the card is answered here, for "That one needs a … on the card." (default "click"). */
  cardAction?: CardAction;
}

export function initialVoiceState(): VoiceState {
  return { phase: "off", mode: "push-to-talk", turnRunning: false, speakingCount: 0, spokenChars: 0, replyCapped: false, approval: null, answering: null };
}

interface Result {
  state: VoiceState;
  effects: VoiceEffect[];
}

function idlePhase(s: VoiceState): VoicePhase {
  if (s.phase === "off") return "off";
  // A recording or a transcription in flight ends only with its own event.
  if (s.phase === "hearing" || s.phase === "transcribing") return s.phase;
  if (s.speakingCount > 0) return "speaking";
  if (s.turnRunning && !s.approval) return "thinking";
  return "listening";
}

function settle(state: VoiceState, effects: VoiceEffect[]): Result {
  return { state: { ...state, phase: idlePhase(state) }, effects };
}

function speak(state: VoiceState, effects: VoiceEffect[], text: string, kind: "reply" | "status" | "notice" | "approval"): VoiceState {
  // Every line the voice says passes here, so no secret is spoken whichever path it came by.
  effects.push({ type: "speak", text: spokenWithoutSecrets(text), kind });
  return { ...state, speakingCount: state.speakingCount + 1 };
}

/** The start of `text`, at most `max` characters, ending on a whole word. */
function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  const space = text.lastIndexOf(" ", max);
  return text.slice(0, space > 0 ? space : max).trim();
}

export function stepVoice(state: VoiceState, event: VoiceEvent, opts: MachineOptions = {}): Result {
  const maxChars = opts.maxSpokenChars ?? DEFAULT_MAX_SPOKEN_CHARS;
  const effects: VoiceEffect[] = [];
  let s = state;

  if (event.type === "start") {
    const turnRunning = event.turnRunning === true || state.turnRunning;
    return settle({ ...initialVoiceState(), mode: event.mode, phase: "listening", turnRunning }, effects);
  }
  if (event.type === "session-changed") {
    return { state: { ...state, turnRunning: false, approval: null, answering: null }, effects };
  }
  if (s.phase === "off") {
    // Track the turn even while voice is off, so starting mid-turn knows it.
    if (event.type === "turn-start") return { state: { ...s, turnRunning: true }, effects };
    if (event.type === "turn-end") return { state: { ...s, turnRunning: false }, effects };
    return { state: s, effects };
  }

  switch (event.type) {
    case "stop": {
      if (s.phase === "hearing") effects.push({ type: "end-recording", transcribe: false });
      if (s.speakingCount > 0) effects.push({ type: "stop-playback" });
      return { state: { ...initialVoiceState(), mode: s.mode, turnRunning: s.turnRunning }, effects };
    }

    case "speech-start": {
      // While an approval question is still playing, Cairn's own voice must not answer it.
      if (s.approval && !s.approval.asked) return { state: s, effects };
      if (s.phase === "hearing" || s.phase === "transcribing") return { state: s, effects };
      if (s.speakingCount > 0) {
        effects.push({ type: "stop-playback" });
        // The rest of this reply stays in the thread; don't read more of it.
        s = { ...s, speakingCount: 0, replyCapped: s.turnRunning };
      }
      effects.push({ type: "begin-recording" });
      const answering = s.approval?.asked ? s.approval.ask.callId : null;
      return { state: { ...s, phase: "hearing", answering }, effects };
    }

    case "interrupt": {
      // An approval question has to finish before it can be answered, so it isn't cut off.
      if (s.speakingCount === 0 || (s.approval && !s.approval.asked)) return { state: s, effects };
      effects.push({ type: "stop-playback" });
      return settle({ ...s, speakingCount: 0, replyCapped: s.turnRunning }, effects);
    }

    case "speech-end": {
      if (s.phase !== "hearing") return { state: s, effects };
      effects.push({ type: "end-recording", transcribe: true });
      s = { ...s, phase: "transcribing" };
      if (event.limit) s = speak(s, effects, LIMIT_NOTICE, "notice");
      return { state: s, effects };
    }

    case "transcript": {
      const text = event.text.trim();
      const answering = s.answering;
      s = { ...s, phase: "listening", answering: null };
      if (!text) return settle(s, effects);
      // The approval this speech answers, if it is still the one waiting.
      const approval = answering && s.approval?.ask.callId === answering ? s.approval : null;

      // "Stop" on its own always stops: the ask is declined and the turn is cancelled.
      if (isStopCommand(text)) {
        // Cancel the turn before declining, so the decline can't let another
        // prepared tool call through before the cancel lands.
        if (s.turnRunning) effects.push({ type: "abort-turn" });
        if (approval) {
          effects.push({ type: "respond-approval", callId: approval.ask.callId, nonce: approval.ask.nonce, approved: false });
          s = { ...s, approval: null };
        }
        if (s.speakingCount > 0) effects.push({ type: "stop-playback" });
        s = speak({ ...s, speakingCount: 0 }, effects, "Stopped.", "notice");
        return settle(s, effects);
      }

      if (answering) {
        // Answered on the card, or a different ask came up while this was being written down.
        if (!approval) return settle(s, effects);
        const { ask } = approval;
        if (parseSpokenAnswer(text) === "no") {
          effects.push({ type: "respond-approval", callId: ask.callId, nonce: ask.nonce, approved: false });
          s = speak({ ...s, approval: null }, effects, "Okay, I won't.", "notice");
          return settle(s, effects);
        }
        if (!canApproveBySpeech(ask)) {
          s = speak(s, effects, needsCardLine(opts.cardAction), "notice");
          return settle(s, effects);
        }
        if (parseSpokenAnswer(text) === "yes") {
          effects.push({ type: "respond-approval", callId: ask.callId, nonce: ask.nonce, approved: true });
          return settle({ ...s, approval: null }, effects);
        }
        s = speak({ ...s, approval: null }, effects, "I didn't catch a clear yes, so I'll leave it on the card.", "notice");
        return settle(s, effects);
      }

      effects.push({ type: "prompt", text });
      if (s.turnRunning) s = speak(s, effects, "Got it, I'll do that next.", "notice");
      return settle(s, effects);
    }

    case "turn-start":
      return settle({ ...s, turnRunning: true, spokenChars: 0, replyCapped: false }, effects);

    case "reply-sentence": {
      if (s.replyCapped) return settle(s, effects);
      // "I put the code in the thread." is a pointer, not the answer: it doesn't use up the reading budget.
      // The stream can join a pointer to the next sentence ("I put a table in the thread. Done."), so only the rest is charged.
      const pointers = [SPOKEN_CODE_NOTE, SPOKEN_TABLE_NOTE].filter((note) => event.text.includes(note));
      const prose = event.text.replace(SPOKEN_CODE_NOTE, "").replace(SPOKEN_TABLE_NOTE, "").trim();
      const charged = prose.length;
      if (charged === 0) {
        return settle(speak(s, effects, event.text, "reply"), effects);
      }
      if (s.spokenChars + charged > maxChars) {
        // An oversized first piece is read up to the limit, at a word boundary.
        // The pointer is said in full and the prose is cut on its own budget.
        const proseHead = s.spokenChars === 0 ? cutAtWord(prose, maxChars) : "";
        if (proseHead) s = speak({ ...s, spokenChars: proseHead.length }, effects, [...pointers, proseHead].join(" "), "reply");
        s = speak({ ...s, replyCapped: true }, effects, REST_IN_THREAD, "notice");
        return settle(s, effects);
      }
      s = speak({ ...s, spokenChars: s.spokenChars + charged }, effects, event.text, "reply");
      return settle(s, effects);
    }

    case "tool-status": {
      // Status lines fill silence only: never over a reply, an approval or the user.
      if (s.speakingCount > 0 || s.approval || s.phase === "hearing" || s.phase === "transcribing") return { state: s, effects };
      s = speak(s, effects, numbersToWords(spokenWithoutSecrets(event.text)), "status");
      return settle(s, effects);
    }

    case "approval-asked": {
      s = speak({ ...s, approval: { ask: event.ask, asked: false } }, effects, numbersToWords(spokenWithoutSecrets(event.prompt)), "approval");
      return settle(s, effects);
    }

    case "approval-resolved": {
      if (s.approval?.ask.callId !== event.callId) return { state: s, effects };
      return settle({ ...s, approval: null }, effects);
    }

    case "turn-end": {
      s = { ...s, turnRunning: false, approval: null };
      if (!event.ok) s = speak(s, effects, "That didn't finish. The details are in the thread.", "notice");
      return settle(s, effects);
    }

    case "sentence-done": {
      const speakingCount = Math.max(0, s.speakingCount - 1);
      let approval = s.approval;
      // The approval question was the last thing queued: once the queue drains, answers count.
      if (approval && !approval.asked && speakingCount === 0) approval = { ...approval, asked: true };
      return settle({ ...s, speakingCount, approval }, effects);
    }
  }
}
