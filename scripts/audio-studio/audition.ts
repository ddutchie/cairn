import { FOES } from "@cairn/shared/arcade/little-fire/foes";
import type { FoeKind } from "@cairn/shared/arcade/little-fire/models";
import { FOLEY, woundCue } from "@cairn/shared/arcade/little-fire/foley";
import { MASTER_RENDER_GAIN } from "@cairn/shared/arcade/pixel/mastering";
import { effectKey, effectTakes } from "@cairn/shared/arcade/little-fire/audio-style";
import type { AudioStyle } from "@cairn/shared/arcade/pixel/fx-settings";
import { RATE } from "@cairn/shared/arcade/pixel/sound";
import { lowpassPcm, renderPcm } from "@cairn/shared/arcade/pixel/synth";
import { muffleCutoff } from "@cairn/shared/arcade/pixel/acoustics";

// Scripted listening references, independent of frame rate and the live simulation.
export const walks: Record<string, string[]> = {
  "act1-day": ["amb-bird-chirp", "amb-leaves", "chop", "fell", "amb-scatter", "amb-woodpecker", "feed", "amb-log"],
  storm: ["amb-rain-roof", "amb-wind-gust", "amb-thunder", "amb-bridge", "amb-river-ripple", "amb-rain-roof", "amb-door", "amb-thunder", "amb-ember-pop"],
  "act1-village": ["amb-door", "amb-work-smith", "voice-smith-hum", "amb-work-wayfarer", "voice-wayfarer-ask", "voice-smith-cheer", "amb-work-peddler", "amb-work-mystic", "amb-work-keeper", "amb-work-nomad", "amb-door"],
  "act2-ruins": ["amb-ruin", "amb-wind-gust", "amb-scree", "amb-ember-pop", "amb-branch-creak"],
  dusk: ["amb-evening-song", "amb-river-ripple", "amb-bridge", "step-water", "amb-wet-boot", "amb-owl", "amb-door"],
  "night-patrol": ["amb-owl", "amb-branch-creak", "amb-move-stalker", "foe-ambient-growl", "foe-stalker-tell", "foe-stalker-pounce"],
  "night-raid": ["amb-move-imp", "foe-ambient-skeleton", "amb-move-skeleton", "foe-melee-tell", "foe-melee-strike", "amb-move-brute", "hero-hurt"],
  boss: ["amb-move-titan", "foe-ambient-titan", "amb-move-titan", "foe-titan-tell", "foe-titan-slam"],
  cave: ["amb-cave-drip", "amb-move-bat", "amb-cave-pebbles", "foe-ambient-bat", "amb-cave-groan", "amb-cave-moan", "amb-crypt-settle"],
  sluice: ["water-drop-light", "amb-cave-drip", "water-drop-deep", "step-water", "amb-wet-boot", "world-sluice", "amb-cave-pebbles", "amb-cave-moan"],
  winter: ["amb-snow-slip", "amb-breath-cold", "amb-ice", "amb-wind-gust", "amb-breath-warm", "amb-log"],
  cozy: ["amb-ember-pop", "penguin-chirp", "penguin-pat", "penguin-noot", "amb-log"],
  valhalla: ["amb-valhalla", "amb-kit-keeper", "amb-effort-keeper", "amb-thunder"],
};

export interface Audition {
  mode: string;
  audioStyle: AudioStyle;
  hero: string;
  armor: string;
  surface: string;
  foe: FoeKind;
  detail: "all" | "base" | "solo";
  distance: number;
  blocked: boolean;
}

