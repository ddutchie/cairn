/**
 * Voice conversation settings, on this device only (the meta table, never synced).
 * Both start off: voice conversations are new on iPhone and need a real phone to
 * try, and the natural voice needs a converted model copied in first.
 */
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

import { getMeta, setMeta } from "@/db";
import { VoiceSession } from "@modules/voice-session";

function makeSetting(key: string) {
  let value: boolean | null = null;
  const listeners = new Set<() => void>();
  const subscribe = (cb: () => void): (() => void) => {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  };
  const get = (): boolean => {
    if (value === null) {
      try {
        value = getMeta(key) === "1";
      } catch {
        value = false;
      }
    }
    return value;
  };
  const set = (on: boolean): void => {
    value = on;
    try {
      setMeta(key, on ? "1" : "0");
    } catch {
      // the in-memory value still drives this session
    }
    listeners.forEach((l) => l());
  };
  const use = (): boolean => useSyncExternalStore(subscribe, get, get);
  return { get, set, use };
}

const conversations = makeSetting("voice.conversations");
const natural = makeSetting("voice.naturalVoice");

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
