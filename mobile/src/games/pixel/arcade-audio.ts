/**
 * The pixel games' sound on mobile. Each effect is synthesised once into a WAV
 * in the cache and played with expo-audio. A build without the audio module
 * (an over-the-air update on an older binary) stays silent.
 */

import { requireOptionalNativeModule } from "expo";
import { File, Paths } from "expo-file-system";
import { CueGate, LoudnessBudget, EXPO_VOICES } from "@cairn/shared/arcade/pixel/mix";
import { pitchJitterFor, renderCueWav, soundTakes } from "@cairn/shared/arcade/pixel/sound";
import { getMeta, setMeta } from "@/db";
import { ArcadeVoices } from "./arcade-voices";

const MUTE_KEY = "arcade_muted";
/** Bumped when the synth changes, so stale renders in the cache aren't reused. */
const CACHE = "arcade-sfx-v5";

type Audio = typeof import("expo-audio");
type Player = ReturnType<Audio["createAudioPlayer"]>;

let audio: Audio | null | undefined;
// Only reached after load() has found the module.
const voices = new ArcadeVoices<Player>((uri) => audio!.createAudioPlayer(uri), EXPO_VOICES);
const gate = new CueGate();
const budget = new LoudnessBudget();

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

function cueFile(key: string, render: () => Uint8Array): string {
  const file = new File(Paths.cache, `${CACHE}-${key}.wav`);
  if (!file.exists || !file.size) {
    const wav = render();
    file.create({ overwrite: true });
    file.writeSync(wav);
  }
  return file.uri;
}

export function playArcadeSound(event: string): void {
  const takes = soundTakes(event);
  if (!takes.length || isArcadeMuted()) return;
  const now = Date.now();
  if (!gate.allow(event, now) || !load()) return;
  const take = Math.floor(Math.random() * takes.length);
  const key = `${event}~${take}`;
  const level = budget.admit(event, now);
  voices.play(
    key,
    () => cueFile(key, () => renderCueWav(event, takes[take])),
    (player) => {
      player.setPlaybackRate(pitchJitterFor(event));
      player.volume = level;
    },
  );
}

/** Free the native players when a game closes. */
export function releaseArcadeSounds(): void {
  voices.clear();
  gate.clear();
  budget.reset();
}
