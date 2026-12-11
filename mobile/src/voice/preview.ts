/**
 * "Play a sample" in voice settings: one line in the chosen natural voice.
 * It borrows the voice-chat audio session for as long as the line takes, so it
 * stays out of the way of a conversation that is using it.
 */
import { playPcm, VoiceSession } from "@modules/voice-session";
import { KOKORO_SAMPLE_RATE, KOKORO_SAMPLE_TEXT } from "@cairn/shared/voice/kokoro";

import { synthesizeNatural } from "./natural-voice";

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
    holding = false; // the conversation owns the audio now
  }
}

/** Resolves when the sample has played or a newer one replaced it. */
export async function previewVoice(voiceId: string): Promise<void> {
  if (!VoiceSession) return;
  if (conversation) throw new Error("End the voice conversation to hear a sample.");
  const mine = ++latest;
  VoiceSession.stopSpeaking();
  try {
    const pcm = await synthesizeNatural(KOKORO_SAMPLE_TEXT, voiceId, 1);
    if (mine !== latest) return;
    VoiceSession.activate();
    holding = true;
    const played = await playPcm(pcm, KOKORO_SAMPLE_RATE);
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
