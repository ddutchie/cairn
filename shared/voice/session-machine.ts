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
 * - A long reply is read up to `maxSpokenChars`, then "The rest is in the thread."
 */
import { canApproveBySpeech, isStopCommand, parseSpokenAnswer, type VoiceAsk } from "./approvals";
import { REST_IN_THREAD } from "./context";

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
}

export type VoiceEvent =
  | { type: "start"; mode: VoiceMode }
  | { type: "stop" }
  | { type: "speech-start" }
  | { type: "speech-end" }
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

export interface MachineOptions {
  /** Characters of one reply read aloud before "The rest is in the thread." (default 600). */
  maxSpokenChars?: number;
}

export function initialVoiceState(): VoiceState {
  return { phase: "off", mode: "push-to-talk", turnRunning: false, speakingCount: 0, spokenChars: 0, replyCapped: false, approval: null };
}

interface Result {
  state: VoiceState;
  effects: VoiceEffect[];
}

function idlePhase(s: VoiceState): VoicePhase {
  if (s.phase === "off") return "off";
  if (s.speakingCount > 0) return "speaking";
  if (s.turnRunning && !s.approval) return "thinking";
  return "listening";
}

function settle(state: VoiceState, effects: VoiceEffect[]): Result {
  return { state: { ...state, phase: idlePhase(state) }, effects };
}

function speak(state: VoiceState, effects: VoiceEffect[], text: string, kind: "reply" | "status" | "notice" | "approval"): VoiceState {
  effects.push({ type: "speak", text, kind });
  return { ...state, speakingCount: state.speakingCount + 1 };
}

export function stepVoice(state: VoiceState, event: VoiceEvent, opts: MachineOptions = {}): Result {
  const maxChars = opts.maxSpokenChars ?? 600;
  const effects: VoiceEffect[] = [];
  let s = state;

  if (event.type === "start") {
    return { state: { ...initialVoiceState(), mode: event.mode, phase: "listening", turnRunning: state.turnRunning }, effects };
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
      return { state: { ...s, phase: "hearing" }, effects };
    }

    case "speech-end": {
      if (s.phase !== "hearing") return { state: s, effects };
      effects.push({ type: "end-recording", transcribe: true });
      return { state: { ...s, phase: "transcribing" }, effects };
    }

    case "transcript": {
      const text = event.text.trim();
      s = { ...s, phase: "listening" };
      if (!text) return settle(s, effects);

      if (s.approval) {
        const { ask } = s.approval;
        if (isStopCommand(text) || parseSpokenAnswer(text) === "no") {
          effects.push({ type: "respond-approval", callId: ask.callId, nonce: ask.nonce, approved: false });
          s = speak({ ...s, approval: null }, effects, "Okay, I won't.", "notice");
          return settle(s, effects);
        }
        if (!canApproveBySpeech(ask)) {
          s = speak(s, effects, "That one needs a click on the card.", "notice");
          return settle(s, effects);
        }
        if (parseSpokenAnswer(text) === "yes") {
          effects.push({ type: "respond-approval", callId: ask.callId, nonce: ask.nonce, approved: true });
          return settle({ ...s, approval: null }, effects);
        }
        s = speak({ ...s, approval: null }, effects, "I didn't catch a clear yes, so I'll leave it on the card.", "notice");
        return settle(s, effects);
      }

      if (isStopCommand(text)) {
        if (s.turnRunning) effects.push({ type: "abort-turn" });
        if (s.speakingCount > 0) effects.push({ type: "stop-playback" });
        s = speak({ ...s, speakingCount: 0 }, effects, "Stopped.", "notice");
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
      if (s.spokenChars + event.text.length > maxChars && s.spokenChars > 0) {
        s = speak({ ...s, replyCapped: true }, effects, REST_IN_THREAD, "notice");
        return settle(s, effects);
      }
      s = speak({ ...s, spokenChars: s.spokenChars + event.text.length }, effects, event.text, "reply");
      return settle(s, effects);
    }

    case "tool-status": {
      // Status lines fill silence only: never over a reply, an approval or the user.
      if (s.speakingCount > 0 || s.approval || s.phase === "hearing" || s.phase === "transcribing") return { state: s, effects };
      s = speak(s, effects, event.text, "status");
      return settle(s, effects);
    }

    case "approval-asked": {
      s = speak({ ...s, approval: { ask: event.ask, asked: false } }, effects, event.prompt, "approval");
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
