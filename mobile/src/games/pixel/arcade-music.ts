/**
 * A Little Fire's music on mobile: the same baked loops and stingers the Apple
 * TV plays, from the game's `music` messages (target level per track) and its
 * `sting-*` events. Loops glide toward their targets and stingers duck them,
 * as in the TV's SoundEngine. Follows the silent switch and the music volume
 * setting, like the effects. Without baked files (see
 * scripts/gen-arcade-music.js) or the audio module, it stays silent.
 */

import { requireOptionalNativeModule } from "expo";
import { arcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { MUSIC_TRACKS } from "@cairn/shared/arcade/little-fire/music";
import { MusicDuck, MusicMix, type MusicLevels } from "@cairn/shared/arcade/little-fire/systems/music";
import { disposePlayer } from "./arcade-voices";

type Audio = typeof import("expo-audio");
type Player = ReturnType<Audio["createAudioPlayer"]>;
type Assets = { music: Record<string, number>; stingers: Record<string, number> };

let audio: Audio | null | undefined;
let assets: Assets | undefined;

function lib(): Audio | null {
  if (audio !== undefined) return audio;
  if (!requireOptionalNativeModule("ExpoAudio")) return (audio = null);
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- importing it throws on a binary without the module
  audio = require("expo-audio") as Audio;
  // Same mode as the effects (arcade-audio.ts): follow the silent switch, mix with the user's music.
  audio.setAudioModeAsync({ playsInSilentMode: false, interruptionMode: "mixWithOthers" }).catch(() => {});
  return audio;
}

function files(): Assets {
  if (assets) return assets;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- generated, gitignored; absent in tests
    assets = require("./music-assets.generated") as Assets;
  } catch {
    assets = { music: {}, stingers: {} };
  }
  return assets;
}

type Loop = { player: Player; playing: boolean };
const loops = new Map<string, Loop>();
let targets: MusicLevels | undefined;
const mix = new MusicMix();
const duck = new MusicDuck();
let stinger: Player | undefined;
let lastStep = 0;

/** New target levels from the game (undefined when it goes quiet or pauses). */
export function setArcadeMusic(levels: MusicLevels | undefined): void {
  targets = levels;
}

/** Plays a stinger once and ducks the loops under it. Returns false when there is none. */
export function playArcadeStinger(id: string): boolean {
  const source = files().stingers[id];
  const a = lib();
  const volume = arcadeFx().musicVolume;
  if (source === undefined || !a || !volume) return false;
  try {
    if (stinger) { stinger.pause(); disposePlayer(stinger); }
    stinger = a.createAudioPlayer(source);
    stinger.volume = volume;
    stinger.play();
    // The baked stingers run 2–5 s; the duck covers most of a typical one.
    duck.trigger(Date.now(), 3.8);
  } catch {
    return false;
  }
  return true;
}

/** Advance the fades; call every ~60 ms while the game runs. */
export function stepArcadeMusic(muted: boolean): void {
  const now = Date.now();
  const dt = lastStep ? Math.min(0.2, (now - lastStep) / 1000) : 1 / 16;
  lastStep = now;
  const master = muted ? 0 : arcadeFx().musicVolume;
  const level = mix.step(targets, master === 0, dt);
  const ducked = duck.step(now, dt);
  for (const id of MUSIC_TRACKS) {
    let loop = loops.get(id);
    if (!loop) {
      const source = files().music[id];
      const a = lib();
      if (level[id] <= 0.004 || source === undefined || !a) continue;
      try {
        const player = a.createAudioPlayer(source);
        player.loop = true;
        player.volume = 0;
        loop = { player, playing: false };
        loops.set(id, loop);
      } catch {
        continue;
      }
    }
    try {
      loop.player.volume = Math.min(1, level[id] * master * ducked);
      if (level[id] > 0.002 && !loop.playing) {
        loop.player.seekTo(0).catch(() => {});
        loop.player.play();
        loop.playing = true;
      } else if (level[id] === 0 && loop.playing) {
        loop.player.pause();
        loop.playing = false;
      }
    } catch {
      // Music is decoration, like the effects.
    }
  }
}

/** Stop and free everything when a game closes or pauses. */
export function releaseArcadeMusic(): void {
  for (const { player } of loops.values()) {
    try { player.pause(); } catch { /* already gone */ }
    disposePlayer(player);
  }
  loops.clear();
  if (stinger) {
    try { stinger.pause(); } catch { /* already gone */ }
    disposePlayer(stinger);
    stinger = undefined;
  }
  targets = undefined;
  for (const id of MUSIC_TRACKS) mix.cur[id] = 0;
  duck.reset();
  lastStep = 0;
}
