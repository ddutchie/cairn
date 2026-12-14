/**
 * Babble voices: characters "speak" in short synthesised syllables instead of
 * words. Each syllable is a buzzy glottal tone shaped by two vowel formants
 * (band-passed sawtooth), so a line of text comes out as a run of a-e-i-o-u
 * sounds at the speaker's pitch. Every voice also has a closed-mouth hum (a
 * greeting or a thinking "hmm") and a short "huh" grunt of effort or approval.
 * Pure TypeScript, data only.
 */

import type { Tone } from "./synth";

export const SYLLABLES = ["a", "e", "i", "o", "u"] as const;
export type Syllable = (typeof SYLLABLES)[number];
export type Utterance = Syllable | "hum" | "huh" | "ask" | "sigh" | "cheer";

/** Formants (Hz) for each vowel: the two bands that make it sound like that vowel. */
const FORMANTS: Record<Syllable, [number, number]> = {
  a: [730, 1150], e: [480, 1850], i: [320, 2250], o: [470, 850], u: [340, 760],
};

export interface VoiceSpec {
  /** Speaking pitch in Hz. */
  pitch: number;
  /** Formant scale: above 1 is a smaller, brighter throat. */
  throat: number;
  /** Breathiness 0..1 (a noise layer under the tone). */
  breath: number;
  /** Wobble in the pitch (fraction), for an old or excitable voice. */
  wobble: number;
  /** Syllable length in seconds. */
  length: number;
  /** Peak level. */
  v: number;
}

/** A Little Fire's wanderers by role, plus the rim nomad. */
export const VOICES = {
  smith: { pitch: 92, throat: 0.88, breath: 0.35, wobble: 0.01, length: 0.09, v: 0.34 },
  wayfarer: { pitch: 128, throat: 1, breath: 0.15, wobble: 0.012, length: 0.08, v: 0.3 },
  keeper: { pitch: 150, throat: 0.96, breath: 0.25, wobble: 0.035, length: 0.1, v: 0.28 },
  mystic: { pitch: 205, throat: 1.12, breath: 0.4, wobble: 0.02, length: 0.11, v: 0.24 },
  peddler: { pitch: 176, throat: 1.08, breath: 0.1, wobble: 0.015, length: 0.065, v: 0.28 },
  nomad: { pitch: 84, throat: 0.84, breath: 0.45, wobble: 0.008, length: 0.1, v: 0.34 },
} satisfies Record<string, VoiceSpec>;
export type VoiceName = keyof typeof VOICES;
export type VoiceCue = `voice-${VoiceName}-${Utterance}`;

function utterance(spec: VoiceSpec, u: Utterance): Tone[] {
  const { pitch, throat, breath, wobble, length, v } = spec;
  const vib = wobble ? { vib: wobble, vibHz: 7 } : {};
  if (u === "ask" || u === "cheer" || u === "sigh") {
    const sigh = u === "sigh";
    const base = utterance(spec, sigh ? "o" : u === "ask" ? "e" : "a");
    const end = sigh ? .68 : u === "ask" ? 1.45 : 1.12;
    const duration = length * (sigh ? 3.2 : 1.8);
    return [
      ...base.map(t => t.wave === "noise" ? { ...t, d: duration } : {
        ...t, f: pitch * (u === "cheer" ? 1.42 : 1), to: pitch * end,
        d: duration, hold: duration * .24, v: t.v * .8,
      }),
      { wave: "noise", f: 1350 * throat, to: 580, at: duration * .34, d: duration,
        v: v * (sigh ? .74 : .22), filter: "band", q: 1.2 },
    ];
  }
  if (u === "hum") {
    // Mouth closed: a warm, low-passed buzz that lifts a little, "hmm?".
    return [
      { wave: "sawtooth", f: pitch, to: pitch * 1.12, at: 0, d: 0.32, v: v * 0.9, a: 0.04, hold: 0.12, filter: "low", cut: 380 * throat, q: 1.2, ...vib },
      { wave: "sine", f: pitch * 2, to: pitch * 2.24, at: 0, d: 0.3, v: v * 0.3, a: 0.05, hold: 0.1 },
    ];
  }
  if (u === "huh") {
    // A short push of breath through an open "uh", falling.
    return [
      { wave: "sawtooth", f: pitch * 1.15, to: pitch * 0.85, at: 0, d: 0.16, v, a: 0.01, filter: "band", cut: 560 * throat, q: 2.5 },
      { wave: "noise", f: 1400 * throat, to: 700, at: 0, d: 0.12, v: v * (0.3 + breath * 0.5), filter: "band", q: 1.4 },
    ];
  }
  const [f1, f2] = FORMANTS[u];
  const tones: Tone[] = [
    { wave: "sawtooth", f: pitch, to: pitch * 0.96, at: 0, d: length, v, a: 0.008, hold: length * 0.35, filter: "band", cut: f1 * throat * 1.1, cutTo: f1 * throat * .91, q: 3, ...vib },
    { wave: "sawtooth", f: pitch, to: pitch * 0.96, at: 0, d: length, v: v * 0.7, a: 0.008, hold: length * 0.35, filter: "band", cut: f2 * throat * .96, cutTo: f2 * throat * 1.08, q: 4, ...vib },
  ];
  if (breath > 0) tones.push({ wave: "noise", f: f2 * throat, at: 0, d: length * 0.8, v: v * breath * 0.6, filter: "band", q: 2 });
  return tones;
}

/** Every voice's syllables, hum and grunt as named effects (`voice-smith-a`, `voice-mystic-hum`…). */
export function voiceSounds(): Record<VoiceCue, Tone[]> {
  const out = {} as Record<VoiceCue, Tone[]>;
  for (const name of Object.keys(VOICES) as VoiceName[]) {
    for (const u of [...SYLLABLES, "hum", "huh", "ask", "sigh", "cheer"] as Utterance[]) out[`voice-${name}-${u}`] = utterance(VOICES[name], u);
  }
  return out;
}

/** A pause between words, in a babble plan. */
export type BabbleStep = Syllable | "pause";

/**
 * The syllables a line of text is babbled as: one per vowel group in each
 * word (so "TIMBER" is i-e), a pause between words, at most `max` syllables
 * so a long line doesn't drone on. Words without vowels get an "u".
 */
export function babblePlan(text: string, max = 14): BabbleStep[] {
  const plan: BabbleStep[] = [];
  let syllables = 0;
  for (const word of text.toLowerCase().split(/[^a-z]+/).filter(Boolean)) {
    if (syllables >= max) break;
    if (plan.length) plan.push("pause");
    const groups = word.match(/[aeiouy]+/g) ?? ["u"];
    for (const g of groups.slice(0, 3)) {
      if (syllables >= max) break;
      const vowel = g[0] === "y" ? "i" : (g[0] as Syllable);
      plan.push(vowel);
      syllables++;
    }
  }
  return plan;
}
