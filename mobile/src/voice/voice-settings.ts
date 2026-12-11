/**
 * Voice conversation settings, on this device only (the meta table, never synced).
 * Both start off: voice conversations are new on iPhone and need a real phone to
 * try, and the natural voice is a download.
 */
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

import { getMeta, setMeta } from "@/db";
import { DEFAULT_KOKORO_VOICE, isKokoroVoice } from "@cairn/shared/voice/kokoro";
import { VoiceSession } from "@modules/voice-session";

function makeSetting<T>(key: string, parse: (stored: string | null) => T, store: (value: T) => string) {
  let value: T | null = null;
  const listeners = new Set<() => void>();
  const subscribe = (cb: () => void): (() => void) => {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  };
  const get = (): T => {
    if (value === null) {
      try {
        value = parse(getMeta(key) ?? null);
      } catch {
        value = parse(null);
      }
    }
    return value;
  };
  /** False when it couldn't be saved; the choice still holds until Cairn restarts. */
  const set = (next: T): boolean => {
    value = next;
    let saved = true;
    try {
      setMeta(key, store(next));
    } catch {
      saved = false;
    }
    listeners.forEach((l) => l());
    return saved;
  };
  const use = (): T => useSyncExternalStore(subscribe, get, get);
  return { get, set, use };
}

const makeSwitch = (key: string) => makeSetting<boolean>(key, (s) => s === "1", (on) => (on ? "1" : "0"));

const conversations = makeSwitch("voice.conversations");
const natural = makeSwitch("voice.naturalVoice");
const kokoroVoice = makeSetting<string>(
  "voice.kokoroVoice",
  (s) => (s && isKokoroVoice(s) ? s : DEFAULT_KOKORO_VOICE),
  (id) => id,
);

/** Whether this build can hold a voice conversation at all (iOS with the voice-session module). */
export const voiceConversationsSupported = Platform.OS === "ios" && VoiceSession != null;

/** Whether the voice button shows in Chat. */
export const getVoiceConversations = (): boolean => voiceConversationsSupported && conversations.get();
export const setVoiceConversations = conversations.set;
export const useVoiceConversations = (): boolean => conversations.use() && voiceConversationsSupported;

/** Speak with Kokoro when it's installed; the system voice otherwise. */
export const getNaturalVoice = natural.get;
export const setNaturalVoice = natural.set;
export const useNaturalVoice = natural.use;

/** Which of the natural voices speaks. */
export const getKokoroVoice = kokoroVoice.get;
export const setKokoroVoice = kokoroVoice.set;
export const useKokoroVoice = kokoroVoice.use;
