/**
 * The pixel games' sound on mobile. Each effect is synthesised once into a WAV
 * in the cache and played with expo-audio. A build without the audio module
 * (an over-the-air update on an older binary) stays silent.
 */

import { requireOptionalNativeModule } from "expo";
import { File, Paths } from "expo-file-system";
import { reflectedWeapon, remainingEchoDelay, type AcousticEcho, type AcousticReflection } from "@cairn/shared/arcade/pixel/acoustics";
import { AMBIENCE_LAYERS, ambiencePan, AmbienceMix, renderAmbienceLoop, type AmbienceLayer, type AmbienceLevels } from "@cairn/shared/arcade/pixel/ambience";
import { cuePriority, pcmWav, pitchJitterFor, renderPannedWav, renderReflectedWav, renderWav, SOUNDS, type Tone } from "@cairn/shared/arcade/pixel/sound";
import { getMeta, setMeta } from "@/db";
import { ArcadeVoices } from "./arcade-voices";

const MUTE_KEY = "arcade_muted";
const REPEAT_MS = 60;

type Audio = typeof import("expo-audio");
type Player = ReturnType<Audio["createAudioPlayer"]>;

let audio: Audio | null | undefined;
const voices = new ArcadeVoices<Player>();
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

function playReflected(lib: Audio, event: string, tones: Tone[], reflection: AcousticReflection): boolean {
  const dry = reflectedWeapon(event);
  if (!dry) return false;
  // Quantize the clip so small camera changes reuse the same cached WAV.
  const delayMs = Math.max(16, Math.round(reflection.delayMs / 16) * 16);
  const gainStep = Math.round(reflection.gain * 40);
  const pan = Math.round(reflection.pan * 2) / 2;
  if (gainStep === 0) return false;

  const key = `reflection-${event}-${delayMs}-${gainStep}-${pan}`;
  return voices.play(key, () => lib.createAudioPlayer(cueFile(key, () =>
    renderReflectedWav(tones, SOUNDS[dry], { delayMs, gain: gainStep / 40, pan }))));
}

function cueFile(key: string, render: () => Uint8Array): string {
  const file = new File(Paths.cache, `arcade-sfx-v2-${key}.wav`);
  if (!file.exists || !file.size) {
    const wav = render();
    file.create({ overwrite: true });
    file.writeSync(wav);
  }
  return file.uri;
}

export function playArcadeSound(event: string, reflection?: AcousticReflection, gain = 1, pan = 0): void {
  const tones = SOUNDS[event];
  if (!tones || isArcadeMuted()) return;
  // Sim steps can be delivered in a burst after a slow WebView frame. Each
  // chop and weapon release still needs its own cue.
  const throttle = !(event === "chop" || event === "fire-magic" || event === "fire-magic-cave" || reflectedWeapon(event));
  const stereo = Math.round(pan * 2) / 2;
  const key = stereo ? `${event}-pan-${stereo}` : event;
  const now = Date.now();
  if (throttle && now - (lastAt.get(key) ?? -REPEAT_MS) < REPEAT_MS) return;
  const lib = load();
  if (!lib) return;
  const played = (reflection && playReflected(lib, event, tones, reflection)) || voices.play(
    key,
    () => lib.createAudioPlayer(cueFile(key, () => stereo ? renderPannedWav(tones, stereo) : renderWav(tones))),
    (player) => {
      player.setPlaybackRate(pitchJitterFor(event));
      player.volume = gain;
    },
    cuePriority(event),
  );
  if (played && throttle) lastAt.set(key, now);
}

export function playArcadeImpactEcho(echo: AcousticEcho): void {
  const delay = remainingEchoDelay(echo);
  const tones = SOUNDS[echo.event];
  if (delay === undefined || !tones || isArcadeMuted()) return;
  const lib = load();
  if (!lib) return;
  const delayMs = Math.round(delay / 8) * 8;
  const pan = Math.round(echo.reflection.pan * 2) / 2;
  const key = `impact-echo-${echo.event}-${delayMs}-${pan}`;
  voices.play(key, () => lib.createAudioPlayer(cueFile(key, () => renderPannedWav(tones, pan, delayMs))),
    player => { player.volume = echo.gain * echo.reflection.gain; }, 0);
}

const beds = new Map<string, { player: Player; volume: number }>();
const bedMix = new AmbienceMix();
const bedPan = new Map<AmbienceLayer, number>();
let bedAt = 0;

function mixBed(lib: Audio, layer: AmbienceLayer, side: "left" | "right" | "mono", level: number): void {
  const key = side === "mono" ? layer : `${layer}-${side}`;
  const volume = Math.round(level * 100) / 100;
  let bed = beds.get(key);
  if (!bed) {
    if (volume <= 0) return;
    const file = new File(Paths.cache, `arcade-bed-${key}.wav`);
    if (!file.exists || !file.size) {
      const pcm = renderAmbienceLoop(layer);
      const silent = side === "mono" ? undefined : new Float32Array(pcm.length);
      const wav = side === "left" ? pcmWav(pcm, silent) : side === "right" ? pcmWav(silent!, pcm) : pcmWav(pcm);
      file.create({ overwrite: true });
      file.writeSync(wav);
    }
    const player = lib.createAudioPlayer(file.uri);
    player.loop = true;
    bed = { player, volume: 0 };
    beds.set(key, bed);
  }
  if (bed.volume === volume) return;
  bed.player.volume = volume;
  if (volume === 0) bed.player.pause();
  else if (bed.volume === 0) bed.player.play();
  bed.volume = volume;
}

/** Mix directional sources independently from the one-shot voice budget. */
export function updateArcadeAmbience(levels: AmbienceLevels | undefined): void {
  const now = Date.now();
  const dt = bedAt ? Math.min(0.1, (now - bedAt) / 1000) : 1 / 60;
  bedAt = now;
  const cur = bedMix.step(levels, isArcadeMuted(), dt);
  if (!beds.size && !AMBIENCE_LAYERS.some(layer => cur[layer] > 0)) return;
  const lib = load();
  if (!lib) return;
  try {
    for (const layer of AMBIENCE_LAYERS) {
      const target = ambiencePan(levels, layer);
      if (target === undefined && !bedPan.has(layer)) {
        mixBed(lib, layer, "mono", cur[layer]);
        continue;
      }
      const previous = bedPan.get(layer) ?? 0;
      const pan = previous + ((target ?? 0) - previous) * (1 - Math.exp(-7 * dt));
      bedPan.set(layer, pan);
      mixBed(lib, layer, "mono", 0);
      mixBed(lib, layer, "left", cur[layer] * Math.min(1, 1 - pan));
      mixBed(lib, layer, "right", cur[layer] * Math.min(1, 1 + pan));
    }
  } catch {
    // Ambience is decoration, like the effects.
  }
}

/** Free the native players when a game closes. */
export function releaseArcadeSounds(): void {
  voices.clear();
  lastAt.clear();
  for (const { player } of beds.values()) player.remove();
  beds.clear();
  bedPan.clear();
  bedAt = 0;
  for (const l of AMBIENCE_LAYERS) bedMix.cur[l] = 0;
}
