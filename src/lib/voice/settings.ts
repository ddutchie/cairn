/**
 * Voice mode settings, kept on this machine (localStorage). Voice is off until
 * the user turns it on in Settings → Voice.
 */
import { useSyncExternalStore } from "react";
import { storage } from "@/lib/storage";
import { DEFAULT_KOKORO_VOICE, isKokoroVoice, clampSpeed } from "../../../shared/voice/kokoro";
import { isNaturalVoiceId } from "../../../shared/voice/phonon";
import type { VoiceMode } from "../../../shared/voice/session-machine";

export type VoiceEngine = "natural" | "system";

export interface VoiceSettings {
  enabled: boolean;
  /** The natural voice (downloaded: Phonon on Apple silicon, Kokoro elsewhere) or the system voice (built in, robotic). */
  engine: VoiceEngine;
  /** A Kokoro or Phonon voice id; whichever this computer doesn't use falls back to its default. */
  voice: string;
  speed: number;
  mode: VoiceMode;
  /** Keep the computer awake while voice mode is on. */
  keepAwake: boolean;
  /** Read status lines ("Searching your notes.") while Cairn works. */
  statusLines: boolean;
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  enabled: false,
  engine: "natural",
  voice: DEFAULT_KOKORO_VOICE,
  speed: 1,
  mode: "hands-free",
  keepAwake: true,
  statusLines: true,
};

const KEY = "voice-settings";
const listeners = new Set<() => void>();
let cached: VoiceSettings | null = null;

function normalize(raw: Partial<VoiceSettings> | null): VoiceSettings {
  const s = { ...DEFAULT_VOICE_SETTINGS, ...(raw ?? {}) };
  return {
    enabled: s.enabled === true,
    // Anything but "system" is the natural voice; earlier versions stored "kokoro".
    engine: s.engine === "system" ? "system" : "natural",
    voice: isKokoroVoice(s.voice) || isNaturalVoiceId(s.voice) ? s.voice : DEFAULT_KOKORO_VOICE,
    speed: clampSpeed(Number(s.speed)),
    mode: s.mode === "push-to-talk" ? "push-to-talk" : "hands-free",
    keepAwake: s.keepAwake !== false,
    statusLines: s.statusLines !== false,
  };
}

export function getVoiceSettings(): VoiceSettings {
  if (!cached) cached = normalize(storage.get<Partial<VoiceSettings>>(KEY));
  return cached;
}

export function updateVoiceSettings(patch: Partial<VoiceSettings>): VoiceSettings {
  cached = normalize({ ...getVoiceSettings(), ...patch });
  storage.set(KEY, cached);
  for (const l of listeners) l();
  return cached;
}

/** Called whenever voice settings change. Returns an unsubscribe function. */
export function onVoiceSettingsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const subscribe = onVoiceSettingsChange;

export function useVoiceSettings(): VoiceSettings {
  return useSyncExternalStore(subscribe, getVoiceSettings, () => DEFAULT_VOICE_SETTINGS);
}
