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

/** The voice session says when a conversation starts and ends. */
export function setConversationRunning(running: boolean): void {
  conversation = running;
  if (running) latest += 1;
}

/** Resolves when the sample has played or a newer one replaced it. */
export async function previewVoice(voiceId: string): Promise<void> {
  if (!VoiceSession) return;
  if (conversation) throw new Error("End the voice conversation to hear a sample.");
  const mine = ++latest;
  VoiceSession.stopSpeaking();
  const pcm = await synthesizeNatural(KOKORO_SAMPLE_TEXT, voiceId, 1);
  if (mine !== latest) return;
  VoiceSession.activate();
  try {
    await playPcm(pcm, KOKORO_SAMPLE_RATE);
  } finally {
    // A newer sample, or a conversation that has started since, owns the audio now.
    if (mine === latest) VoiceSession.deactivate();
  }
}
