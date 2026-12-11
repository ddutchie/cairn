/**
 * "Play a sample" in voice settings: one line in a natural voice or the iPhone's own.
 * It borrows the voice-chat audio session for as long as the line takes, so it
 * stays out of the way of a conversation that is using it.
 */
import { playPcm, speakText, VoiceSession } from "@modules/voice-session";

import { synthesizeNatural } from "./natural-voice";
import { NATURAL_SAMPLE_RATE, NATURAL_SAMPLE_TEXT } from "./phonon-voices";

let conversation = false;
/** Only the newest sample plays. */
let latest = 0;
/** A sample activated the audio session and nothing has given it back yet. */
let holding = false;

/** The voice session says when a conversation starts and ends. */
export function setConversationRunning(running: boolean): void {
  conversation = running;
  if (running) {
    latest += 1;
    // A sample still playing would talk over the conversation.
    if (holding) VoiceSession?.stopSpeaking();
    holding = false; // the conversation owns the audio now
  }
}

/**
 * `voiceId` is a natural voice, or null for the iPhone's built-in one.
 * Resolves when the sample has played or a newer one replaced it.
 */
export async function previewVoice(voiceId: string | null): Promise<void> {
  if (!VoiceSession) return;
  if (conversation) throw new Error("End the voice conversation to hear a sample.");
  const mine = ++latest;
  VoiceSession.stopSpeaking();
  try {
    const pcm = voiceId === null ? null : await synthesizeNatural(NATURAL_SAMPLE_TEXT, voiceId);
    if (mine !== latest) return;
    VoiceSession.activate();
    holding = true;
    const played = pcm ? await playPcm(pcm, NATURAL_SAMPLE_RATE) : await speakText(NATURAL_SAMPLE_TEXT);
    // A sample cut off by a newer one is expected; one that wouldn't play is not.
    if (!played && mine === latest) throw new Error("Couldn't play the sample.");
  } finally {
    // A newer sample, or a conversation that has started since, owns the audio now. The newest
    // one releases it even if it failed after cutting an earlier sample off.
    if (mine === latest && holding) {
      holding = false;
      VoiceSession.deactivate();
    }
  }
}
