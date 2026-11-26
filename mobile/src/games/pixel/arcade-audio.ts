/**
 * The pixel games' sound on mobile. Each effect is synthesised once into a WAV
 * in the cache and played with expo-audio. A build without the audio module
 * (an over-the-air update on an older binary) stays silent.
 */

import { requireOptionalNativeModule } from "expo";
import { File, Paths } from "expo-file-system";
import { renderWav, SOUNDS } from "@cairn/shared/arcade/pixel/sound";
import { getMeta, setMeta } from "@/db";

const MUTE_KEY = "arcade_muted";
const REPEAT_MS = 60;

type Audio = typeof import("expo-audio");
type Player = ReturnType<Audio["createAudioPlayer"]>;

let audio: Audio | null | undefined;
const players = new Map<string, Player>();
const lastAt = new Map<string, number>();

export const isArcadeMuted = (): boolean => getMeta(MUTE_KEY) === "1";
export const setArcadeMuted = (muted: boolean): void => setMeta(MUTE_KEY, muted ? "1" : "0");

function load(): Audio | null {
  if (audio !== undefined) return audio;
  if (!requireOptionalNativeModule("ExpoAudio")) return (audio = null);
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- importing it throws on a binary without the module
  audio = require("expo-audio") as Audio;
  // Game blips follow the silent switch and play over the user's music.
  audio.setAudioModeAsync({ playsInSilentMode: false, interruptionMode: "mixWithOthers" }).catch(() => {});
  return audio;
}

export function playArcadeSound(event: string): void {
  const tones = SOUNDS[event];
  if (!tones || isArcadeMuted()) return;
  const now = Date.now();
  if (now - (lastAt.get(event) ?? 0) < REPEAT_MS) return;
  lastAt.set(event, now);
  const lib = load();
  if (!lib) return;
  try {
    let player = players.get(event);
    if (!player) {
      const file = new File(Paths.cache, `arcade-${event}.wav`);
      file.create({ overwrite: true });
      file.writeSync(renderWav(tones));
      player = lib.createAudioPlayer(file.uri);
      players.set(event, player);
    } else {
      player.seekTo(0).catch(() => {});
    }
    player.play();
  } catch {
    // Sound is decoration: a full cache or a busy audio session never stops a game.
  }
}

/** Free the native players when a game closes. */
export function releaseArcadeSounds(): void {
  for (const player of players.values()) player.remove();
  players.clear();
}
