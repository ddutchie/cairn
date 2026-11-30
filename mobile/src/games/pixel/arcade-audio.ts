/**
 * The pixel games' sound on mobile. Each effect is synthesised once into a WAV
 * in the cache and played with expo-audio. A build without the audio module
 * (an over-the-air update on an older binary) stays silent.
 */

import { requireOptionalNativeModule } from "expo";
import { File, Paths } from "expo-file-system";
import { reflectedWeapon, type AcousticReflection } from "@cairn/shared/arcade/pixel/acoustics";
import { AMBIENCE_LAYERS, AmbienceMix, renderAmbienceLoop, type AmbienceLayer, type AmbienceLevels } from "@cairn/shared/arcade/pixel/ambience";
import { pcmWav, pitchJitterFor, renderReflectedWav, renderWav, SOUNDS, type Tone } from "@cairn/shared/arcade/pixel/sound";
import { getMeta, setMeta } from "@/db";

const MUTE_KEY = "arcade_muted";
const REPEAT_MS = 60;

type Audio = typeof import("expo-audio");
type Player = ReturnType<Audio["createAudioPlayer"]>;

let audio: Audio | null | undefined;
const players = new Map<string, Player>();
const lastAt = new Map<string, number>();
const reflectionPlayers = new Map<string, Player>();
const MAX_REFLECTION_PLAYERS = 8;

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

function reflectedPlayer(lib: Audio, event: string, tones: Tone[], reflection: AcousticReflection): Player | undefined {
  const dry = reflectedWeapon(event);
  if (!dry) return;
  // Quantize the clip so small camera changes reuse the same cached WAV.
  const delayMs = Math.max(16, Math.round(reflection.delayMs / 16) * 16);
  const gainStep = Math.round(reflection.gain * 40);
  const pan = Math.round(reflection.pan * 2) / 2;
  if (gainStep === 0) return;

  const key = `${event}-${delayMs}-${gainStep}-${pan}`;
  try {
    let player = reflectionPlayers.get(key);
    if (player) {
      player.seekTo(0).catch(() => {});
      reflectionPlayers.delete(key);
    } else {
      const file = new File(Paths.cache, `arcade-reflection-${key}.wav`);
      if (!file.exists) {
        file.create({ overwrite: true });
        file.writeSync(renderReflectedWav(tones, SOUNDS[dry], { delayMs, gain: gainStep / 40, pan }));
      }
      player = lib.createAudioPlayer(file.uri);
    }
    reflectionPlayers.set(key, player);
    if (reflectionPlayers.size > MAX_REFLECTION_PLAYERS) {
      const oldest = reflectionPlayers.keys().next().value;
      if (oldest !== undefined) {
        reflectionPlayers.get(oldest)?.remove();
        reflectionPlayers.delete(oldest);
      }
    }
    return player;
  } catch {
    // If a reflected clip can't be loaded, use the existing dry/cave cue.
    return undefined;
  }
}

export function playArcadeSound(event: string, reflection?: AcousticReflection): void {
  const tones = SOUNDS[event];
  if (!tones || isArcadeMuted()) return;
  const now = Date.now();
  if (now - (lastAt.get(event) ?? 0) < REPEAT_MS) return;
  lastAt.set(event, now);
  const lib = load();
  if (!lib) return;
  try {
    const echo = reflection && reflectedPlayer(lib, event, tones, reflection);
    if (echo) {
      echo.play();
      return;
    }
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
    const rate = pitchJitterFor(event);
    (player as { setPlaybackRate?: (r: number) => void }).setPlaybackRate?.(rate);
    player.play();
  } catch {
    // Sound is decoration: a full cache or a busy audio session never stops a game.
  }
}

const beds = new Map<AmbienceLayer, Player>();
const bedMix = new AmbienceMix();
let bedAt = 0;
let bedVol: Record<string, number> = {};

/**
 * Ambient beds: each layer a looping file (rendered once into the cache)
 * whose volume follows the game's levels, damped. Call every frame;
 * `undefined` fades everything out (paused, backgrounded, run over).
 */
export function updateArcadeAmbience(levels: AmbienceLevels | undefined): void {
  const now = Date.now();
  const dt = bedAt ? Math.min(0.1, (now - bedAt) / 1000) : 1 / 60;
  bedAt = now;
  const cur = bedMix.step(levels, isArcadeMuted(), dt);
  const audible = AMBIENCE_LAYERS.some((l) => cur[l] > 0);
  if (!audible && !beds.size) return;
  const lib = load();
  if (!lib) return;
  try {
    for (const layer of AMBIENCE_LAYERS) {
      const v = Math.round(cur[layer] * 100) / 100;
      let player = beds.get(layer);
      if (!player) {
        if (v <= 0) continue;
        const file = new File(Paths.cache, `arcade-bed-${layer}.wav`);
        if (!file.exists) {
          file.create({ overwrite: true });
          file.writeSync(pcmWav(renderAmbienceLoop(layer)));
        }
        player = lib.createAudioPlayer(file.uri);
        player.loop = true;
        player.volume = 0;
        player.play();
        beds.set(layer, player);
        bedVol[layer] = 0;
      }
      // Volume writes cross the native bridge: only when they change.
      if (bedVol[layer] !== v) {
        player.volume = v;
        bedVol[layer] = v;
      }
    }
  } catch {
    // Ambience is decoration, like the effects.
  }
}

/** Free the native players when a game closes. */
export function releaseArcadeSounds(): void {
  for (const player of players.values()) player.remove();
  players.clear();
  for (const player of reflectionPlayers.values()) player.remove();
  reflectionPlayers.clear();
  for (const player of beds.values()) player.remove();
  beds.clear();
  bedVol = {};
  bedAt = 0;
  for (const l of AMBIENCE_LAYERS) bedMix.cur[l] = 0;
}
