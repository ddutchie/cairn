/**
 * "Read aloud" on a chat reply: one shared player, one message at a time.
 * Starting another message stops the first; pressing again stops it.
 */
import { useSyncExternalStore } from "react";
import { cairnNameForId } from "@/lib/cairn-name-lookup";
import { splitSpeakable } from "../../../shared/voice/sentences";
import { SentencePlayer } from "./player";
import { getVoiceSettings, onVoiceSettingsChange } from "./settings";

let player: SentencePlayer | null = null;
let watchingSettings = false;
let readingKey: string | null = null;
const listeners = new Set<() => void>();

function setReading(key: string | null): void {
  readingKey = key;
  for (const l of listeners) l();
}

export function stopReadingAloud(): void {
  player?.stop();
  setReading(null);
}

/** Read a message's text aloud; `key` identifies the message for the button state. */
export function readAloud(key: string, markdown: string): void {
  stopReadingAloud();
  const sentences = splitSpeakable(markdown, cairnNameForId);
  if (!sentences.length) return;
  player ??= new SentencePlayer(getVoiceSettings);
  if (!watchingSettings) {
    watchingSettings = true;
    // Turning voice mode off stops reading too (its Stop button disappears with it).
    onVoiceSettingsChange(() => {
      if (!getVoiceSettings().enabled && readingKey !== null) stopReadingAloud();
    });
  }
  setReading(key);
  let left = sentences.length;
  for (const text of sentences) {
    player.enqueue(text, () => {
      left -= 1;
      if (left === 0 && readingKey === key) setReading(null);
    });
  }
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** True while `key` is being read aloud. */
export function useReadingAloud(key: string): boolean {
  return useSyncExternalStore(subscribe, () => readingKey === key, () => false);
}
