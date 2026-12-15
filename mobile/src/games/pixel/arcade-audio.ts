/**
 * The pixel games' sound on mobile. Each effect is synthesised once into a WAV
 * in the cache and played with expo-audio. A build without the audio module
 * (an over-the-air update on an older binary) stays silent.
 */

import { requireOptionalNativeModule } from "expo";
import { File, Paths } from "expo-file-system";
import { isAcousticSpace, MUFFLE_STEPS, muffleStep, reflectedWeapon, remainingEchoDelay, type AcousticEcho, type AcousticReflection, type AcousticSpace } from "@cairn/shared/arcade/pixel/acoustics";
import { BED_RATE, AMBIENCE_LAYERS, ambiencePan, AmbienceMix, renderAmbienceLoop, type AmbienceLayer, type AmbienceLevels } from "@cairn/shared/arcade/pixel/ambience";
import { arcadeFx, type AudioStyle } from "@cairn/shared/arcade/pixel/fx-settings";
import { CueGate, LoudnessBudget, EXPO_VOICES, panStep, reverbSend } from "@cairn/shared/arcade/pixel/mix";
import { effectKey, effectTakes } from "@cairn/shared/arcade/little-fire/audio-style";
import { cuePriority, pcmWav, pitchJitterFor, renderCueWav, renderPannedWav, renderReflectedWav, type Tone } from "@cairn/shared/arcade/pixel/sound";
import { getMeta, setMeta } from "@/db";
import { ArcadeVoices, disposePlayer } from "./arcade-voices";

const MUTE_KEY = "arcade_muted";
/** Bumped when the synth changes, so stale renders in the cache aren't reused. */
const CACHE = "arcade-sfx-v4";

type Audio = typeof import("expo-audio");
type Player = ReturnType<Audio["createAudioPlayer"]>;

let audio: Audio | null | undefined;
// Only reached after load() has found the module.
const voices = new ArcadeVoices<Player>((uri) => audio!.createAudioPlayer(uri), EXPO_VOICES);
const gate = new CueGate();
const budget = new LoudnessBudget();
/** The listener's space, from the game's ambience: the room baked into each effect. */
let space: AcousticSpace = "open";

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

function playReflected(key: string, event: string, tones: Tone[], reflection: AcousticReflection, level: number, priority: number, audioStyle: AudioStyle): boolean {
  const dry = reflectedWeapon(event);
  if (!dry) return false;
  // Quantize the clip so small camera changes reuse the same cached WAV.
  const delayMs = Math.max(16, Math.round(reflection.delayMs / 16) * 16);
  const gainStep = Math.round(reflection.gain * 40);
  const pan = Math.round(reflection.pan * 2) / 2;
  if (gainStep === 0) return false;

  const file = `reflection-${key}-${delayMs}-${gainStep}-${pan}`;
  return voices.play(file, () => cueFile(file, () =>
    renderReflectedWav(tones, effectTakes(effectKey(dry, audioStyle))[0], { delayMs, gain: gainStep / 40, pan })),
  (player) => { player.volume = level; }, priority);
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

export function playArcadeSound(event: string, reflection?: AcousticReflection, gain = 1, pan = 0, muffle = 0, audioStyle: AudioStyle = "original"): void {
  const bank = effectKey(event, audioStyle);
  const takes = effectTakes(bank);
  if (!takes.length || isArcadeMuted()) return;
  const volume = arcadeFx().sfxVolume;
  const now = Date.now();
  // Sim steps can be delivered in a burst after a slow WebView frame; the
  // gate still lets every chop and weapon release through.
  if (!volume || !gate.allow(event, pan, now)) return;
  if (!load()) return;
  const take = Math.floor(Math.random() * takes.length);
  const tones = takes[take];
  const stereo = panStep(pan);
  const step = muffleStep(muffle);
  const send = reverbSend(event);
  const base = `${bank}~${take}`;
  // Each distinct render is its own cached file: take, side, muffle step and room.
  const key = `${base}-p${stereo}-m${step}${send ? `-${space}` : ""}`;
  const priority = cuePriority(event);
  const level = gain * budget.admit(gain, now, priority, event) * volume;
  if (reflection && playReflected(base, event, tones, reflection, level, priority, audioStyle)) return;
  voices.play(
    key,
    () => cueFile(key, () => renderCueWav(tones, { pan: stereo, muffle: MUFFLE_STEPS[step], space, send })),
    (player) => {
      player.setPlaybackRate(pitchJitterFor(event));
      player.volume = level;
    },
    priority,
  );
}

export function playArcadeImpactEcho(echo: AcousticEcho): void {
  const delay = remainingEchoDelay(echo);
  const bank = effectKey(echo.event);
  const [tones] = effectTakes(bank);
  if (delay === undefined || !tones || isArcadeMuted()) return;
  if (!load()) return;
  const delayMs = Math.round(delay / 8) * 8;
  const pan = Math.round(echo.reflection.pan * 2) / 2;
  const key = `impact-echo-${bank}-${delayMs}-${pan}`;
  voices.play(key, () => cueFile(key, () => renderPannedWav(tones, pan, delayMs)),
    player => { player.volume = echo.gain * echo.reflection.gain * arcadeFx().sfxVolume; }, 0);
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
    const file = new File(Paths.cache, `arcade-bed-v2-${key}.wav`);
    if (!file.exists || !file.size) {
      const pcm = renderAmbienceLoop(layer, undefined, BED_RATE);
      const silent = side === "mono" ? undefined : new Float32Array(pcm.length);
      const wav = side === "left" ? pcmWav(pcm, silent, BED_RATE) : side === "right" ? pcmWav(silent!, pcm, BED_RATE) : pcmWav(pcm, undefined, BED_RATE);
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
  if (levels) space = isAcousticSpace(levels.space) ? levels.space : "open";
  const now = Date.now();
  const dt = bedAt ? Math.min(0.1, (now - bedAt) / 1000) : 1 / 60;
  bedAt = now;
  const cur = { ...bedMix.step(levels, isArcadeMuted(), dt) };
  const bedVolume = arcadeFx().ambienceVolume;
  for (const layer of AMBIENCE_LAYERS) cur[layer] *= bedVolume;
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
  gate.clear();
  budget.reset();
  space = "open";
  for (const { player } of beds.values()) {
    try {
      player.pause();
    } catch {
      // already gone
    }
    disposePlayer(player);
  }
  beds.clear();
  bedPan.clear();
  bedAt = 0;
  for (const l of AMBIENCE_LAYERS) bedMix.cur[l] = 0;
}