export function audition(options: Audition) {
  const { mode, hero, armor, surface, foe, detail, distance, blocked } = options;
  const events: { at: number; name: string; pan: number; gain: number }[] = [];
  const add = (at: number, name: string, pan = 0, gain = .8) => {
    events.push({ at, name, pan, gain });
  };
  const ground = surface === "auto"
    ? mode === "winter" ? "snow" : mode === "cave" || mode === "sluice" ? "stone" : "grass"
    : surface;
  const steps = (start: number, count: number) => {
    for (let i = 0; i < count; i++) {
      const t = start + i * .36;
      add(t, "step-" + ground);
      if (i % 3 === 0) add(t + .035, "amb-gear-" + armor, 0, .5);
      if (i % 6 === 2) add(t + .04, "amb-kit-" + hero, 0, .42);
    }
  };
  if (mode === "reactions") {
    add(.1, FOES[foe].ambientCall, -.72, .35);
    add(1, "amb-alert-" + hero, 0, .56);
    add(2, "amb-effort-" + hero, 0, .72);
    add(3, "hero-hurt", 0, .65);
    add(3, "amb-pain-" + hero, 0, .78);
    add(4.15, "amb-breath-tired", 0, .58);
    add(5.17, "amb-breath-warm", 0, .58);
  } else if (mode === "field") {
    add(.12, "amb-bird-chirp", -.45);
    add(.72, "amb-bird-trill", .32);
    add(1.58, "amb-wind-gust", -.22);
    add(3.16, "amb-river-ripple", .42);
    add(4.42, "amb-ember-pop", -.15);
    add(5.22, "amb-ember-pop", -.15);
  } else if (mode === "hero") {
    steps(.1, 8);
    add(3.35, "amb-effort-" + hero);
    add(3.43, hero === "range" ? "fire-bow" : hero === "melee" ? "fire-blade" : "fire-magic");
  } else if (mode === "enemy") {
    add(.1, FOES[foe].ambientCall, -.66);
    for (let i = 0; i < 4; i++) add(1 + i * .47, "amb-move-" + foe, -.5 + i * .22);
    const attack: Record<string, string[]> = {
      bat: ["foe-bat-tell", "foe-bat-strike"], stalker: ["foe-stalker-tell", "foe-stalker-pounce"],
      spitter: ["foe-spit-tell", "foe-spit-release"], titan: ["foe-titan-tell", "foe-titan-slam"],
      shaman: ["foe-ward"],
    };
    (attack[foe] ?? ["foe-melee-tell", "foe-melee-strike"]).forEach((event, i) => add(3 + i * .64, event, .3));
    add(4.05, woundCue(foe), .3);
    add(4.6, FOES[foe].tuning.deathCue, .32);
  } else {
    const calls = walks[mode];
    calls.forEach((event, i) => add(.5 + i * 28 / calls.length, event, Math.sin(i * 2.2) * .6));
    if (mode !== "cozy") for (const start of [1, 9, 18, 25]) steps(start, 6);
  }
  const samples = RATE * (mode in walks ? 30 : 6);
  const left = new Float32Array(samples), right = new Float32Array(samples);
  const ends: number[] = [];
  let concurrent = 0;
  events.sort((a, b) => a.at - b.at).forEach(({ at, name, pan, gain }, i) => {
    const extra = name in FOLEY || /-(ask|cheer|sigh)$/.test(name);
    if ((detail === "base" && extra) || (detail === "solo" && !extra)) return;
    const takes = effectTakes(effectKey(name, options.audioStyle));
    if (!takes.length) throw new Error("Missing audition cue " + name);
    const dry = renderPcm(takes[i % takes.length], MASTER_RENDER_GAIN);
    const pcm = blocked || distance ? lowpassPcm(dry, muffleCutoff(.45 * distance + (blocked ? .5 : 0))) : dry;
    const level = gain * (1 - distance * .85) * (blocked ? .45 : 1);
    const l = level * Math.sqrt((1 - pan) / 2), r = level * Math.sqrt((1 + pan) / 2);
    const start = Math.floor(at * RATE);
    for (let j = 0; j < pcm.length && start + j < samples; j++) {
      left[start + j] += pcm[j] * l;
      right[start + j] += pcm[j] * r;
    }
    ends.push(at + pcm.length / RATE);
    concurrent = Math.max(concurrent, ends.filter(end => end > at).length);
  });
  return { left, right, rate: RATE, count: ends.length, concurrent };
}
