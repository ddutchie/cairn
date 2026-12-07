/**
 * A Little Fire — Nordic / Viking procedural soundtrack & stingers.
 *
 * All tracks share a D-centered modal harmonic home (D Dorian, D Aeolian,
 * A Aeolian, D Phrygian) so crossfades between day, dusk, night, cavern,
 * boss, and Valhalla never clash harmonically.
 *
 * Pure TypeScript, zero DOM. Every track renders to seamless stereo PCM via
 * `pixel/music-synth.ts` and is mastered to its LUFS target so music sits
 * comfortably beneath combat SFX and ambient cues.
 */

import {
  MUSIC_RATE,
  renderMusicPcm,
  type MusicNote,
  type MusicReverbConfig,
  type NordicInstrument,
  type StereoPcm,
} from "../pixel/music-synth";

export type MusicTrackId =
  | "title"
  | "title-valhalla"
  | "day"
  | "village"
  | "day-ruins"
  | "day-winter"
  | "cozy"
  | "dusk"
  | "night-base"
  | "night-combat"
  | "boss"
  | "boss-enraged"
  | "cave"
  | "cave-sanctuary"
  | "crypt"
  | "valhalla";

export const MUSIC_TRACKS: readonly MusicTrackId[] = [
  "title",
  "title-valhalla",
  "day",
  "village",
  "day-ruins",
  "day-winter",
  "cozy",
  "dusk",
  "night-base",
  "night-combat",
  "boss",
  "boss-enraged",
  "cave",
  "cave-sanctuary",
  "crypt",
  "valhalla",
] as const;

export type MusicStingerId =
  | "sting-act"
  | "sting-valhalla"
  | "sting-oath"
  | "sting-relic"
  | "sting-level"
  | "sting-victory"
  | "sting-gameover";

export const MUSIC_STINGERS: readonly MusicStingerId[] = [
  "sting-act",
  "sting-valhalla",
  "sting-oath",
  "sting-relic",
  "sting-level",
  "sting-victory",
  "sting-gameover",
] as const;

export interface MusicTrackMeta {
  id: MusicTrackId;
  title: string;
  subtitle: string;
  mode: string;
  bpm: number;
  bars: number;
  targetLufs: number;
  /** Sync group: layered tracks sharing a sync group stay phase-locked (e.g. night-base + night-combat). */
  syncGroup?: "night" | "boss";
}

export const MUSIC_META: Record<MusicTrackId, MusicTrackMeta> = {
  title: { id: "title", title: "Hearth in the Pines", subtitle: "Title Screen", mode: "D Dorian", bpm: 68, bars: 8, targetLufs: -25 },
  "title-valhalla": { id: "title-valhalla", title: "Embers of Valhalla", subtitle: "Title (Valhalla)", mode: "D Phrygian", bpm: 64, bars: 8, targetLufs: -24 },
  day: { id: "day", title: "Sunlit Clearing", subtitle: "Act I · Bright Day Exploration", mode: "D Major", bpm: 78, bars: 12, targetLufs: -26 },
  village: { id: "village", title: "Hearth & Timber", subtitle: "Act I · Standing Village", mode: "G Major", bpm: 106, bars: 8, targetLufs: -25 },
  "day-ruins": { id: "day-ruins", title: "Ashes of the Village", subtitle: "Act II · Burned Village", mode: "D Aeolian", bpm: 66, bars: 8, targetLufs: -26 },
  "day-winter": { id: "day-winter", title: "The Long Winter", subtitle: "Act IV · Snowfall", mode: "A Aeolian", bpm: 62, bars: 8, targetLufs: -27 },
  cozy: { id: "cozy", title: "By the Hearth", subtitle: "Cozy Mode (Penguin)", mode: "G Major", bpm: 70, bars: 8, targetLufs: -25 },
  dusk: { id: "dusk", title: "Long Shadows", subtitle: "Dusk Warning", mode: "D Aeolian", bpm: 76, bars: 8, targetLufs: -25 },
  "night-base": { id: "night-base", title: "The Dark Woods", subtitle: "Night Base Layer", mode: "D Aeolian", bpm: 92, bars: 8, targetLufs: -26, syncGroup: "night" },
  "night-combat": { id: "night-combat", title: "Shieldwall", subtitle: "Night Danger Layer", mode: "D Aeolian", bpm: 92, bars: 8, targetLufs: -24, syncGroup: "night" },
  boss: { id: "boss", title: "The Cinder Titan", subtitle: "Boss Theme", mode: "D Phrygian", bpm: 104, bars: 8, targetLufs: -23, syncGroup: "boss" },
  "boss-enraged": { id: "boss-enraged", title: "Cinder Fury", subtitle: "Boss Enraged Layer", mode: "D Phrygian", bpm: 104, bars: 8, targetLufs: -23, syncGroup: "boss" },
  cave: { id: "cave", title: "Gloomstone Cavern", subtitle: "Underground Cave", mode: "A Aeolian", bpm: 60, bars: 8, targetLufs: -27 },
  "cave-sanctuary": { id: "cave-sanctuary", title: "Spring Basin", subtitle: "Cave Sanctuary & Cleared Vault", mode: "D Lydian", bpm: 66, bars: 8, targetLufs: -26 },
  crypt: { id: "crypt", title: "The Sunken Crypt", subtitle: "Deep Crypt", mode: "A Phrygian", bpm: 58, bars: 8, targetLufs: -26 },
  valhalla: { id: "valhalla", title: "Ashen Realm", subtitle: "Valhalla Endless", mode: "D Phrygian", bpm: 84, bars: 8, targetLufs: -24 },
};

export interface MusicStingerMeta {
  id: MusicStingerId;
  title: string;
  use: string;
  lengthSec: number;
}

export const STINGER_META: Record<MusicStingerId, MusicStingerMeta> = {
  "sting-act": { id: "sting-act", title: "Act Banner", use: "Act I–IV opening card", lengthSec: 4.5 },
  "sting-valhalla": { id: "sting-valhalla", title: "Valhalla Gate", use: "Entering Valhalla / Cinder Trial won", lengthSec: 5.2 },
  "sting-oath": { id: "sting-oath", title: "Oath Sworn", use: "Swearing a Valhalla oath", lengthSec: 3.4 },
  "sting-relic": { id: "sting-relic", title: "Ancient Relic", use: "Claiming a cavern relic", lengthSec: 3.2 },
  "sting-level": { id: "sting-level", title: "Hero Rises", use: "Level-up / new class skill", lengthSec: 3.0 },
  "sting-victory": { id: "sting-victory", title: "Dawn Over the Pines", use: "Cinder Trial victory", lengthSec: 5.5 },
  "sting-gameover": { id: "sting-gameover", title: "The Fire Goes Out", use: "Game Over elegy", lengthSec: 5.0 },
};

// MIDI helpers (D/G-centered Nordic vocabulary, including bright major F#, C#, G#)
const N = {
  D2: 38, Eb2: 39, E2: 40, F2: 41, Fs2: 42, G2: 43, A2: 45, Bb2: 46, B2: 47, C3: 48, Cs3: 49,
  D3: 50, Eb3: 51, E3: 52, F3: 53, Fs3: 54, G3: 55, Gs3: 56, A3: 57, Bb3: 58, B3: 59, C4: 60, Cs4: 61,
  D4: 62, Eb4: 63, E4: 64, F4: 65, Fs4: 66, G4: 67, Gs4: 68, A4: 69, Bb4: 70, B4: 71, C5: 72, Cs5: 73,
  D5: 74, Eb5: 75, E5: 76, F5: 77, Fs5: 78, G5: 79, Gs5: 80, A5: 81, Bb5: 82, B5: 83, C6: 84, D6: 86,
} as const;

const HALL_WARM: MusicReverbConfig = { decay: 2.2, wet: 0.44, damp: 3200, predelay: 0.02 };
const HALL_VALLEY: MusicReverbConfig = { decay: 2.8, wet: 0.5, damp: 2800, predelay: 0.025 };
const HALL_CAVE: MusicReverbConfig = { decay: 3.6, wet: 0.62, damp: 2100, predelay: 0.035 };
const HALL_COMBAT: MusicReverbConfig = { decay: 1.7, wet: 0.34, damp: 3400, predelay: 0.015 };

/** Helper to place notes on a beat grid (beats are 0-indexed quarters). */
function grid(bpm: number) {
  const beat = 60 / bpm;
  return {
    beat,
    bar: beat * 4,
    at: (b: number) => b * beat,
    dur: (b: number) => b * beat,
  };
}

/** Build the note list + reverb for a given track. */
function buildTrack(id: MusicTrackId): { notes: MusicNote[]; lengthSec: number; reverb: MusicReverbConfig } {
  const meta = MUSIC_META[id];
  const g = grid(meta.bpm);
  const lengthSec = meta.bars * g.bar;
  const notes: MusicNote[] = [];

  const push = (
    inst: NordicInstrument,
    midi: number,
    beatAt: number,
    beatDur: number,
    vel: number,
    extra: Partial<MusicNote> = {},
  ) => {
    notes.push({ inst, midi, at: g.at(beatAt), dur: g.dur(beatDur), vel, ...extra });
  };

  switch (id) {
    case "title": {
      // 8 bars @ 68 BPM, D Dorian: warm campfire kraviklyra + breathing tagelharpa fifths + willow flute.
      const chords: [number, number, number][] = [
        [N.D3, N.A3, N.F4], // Dm
        [N.C3, N.G3, N.E4], // C
        [N.G3, N.D4, N.B4], // G (Dorian bright IV!)
        [N.A2, N.E3, N.C4], // Am
        [N.D3, N.A3, N.F4], // Dm
        [N.F3, N.C4, N.A4], // F
        [N.C3, N.G3, N.E4], // C
        [N.D3, N.A3, N.D4], // D5
      ];
      chords.forEach(([r, f5, top], barIdx) => {
        const b = barIdx * 4;
        // Bowed tagelharpa drone on root + fifth
        push("tagelharpa", r, b, 3.85, 0.42, { pan: -0.25, tone: 0.35 });
        push("tagelharpa", f5, b + 0.1, 3.6, 0.25, { pan: 0.28, tone: 0.3 });
        // Kraviklyra arpeggio pattern
        const arp = [r + 12, f5, top, f5, r + 12, top - 2, f5, r + 12];
        arp.forEach((m, step) => {
          if (step === 6 && barIdx % 2 === 1) return; // breathe
          push("kraviklyra", m, b + step * 0.5, 1.4, step === 0 ? 0.52 : 0.36, {
            pan: -0.35 + (step % 3) * 0.14,
            tone: 0.52,
          });
        });
      });
      // Willow flute theme (bars 2–7)
      const melody: [number, number, number][] = [
        [N.A4, 8, 1.8], [N.G4, 10, 0.9], [N.F4, 11, 1.0],
        [N.E4, 12, 2.5], [N.D4, 14.5, 1.4],
        [N.F4, 16, 1.5], [N.G4, 17.5, 0.5], [N.A4, 18, 1.8],
        [N.C5, 20, 1.5], [N.B4, 21.5, 0.5], [N.A4, 22, 1.8],
        [N.G4, 24, 1.5], [N.E4, 25.5, 1.0], [N.F4, 26.5, 1.3],
        [N.D4, 28, 3.4],
      ];
      for (const [m, b, d] of melody) {
        push("flute", m, b, d, 0.44, { pan: 0.22 });
      }
      // Subtle distant frame drum pulse on bar downbeats (second half)
      for (let barIdx = 4; barIdx < 8; barIdx++) {
        push("drum", N.D2, barIdx * 4, 0.5, 0.34, { drum: "deep", pan: 0 });
        push("drum", N.A2, barIdx * 4 + 2.5, 0.4, 0.2, { drum: "mid", pan: 0.1 });
      }
      return { notes, lengthSec, reverb: HALL_VALLEY };
    }

    case "title-valhalla": {
      // 8 bars @ 64 BPM, D Phrygian: bronze lur + dark choral drone + solemn war drum.
      const roots = [N.D2, N.D2, N.Eb2, N.D2, N.C3 - 12, N.Bb2, N.Eb2, N.D2];
      roots.forEach((r, barIdx) => {
        const b = barIdx * 4;
        push("drone", r + 12, b, 3.9, 0.5, { pan: -0.2, vowel: barIdx >= 4 ? "ah" : "oo" });
        push("drone", r + 19, b, 3.9, 0.34, { pan: 0.22, vowel: "mm" });
        push("drum", N.D2, b, 0.8, 0.55, { drum: "deep" });
        if (barIdx % 2 === 1) push("drum", N.D2, b + 3, 0.5, 0.36, { drum: "deep" });
        push("tagelharpa", r + 12, b, 2.0, 0.38, { pan: -0.35, tone: 0.45 });
        push("tagelharpa", r + 19, b + 2, 1.9, 0.35, { pan: 0.35, tone: 0.48 });
      });
      // Solemn bronze lur calls
      push("lur", N.D3, 2, 3.5, 0.55, { pan: -0.15, tone: 0.5 });
      push("lur", N.A3, 6, 2.2, 0.5, { pan: 0.18, tone: 0.58 });
      push("lur", N.Eb3, 10, 3.0, 0.52, { pan: -0.1, tone: 0.48 });
      push("lur", N.D3, 18, 3.6, 0.58, { pan: 0.1, tone: 0.62 });
      push("lur", N.F3, 22, 2.4, 0.48, { pan: -0.2, tone: 0.55 });
      push("lur", N.D3, 26, 4.5, 0.52, { pan: 0, tone: 0.45 });
      return { notes, lengthSec, reverb: HALL_VALLEY };
    }

    case "day": {
      // 12 bars @ 78 BPM, bright D Major: sunlit Nordic meadow exploration with breathing room for birds.
      const chords: [number, number, number, number][] = [
        [N.D3, N.A3, N.D4, N.Fs4],  // D
        [N.G3, N.D4, N.G4, N.B4],   // G
        [N.A3, N.E4, N.A4, N.Cs5],  // A
        [N.D3, N.A3, N.Fs4, N.A4],  // D
        [N.B2, N.Fs3, N.D4, N.Fs4], // Bm
        [N.G3, N.D4, N.G4, N.B4],   // G
        [N.D3, N.A3, N.D4, N.Fs4],  // D
        [N.A3, N.E4, N.A4, N.Cs5],  // A
        [N.G3, N.D4, N.B4, N.D5],   // G
        [N.D3, N.A3, N.Fs4, N.A4],  // D
        [N.A3, N.E4, N.G4, N.Cs5],  // A7
        [N.D3, N.A3, N.D4, N.Fs4],  // D
      ];
      chords.forEach(([r, n2, n3, n4], barIdx) => {
        const b = barIdx * 4;
        // Leave bar 3 & bar 7 airy so birdsong and river shine through.
        if (barIdx !== 3 && barIdx !== 7) {
          push("kraviklyra", r, b, 2.0, 0.44, { pan: -0.28, tone: 0.62 });
          push("kraviklyra", n2, b + 0.5, 1.6, 0.34, { pan: -0.1, tone: 0.6 });
          push("kraviklyra", n3, b + 1.0, 1.8, 0.4, { pan: 0.08, tone: 0.62 });
          push("kraviklyra", n4, b + 2.0, 2.0, 0.44, { pan: 0.24, tone: 0.65 });
          push("kraviklyra", n3, b + 3.0, 1.5, 0.32, { pan: 0.06, tone: 0.58 });
        } else {
          push("kraviklyra", r, b, 2.5, 0.36, { pan: -0.2, tone: 0.58 });
          push("kraviklyra", n4, b + 1.5, 2.2, 0.34, { pan: 0.2, tone: 0.62 });
        }
        if (barIdx % 2 === 0) {
          push("tagelharpa", r, b, 3.8, 0.22, { pan: -0.35, tone: 0.32 });
        }
      });
      // Joyful sunlit willow flute melody
      const melody: [number, number, number][] = [
        [N.Fs4, 0.5, 1.2], [N.A4, 2.0, 1.6], [N.B4, 4.0, 1.5], [N.D5, 5.5, 2.0],
        [N.Cs5, 8.0, 1.4], [N.A4, 9.5, 1.8], [N.Fs4, 12.0, 2.6],
        [N.D5, 16.5, 1.4], [N.B4, 18.0, 1.6], [N.A4, 20.0, 1.8], [N.G4, 22.0, 1.6],
        [N.Fs4, 24.0, 2.0], [N.E4, 26.0, 1.6], [N.A4, 28.0, 2.6],
        [N.B4, 32.0, 1.4], [N.D5, 33.5, 1.8], [N.Fs5, 36.0, 1.8], [N.E5, 38.0, 1.4],
        [N.D5, 40.0, 1.4], [N.Cs5, 41.5, 1.2], [N.E5, 42.8, 1.0], [N.D5, 44.0, 3.4],
      ];
      for (const [m, b, d] of melody) {
        push("flute", m, b, d, 0.4, { pan: 0.22 });
      }
      // Sunlit golden chime glints
      push("chime", N.A5, 4, 2.0, 0.14, { pan: 0.35 });
      push("chime", N.Fs5, 20, 2.0, 0.14, { pan: -0.3 });
      push("chime", N.D6, 36, 2.2, 0.14, { pan: 0.3 });
      return { notes, lengthSec, reverb: HALL_VALLEY };
    }

    case "village": {
      // 8 bars @ 106 BPM, lively G Major Nordic folk jig for Act I's standing village!
      const chords: [number, number, number, number][] = [
        [N.G3, N.D4, N.G4, N.B4],   // G
        [N.C3, N.G3, N.C4, N.E4],   // C
        [N.D3, N.A3, N.D4, N.Fs4],  // D
        [N.G3, N.D4, N.G4, N.B4],   // G
        [N.E3, N.B3, N.E4, N.G4],   // Em
        [N.C3, N.G3, N.C4, N.E4],   // C
        [N.D3, N.A3, N.D4, N.Fs4],  // D
        [N.G3, N.D4, N.B4, N.D5],   // G
      ];
      chords.forEach(([r, n2, n3, n4], barIdx) => {
        const b = barIdx * 4;
        // Bouncy folk strumming pattern on kraviklyra
        const pat = [r, n3, n4, n2, n3, n4, n2, n3];
        pat.forEach((m, s) => {
          const strong = s === 0 || s === 4;
          push("kraviklyra", m, b + s * 0.5, 1.1, strong ? 0.5 : 0.36, {
            pan: s % 2 === 0 ? -0.28 : 0.24,
            tone: 0.68,
          });
        });
        // Warm cheering fiddle-like tagelharpa fifths
        push("tagelharpa", r, b, 1.8, 0.3, { pan: -0.35, tone: 0.45 });
        push("tagelharpa", n2, b + 2, 1.8, 0.28, { pan: 0.35, tone: 0.48 });
        // Light, playful village hand-drum + rim bounce
        push("drum", N.G2, b, 0.35, 0.48, { drum: "mid", pan: -0.1 });
        push("drum", 0, b + 1.0, 0.08, 0.28, { drum: "rim", pan: 0.25 });
        push("drum", N.G2, b + 1.5, 0.3, 0.36, { drum: "mid", pan: -0.1 });
        push("drum", N.D3, b + 2.0, 0.35, 0.44, { drum: "mid", pan: 0.1 });
        push("drum", 0, b + 3.0, 0.08, 0.32, { drum: "rim", pan: -0.25 });
        push("drum", 0, b + 3.5, 0.1, 0.2, { drum: "shaker", pan: 0.3 });
      });
      // Dancing Nordic willow-flute folk tune
      const jig: [number, number, number][] = [
        [N.B4, 0, 0.9], [N.D5, 1, 0.9], [N.G5, 2, 1.2], [N.Fs5, 3.2, 0.7],
        [N.E5, 4, 1.0], [N.D5, 5, 0.9], [N.C5, 6, 1.5],
        [N.D5, 8, 0.9], [N.Fs5, 9, 0.9], [N.A5, 10, 1.2], [N.Fs5, 11.2, 0.7],
        [N.G5, 12, 2.4], [N.D5, 14.5, 1.2],
        [N.E5, 16, 0.9], [N.G5, 17, 0.9], [N.Fs5, 18, 1.0], [N.E5, 19, 0.9],
        [N.C5, 20, 1.0], [N.E5, 21, 0.9], [N.G5, 22, 1.6],
        [N.Fs5, 24, 0.9], [N.E5, 25, 0.9], [N.D5, 26, 0.9], [N.Fs5, 27, 0.9],
        [N.G5, 28, 3.2],
      ];
      for (const [m, b, d] of jig) {
        push("flute", m, b, d, 0.46, { pan: 0.18 });
      }
      return { notes, lengthSec, reverb: HALL_WARM };
    }

    case "day-ruins": {
      // 8 bars @ 66 BPM, D Aeolian: mournful Act II burned village (bowed tagelharpa + sparse lyre).
      const bass = [N.D3, N.Bb2, N.C3, N.A2, N.D3, N.G2, N.Bb2, N.A2];
      bass.forEach((r, i) => {
        push("tagelharpa", r, i * 4, 3.8, 0.42, { pan: -0.28, tone: 0.38 });
        push("drone", r, i * 4, 3.9, 0.25, { pan: 0.25, vowel: "mm" });
      });
      const lament: [number, number, number][] = [
        [N.A4, 1, 2.5], [N.Bb4, 4, 1.5], [N.A4, 5.5, 2.0], [N.G4, 8, 2.2], [N.F4, 10.5, 1.5],
        [N.E4, 12, 3.2], [N.F4, 17, 2.2], [N.G4, 20, 2.0], [N.F4, 22, 1.8],
        [N.D4, 24, 2.8], [N.E4, 28, 3.2],
      ];
      for (const [m, b, d] of lament) {
        push("tagelharpa", m, b, d, 0.4, { pan: 0.2, tone: 0.45 });
      }
      // Sparse plucked embers
      for (let i = 0; i < 8; i++) {
        push("kraviklyra", bass[i] + 12, i * 4 + 0.5, 2.2, 0.3, { pan: -0.15, tone: 0.38 });
        push("kraviklyra", bass[i] + 19, i * 4 + 2.5, 1.8, 0.24, { pan: 0.18, tone: 0.35 });
      }
      return { notes, lengthSec, reverb: HALL_VALLEY };
    }

    case "day-winter": {
      // 8 bars @ 62 BPM, A Aeolian: crystalline frost chimes + cold airy willow flute + soft drone.
      push("drone", N.A2, 0, 15.8, 0.32, { pan: -0.2, vowel: "oo" });
      push("drone", N.E3, 0, 15.8, 0.22, { pan: 0.25, vowel: "oo" });
      push("drone", N.F2, 16, 7.8, 0.3, { pan: -0.2, vowel: "oo" });
      push("drone", N.G2, 24, 7.8, 0.3, { pan: 0.2, vowel: "oo" });

      const chimes: [number, number][] = [
        [N.E5, 0], [N.A5, 2.5], [N.G5, 5], [N.E5, 7],
        [N.C5, 10], [N.D5, 12.5], [N.E5, 14],
        [N.F5, 16], [N.C5, 19], [N.A5, 21.5],
        [N.G5, 24], [N.D5, 27], [N.B4, 29.5],
      ];
      for (const [m, b] of chimes) {
        push("chime", m, b, 2.6, 0.34, { pan: ((m % 7) - 3) * 0.18 });
      }
      const winterFlute: [number, number, number][] = [
        [N.E5, 4, 2.4], [N.D5, 6.5, 1.5], [N.C5, 8, 3.0],
        [N.A4, 18, 2.5], [N.C5, 20.5, 1.8], [N.B4, 24, 2.5], [N.A4, 27, 3.5],
      ];
      for (const [m, b, d] of winterFlute) {
        push("flute", m, b, d, 0.36, { pan: 0.15 });
      }
      return { notes, lengthSec, reverb: HALL_CAVE };
    }

    case "cozy": {
      // 8 bars @ 70 BPM, bright, smiling G Major fireside tune beside the penguins.
      const prog: [number, number, number, number][] = [
        [N.G3, N.D4, N.G4, N.B4],   // G
        [N.D3, N.A3, N.Fs4, N.A4],  // D
        [N.E3, N.B3, N.E4, N.G4],   // Em
        [N.C3, N.G3, N.C4, N.E4],   // C
        [N.G3, N.D4, N.B4, N.D5],   // G
        [N.C3, N.G3, N.E4, N.G4],   // C
        [N.D3, N.A3, N.Fs4, N.D5],  // D
        [N.G3, N.D4, N.G4, N.B4],   // G
      ];
      prog.forEach(([n1, n2, n3, n4], barIdx) => {
        const b = barIdx * 4;
        // Warm rocking harp arpeggio
        push("kraviklyra", n1, b, 2.2, 0.48, { pan: -0.25, tone: 0.56 });
        push("kraviklyra", n2, b + 0.5, 1.8, 0.36, { pan: -0.1, tone: 0.55 });
        push("kraviklyra", n3, b + 1.0, 2.0, 0.42, { pan: 0.08, tone: 0.58 });
        push("kraviklyra", n4, b + 2.0, 2.2, 0.44, { pan: 0.24, tone: 0.6 });
        push("kraviklyra", n3, b + 3.0, 1.5, 0.34, { pan: 0.05, tone: 0.52 });
        push("chime", n4 + 12, b + 2.0, 2.2, barIdx % 2 === 0 ? 0.2 : 0.13, { pan: barIdx % 2 === 0 ? 0.32 : -0.32 });
      });
      // Cheerful, cozy fireside flute melody
      const cozyTune: [number, number, number][] = [
        [N.B4, 1, 1.4], [N.D5, 2.5, 1.4], [N.A4, 4, 2.2], [N.Fs4, 6.5, 1.2],
        [N.G4, 8, 1.8], [N.B4, 10, 1.6], [N.C5, 12, 2.4], [N.E5, 14.5, 1.2],
        [N.D5, 16, 2.0], [N.B4, 18, 1.6], [N.E5, 20, 1.8], [N.C5, 22, 1.6],
        [N.D5, 24, 1.8], [N.Fs5, 26, 1.6], [N.G5, 28, 3.4],
      ];
      for (const [m, b, d] of cozyTune) {
        push("flute", m, b, d, 0.4, { pan: 0.18, vib: 0.75 });
      }
      return { notes, lengthSec, reverb: HALL_WARM };
    }

    case "dusk": {
      // 8 bars @ 76 BPM, D Aeolian: twilight warning, shadows lengthening.
      for (let i = 0; i < 8; i++) {
        const b = i * 4;
        const root = i === 2 || i === 6 ? N.Bb2 : i === 3 || i === 7 ? N.A2 : N.D2 + 12;
        push("tagelharpa", root, b, 3.8, 0.44, { pan: -0.3, tone: 0.42 });
        push("tagelharpa", root + 7, b + 0.5, 3.2, 0.28, { pan: 0.3, tone: 0.38 });
        // Hesitant descending lyre plucks
        push("kraviklyra", N.A4, b, 1.5, 0.34, { pan: -0.15, tone: 0.44 });
        push("kraviklyra", N.F4, b + 1.5, 1.4, 0.3, { pan: 0.12, tone: 0.42 });
        push("kraviklyra", i % 2 === 0 ? N.E4 : N.D4, b + 3.0, 1.4, 0.28, { pan: 0.2, tone: 0.4 });
      }
      // Two distant bronze lur warning calls across the valley
      push("lur", N.A3, 6, 3.2, 0.44, { pan: -0.35, tone: 0.45 });
      push("lur", N.D3, 22, 3.6, 0.48, { pan: 0.35, tone: 0.48 });
      return { notes, lengthSec, reverb: HALL_VALLEY };
    }

    case "night-base": {
      // 8 bars @ 92 BPM, D Aeolian: brooding night pulse (synced with night-combat).
      for (let i = 0; i < 8; i++) {
        const b = i * 4;
        const root = i === 4 || i === 5 ? N.Bb2 : i === 6 ? N.C3 : i === 7 ? N.A2 : N.D2 + 12;
        push("drone", root, b, 3.9, 0.38, { pan: 0, vowel: "mm" });
        // Rhythmic bowed tagelharpa ostinato (8th-note Nordic chug)
        for (let s = 0; s < 8; s++) {
          const accent = s === 0 || s === 3 || s === 6;
          push("tagelharpa", accent ? root + 12 : root + 7, b + s * 0.5, 0.45, accent ? 0.4 : 0.24, {
            pan: s % 2 === 0 ? -0.25 : 0.25,
            tone: accent ? 0.52 : 0.34,
            vib: 0.3,
          });
        }
        // Subtle heartbeat frame drum
        push("drum", N.D2, b, 0.5, 0.45, { drum: "deep" });
        push("drum", N.D2, b + 2.5, 0.4, 0.3, { drum: "mid", pan: 0.12 });
      }
      return { notes, lengthSec, reverb: HALL_COMBAT };
    }

    case "night-combat": {
      // 8 bars @ 92 BPM, D Aeolian: intense Viking shieldwall drums + lur + high tagelharpa (layered over night-base).
      for (let i = 0; i < 8; i++) {
        const b = i * 4;
        // Driving war drums (taiko + bodhrán + rim + bone shaker)
        push("drum", N.D2, b, 0.6, 0.78, { drum: "deep" });
        push("drum", N.A2, b + 0.5, 0.3, 0.42, { drum: "mid", pan: -0.25 });
        push("drum", N.A2, b + 1.0, 0.3, 0.52, { drum: "mid", pan: 0.22 });
        push("drum", N.D2, b + 1.5, 0.5, 0.68, { drum: "deep" });
        push("drum", 0, b + 2.0, 0.1, 0.44, { drum: "rim", pan: -0.35 });
        push("drum", N.A2, b + 2.5, 0.3, 0.56, { drum: "mid", pan: 0.25 });
        push("drum", N.D2, b + 3.0, 0.5, 0.72, { drum: "deep" });
        push("drum", 0, b + 3.5, 0.1, 0.42, { drum: "rim", pan: 0.35 });
        for (let s = 0; s < 8; s++) {
          push("drum", 0, b + s * 0.5, 0.12, s % 2 === 0 ? 0.26 : 0.16, { drum: "shaker", pan: s % 2 === 0 ? -0.4 : 0.4 });
        }
      }
      // Aggressive Nordic melody on tagelharpa & lur
      const raid: [number, number, number][] = [
        [N.D4, 0, 1.5], [N.F4, 1.5, 1.0], [N.G4, 2.5, 1.5],
        [N.A4, 4, 2.0], [N.G4, 6, 1.0], [N.F4, 7, 1.0],
        [N.E4, 8, 1.5], [N.F4, 9.5, 1.0], [N.D4, 10.5, 1.5],
        [N.A3, 12, 3.0],
        [N.Bb4, 16, 1.5], [N.A4, 17.5, 1.0], [N.G4, 18.5, 1.5],
        [N.F4, 20, 1.5], [N.G4, 21.5, 1.0], [N.A4, 22.5, 1.5],
        [N.C5, 24, 1.5], [N.Bb4, 25.5, 1.0], [N.A4, 26.5, 1.5],
        [N.A4, 28, 3.2],
      ];
      for (const [m, b, d] of raid) {
        push("tagelharpa", m, b, d, 0.52, { pan: 0.15, tone: 0.75 });
      }
      // War horn punctuation
      push("lur", N.D3, 0, 2.5, 0.56, { pan: -0.25, tone: 0.7 });
      push("lur", N.A3, 12, 2.8, 0.58, { pan: 0.25, tone: 0.72 });
      push("lur", N.Bb3, 16, 2.5, 0.56, { pan: -0.2, tone: 0.7 });
      push("lur", N.A3, 28, 3.2, 0.62, { pan: 0.2, tone: 0.78 });
      return { notes, lengthSec, reverb: HALL_COMBAT };
    }

    case "boss": {
      // 8 bars @ 104 BPM, D Phrygian: Cinder Titan / Cavern Guardian.
      const roots = [N.D2, N.D2, N.Eb2, N.D2, N.F2, N.Eb2, N.C3 - 12, N.D2];
      roots.forEach((r, i) => {
        const b = i * 4;
        push("drone", r + 12, b, 3.9, 0.48, { pan: -0.2, vowel: "ah" });
        push("drone", r + 19, b, 3.9, 0.34, { pan: 0.2, vowel: "oo" });
        // Stomping war drums
        push("drum", N.D2, b, 0.6, 0.85, { drum: "deep" });
        push("drum", N.A2, b + 1.0, 0.35, 0.55, { drum: "mid", pan: -0.3 });
        push("drum", N.D2, b + 1.5, 0.5, 0.75, { drum: "deep" });
        push("drum", N.D2, b + 2.0, 0.6, 0.8, { drum: "deep" });
        push("drum", N.A2, b + 3.0, 0.35, 0.6, { drum: "mid", pan: 0.3 });
        push("drum", 0, b + 3.5, 0.1, 0.5, { drum: "rim", pan: -0.2 });
        // Sawing low tagelharpa power fifth
        for (let s = 0; s < 4; s++) {
          push("tagelharpa", r + 12, b + s, 0.9, 0.5, { pan: s % 2 === 0 ? -0.35 : 0.35, tone: 0.72, vib: 0.2 });
        }
      });
      // Menacing Phrygian bronze lur fanfare
      const horn: [number, number, number][] = [
        [N.D3, 0, 2.2], [N.Eb3, 2.5, 1.4], [N.D3, 4, 2.5],
        [N.A3, 8, 2.0], [N.G3, 10, 1.5], [N.F3, 12, 2.8],
        [N.Eb3, 16, 2.0], [N.F3, 18, 1.5], [N.G3, 20, 2.0], [N.Eb3, 22, 1.5],
        [N.D3, 24, 2.5], [N.C3, 26.5, 1.4], [N.D3, 28, 3.6],
      ];
      for (const [m, b, d] of horn) {
        push("lur", m, b, d, 0.64, { pan: 0.1, tone: 0.78 });
      }
      return { notes, lengthSec, reverb: HALL_COMBAT };
    }

    case "boss-enraged": {
      // 8 bars @ 104 BPM, D Phrygian: double-time fury + shrieking tagelharpa tremolo (layered over boss).
      for (let i = 0; i < 8; i++) {
        const b = i * 4;
        for (let s = 0; s < 8; s++) {
          push("drum", s % 2 === 0 ? N.D2 : N.A2, b + s * 0.5, 0.35, s % 4 === 0 ? 0.75 : 0.5, {
            drum: s % 2 === 0 ? "deep" : "mid",
            pan: s % 2 === 0 ? -0.25 : 0.25,
          });
          push("drum", 0, b + s * 0.5 + 0.25, 0.1, 0.32, { drum: "shaker", pan: s % 2 === 0 ? 0.45 : -0.45 });
        }
        // High anxious tagelharpa Phrygian/tritone stabs
        const hi = i % 2 === 0 ? N.Eb5 : N.D5;
        push("tagelharpa", hi, b, 1.8, 0.46, { pan: -0.4, tone: 0.88, vib: 1.8 });
        push("tagelharpa", i % 2 === 0 ? N.A4 : Ab4_FIX, b + 2, 1.8, 0.44, { pan: 0.4, tone: 0.85, vib: 1.8 });
      }
      // Urgent high horn octave
      push("lur", N.D4, 0, 3.0, 0.5, { pan: -0.3, tone: 0.85 });
      push("lur", N.Eb4, 8, 2.8, 0.52, { pan: 0.3, tone: 0.88 });
      push("lur", N.D4, 16, 3.0, 0.52, { pan: -0.3, tone: 0.85 });
      push("lur", N.A3, 24, 3.5, 0.55, { pan: 0.3, tone: 0.9 });
      return { notes, lengthSec, reverb: HALL_COMBAT };
    }

    case "cave": {
      // 8 bars @ 60 BPM, A Aeolian: deep echoing cavern minimalism.
      push("drone", N.A2, 0, 15.8, 0.4, { pan: -0.25, vowel: "oo" });
      push("drone", N.E3, 0, 15.8, 0.24, { pan: 0.25, vowel: "mm" });
      push("drone", N.F2, 16, 7.8, 0.38, { pan: -0.2, vowel: "oo" });
      push("drone", N.E2, 24, 7.8, 0.38, { pan: 0.2, vowel: "mm" });

      // Subterranean water-drop chimes
      const drops: [number, number][] = [
        [N.E5, 1], [N.A5, 4.5], [N.C5, 9], [N.B4, 13],
        [N.F5, 17], [N.E5, 21], [N.C5, 26], [N.A4, 29.5],
      ];
      for (const [m, b] of drops) {
        push("chime", m, b, 2.8, 0.32, { pan: ((m % 5) - 2) * 0.25 });
      }
      // Hollow distant flute sighs
      push("flute", N.A4, 6, 3.2, 0.28, { pan: -0.35 });
      push("flute", N.G4, 9.5, 2.2, 0.24, { pan: -0.25 });
      push("flute", N.E4, 22, 3.8, 0.28, { pan: 0.35 });
      return { notes, lengthSec, reverb: HALL_CAVE };
    }

    case "cave-sanctuary": {
      // 8 bars @ 66 BPM, luminous D Lydian / D Major: oasis of light in Spring Basin, Quiet Grotto, and cleared sanctum.
      const pads: [number, number][] = [
        [N.D3, 0], [N.A3, 0], [N.E3, 8], [N.B3, 8],
        [N.G3, 16], [N.D4, 16], [N.A3, 24], [N.D3, 28],
      ];
      for (const [m, b] of pads) {
        push("drone", m, b, 7.5, 0.24, { pan: m % 2 === 0 ? -0.2 : 0.2, vowel: "oo" });
      }
      // Shimmering Lydian harp arpeggios (D - F# - A - G# - E - B)
      const harp: [number, number][] = [
        [N.D4, 0], [N.A4, 1], [N.Fs4, 2], [N.D5, 3], [N.A4, 4.5], [N.Fs4, 6],
        [N.E4, 8], [N.B4, 9], [N.Gs4, 10], [N.E5, 11], [N.B4, 12.5], [N.A4, 14],
        [N.G4, 16], [N.D5, 17], [N.B4, 18], [N.Fs5, 19.5], [N.D5, 21], [N.B4, 22.5],
        [N.A4, 24], [N.E5, 25], [N.Cs5, 26], [N.D5, 28], [N.A4, 29.5], [N.Fs4, 30.5],
      ];
      for (const [m, b] of harp) {
        push("kraviklyra", m, b, 2.6, 0.42, { pan: ((m % 5) - 2) * 0.16, tone: 0.62 });
      }
      // Sparkling fountain chimes
      const chimes: [number, number][] = [
        [N.Fs5, 2], [N.A5, 5], [N.Gs5, 10.5], [N.E5, 13.5],
        [N.D6, 18.5], [N.B5, 22], [N.A5, 26.5], [N.Fs5, 29.5],
      ];
      for (const [m, b] of chimes) {
        push("chime", m, b, 2.8, 0.28, { pan: ((m % 7) - 3) * 0.15 });
      }
      // Gentle hopeful flute breath
      push("flute", N.A4, 3.5, 2.6, 0.34, { pan: 0.2 });
      push("flute", N.B4, 11.5, 2.4, 0.34, { pan: -0.2 });
      push("flute", N.D5, 20, 2.8, 0.36, { pan: 0.2 });
      push("flute", N.Fs5, 28, 3.4, 0.34, { pan: 0 });
      return { notes, lengthSec, reverb: HALL_CAVE };
    }

    case "crypt": {
      // 8 bars @ 58 BPM, A Phrygian: ancient stone dread, ghostly choir & slow distant thud.
      push("drone", N.A2, 0, 15.8, 0.44, { pan: -0.3, vowel: "oo" });
      push("drone", N.Bb2, 16, 7.8, 0.46, { pan: 0.3, vowel: "ah" });
      push("drone", N.A2, 24, 7.8, 0.44, { pan: 0, vowel: "mm" });

      // Ghostly bowed tagelharpa harmonics
      push("tagelharpa", N.E4, 2, 4.5, 0.32, { pan: 0.35, tone: 0.35, vib: 1.4 });
      push("tagelharpa", N.F4, 10, 4.0, 0.34, { pan: -0.35, tone: 0.4, vib: 1.4 });
      push("tagelharpa", N.Bb4, 17, 4.2, 0.35, { pan: 0.25, tone: 0.38, vib: 1.5 });
      push("tagelharpa", N.A4, 25, 5.0, 0.32, { pan: -0.25, tone: 0.32, vib: 1.3 });

      // Slow distant ritual thud every 2 bars
      for (let i = 0; i < 8; i += 2) {
        push("drum", N.A2 - 12, i * 4, 0.9, 0.48, { drum: "deep" });
      }
      return { notes, lengthSec, reverb: HALL_CAVE };
    }

    case "valhalla": {
      // 8 bars @ 84 BPM, D Phrygian: epic, smouldering Viking afterlife.
      const roots = [N.D2, N.D2, N.Eb2, N.C3 - 12, N.D2, N.F2, N.Eb2, N.A2];
      roots.forEach((r, i) => {
        const b = i * 4;
        push("drone", r + 12, b, 3.9, 0.48, { pan: -0.25, vowel: i >= 4 ? "ah" : "oo" });
        push("drone", r + 19, b, 3.9, 0.34, { pan: 0.25, vowel: "oo" });
        // Solemn marching war drums
        push("drum", N.D2, b, 0.7, 0.68, { drum: "deep" });
        push("drum", N.A2, b + 1.5, 0.4, 0.4, { drum: "mid", pan: -0.2 });
        push("drum", N.D2, b + 2.0, 0.6, 0.58, { drum: "deep" });
        push("drum", N.A2, b + 3.5, 0.35, 0.36, { drum: "mid", pan: 0.25 });
        // Ember-bright lyre fifths
        push("kraviklyra", r + 24, b + 0.5, 2.0, 0.38, { pan: -0.3, tone: 0.65 });
        push("kraviklyra", r + 31, b + 2.5, 2.0, 0.34, { pan: 0.3, tone: 0.65 });
      });
      // Heroic dark bronze lur theme
      push("lur", N.D3, 0, 3.5, 0.58, { pan: -0.15, tone: 0.62 });
      push("lur", N.A3, 4, 3.2, 0.56, { pan: 0.15, tone: 0.68 });
      push("lur", N.G3, 8, 2.5, 0.54, { pan: -0.1, tone: 0.62 });
      push("lur", N.F3, 12, 3.0, 0.52, { pan: 0.1, tone: 0.58 });
      push("lur", N.D3, 16, 3.2, 0.6, { pan: -0.15, tone: 0.66 });
      push("lur", N.F3, 20, 2.5, 0.56, { pan: 0.15, tone: 0.65 });
      push("lur", N.Eb3, 24, 2.8, 0.56, { pan: -0.1, tone: 0.62 });
      push("lur", N.A3, 28, 3.6, 0.6, { pan: 0.1, tone: 0.72 });
      return { notes, lengthSec, reverb: HALL_VALLEY };
    }
  }
}

// MIDI 68 = Ab4 (tritone above D4 for enraged boss)
const Ab4_FIX = 68;

/** Render one seamless stereo looping music track, normalized to its LUFS target.
 *  Pass `softwareReverb = false` on native hosts that apply hardware `AVAudioUnitReverb`. */
export function renderMusicTrack(id: MusicTrackId, rate = MUSIC_RATE, softwareReverb = true): StereoPcm {
  const meta = MUSIC_META[id];
  const { notes, lengthSec, reverb } = buildTrack(id);
  const seed = MUSIC_TRACKS.indexOf(id) * 9973 + 1337;
  return renderMusicPcm(notes, {
    lengthSec,
    rate,
    loop: true,
    reverb: softwareReverb ? reverb : undefined,
    targetLufs: meta.targetLufs,
    seed,
  });
}

/** Render one Nordic musical stinger (non-looping, stereo). */
export function renderMusicStinger(id: MusicStingerId, rate = MUSIC_RATE): StereoPcm {
  const meta = STINGER_META[id];
  const notes: MusicNote[] = [];
  const add = (inst: NordicInstrument, midi: number, at: number, dur: number, vel: number, extra: Partial<MusicNote> = {}) => {
    notes.push({ inst, midi, at, dur, vel, ...extra });
  };

  switch (id) {
    case "sting-act":
      add("drum", N.D2, 0, 0.8, 0.75, { drum: "deep" });
      add("lur", N.D3, 0.08, 2.8, 0.62, { pan: -0.15, tone: 0.58 });
      add("lur", N.A3, 0.45, 2.5, 0.48, { pan: 0.2, tone: 0.55 });
      add("kraviklyra", N.D4, 0.2, 2.4, 0.45, { pan: -0.3 });
      add("kraviklyra", N.A4, 0.55, 2.4, 0.42, { pan: 0.25 });
      add("kraviklyra", N.F4, 0.9, 2.4, 0.38, { pan: 0 });
      break;
    case "sting-valhalla":
      add("drum", N.D2, 0, 0.9, 0.85, { drum: "deep" });
      add("drum", N.D2, 0.45, 0.9, 0.75, { drum: "deep" });
      add("lur", N.D3, 0.1, 3.6, 0.65, { pan: -0.2, tone: 0.72 });
      add("lur", N.A3, 0.5, 3.4, 0.6, { pan: 0.2, tone: 0.75 });
      add("drone", N.D3, 0.2, 3.8, 0.55, { pan: -0.25, vowel: "ah" });
      add("drone", N.A3, 0.3, 3.6, 0.45, { pan: 0.25, vowel: "ah" });
      break;
    case "sting-oath":
      add("drum", N.D2, 0, 0.8, 0.8, { drum: "deep" });
      add("chime", N.D4, 0.05, 2.4, 0.48, { pan: 0 });
      add("lur", N.D3, 0.12, 2.2, 0.55, { pan: -0.15, tone: 0.5 });
      add("tagelharpa", N.Eb3, 0.3, 2.0, 0.42, { pan: 0.25, tone: 0.45 });
      break;
    case "sting-relic":
      add("kraviklyra", N.A4, 0, 2.2, 0.48, { pan: -0.3 });
      add("kraviklyra", N.E5, 0.18, 2.2, 0.46, { pan: 0.1 });
      add("chime", N.A5, 0.32, 2.4, 0.45, { pan: 0.3 });
      add("chime", N.E5, 0.55, 2.2, 0.35, { pan: -0.2 });
      add("drone", N.A3, 0.1, 2.2, 0.3, { pan: 0, vowel: "oo" });
      break;
    case "sting-level":
      add("kraviklyra", N.D4, 0, 1.8, 0.5, { pan: -0.25 });
      add("kraviklyra", N.F4, 0.16, 1.8, 0.48, { pan: -0.05 });
      add("kraviklyra", N.A4, 0.32, 2.0, 0.52, { pan: 0.15 });
      add("kraviklyra", N.D5, 0.48, 2.2, 0.54, { pan: 0.3 });
      add("lur", N.A3, 0.32, 1.8, 0.45, { pan: 0, tone: 0.6 });
      break;
    case "sting-victory":
      add("drum", N.D2, 0, 0.8, 0.78, { drum: "deep" });
      add("drum", N.A2, 0.35, 0.4, 0.55, { drum: "mid" });
      add("drum", N.D2, 0.7, 0.9, 0.85, { drum: "deep" });
      add("lur", N.D3, 0.1, 1.8, 0.56, { pan: -0.2, tone: 0.68 });
      add("lur", N.A3, 0.7, 3.2, 0.62, { pan: 0.2, tone: 0.74 });
      add("kraviklyra", N.D4, 0.7, 2.8, 0.5, { pan: -0.3 });
      add("kraviklyra", N.F4, 0.9, 2.6, 0.46, { pan: -0.1 });
      add("kraviklyra", N.A4, 1.1, 2.8, 0.52, { pan: 0.15 });
      add("kraviklyra", N.D5, 1.3, 3.0, 0.54, { pan: 0.3 });
      add("flute", N.D5, 1.4, 2.6, 0.42, { pan: 0.1 });
      break;
    case "sting-gameover":
      add("tagelharpa", N.A4, 0, 1.6, 0.48, { pan: -0.2, tone: 0.4 });
      add("tagelharpa", N.F4, 1.1, 1.6, 0.44, { pan: 0.15, tone: 0.35 });
      add("tagelharpa", N.D4, 2.2, 2.2, 0.42, { pan: 0, tone: 0.3 });
      add("drone", N.D3, 0.2, 3.8, 0.38, { pan: 0, vowel: "oo" });
      add("flute", N.E4, 1.6, 1.2, 0.3, { pan: 0.25 });
      add("flute", N.D4, 2.6, 1.8, 0.28, { pan: 0.2 });
      break;
  }

  return renderMusicPcm(notes, {
    lengthSec: meta.lengthSec,
    rate,
    loop: false,
    reverb: HALL_VALLEY,
    targetLufs: -21,
    seed: MUSIC_STINGERS.indexOf(id) * 4099 + 77,
  });
}

/** Short solo audition phrase for each Nordic instrument (used in Audio Studio). */
export function renderInstrumentDemo(inst: NordicInstrument, rate = MUSIC_RATE): StereoPcm {
  const notes: MusicNote[] = [];
  const add = (midi: number, at: number, dur: number, vel: number, extra: Partial<MusicNote> = {}) => {
    notes.push({ inst, midi, at, dur, vel, ...extra });
  };
  if (inst === "drum") {
    add(N.D2, 0.0, 0.6, 0.85, { drum: "deep" });
    add(N.A2, 0.5, 0.4, 0.62, { drum: "mid", pan: -0.25 });
    add(N.A2, 0.85, 0.4, 0.68, { drum: "mid", pan: 0.25 });
    add(N.D2, 1.2, 0.6, 0.88, { drum: "deep" });
    add(0, 1.65, 0.12, 0.55, { drum: "rim", pan: -0.3 });
    add(0, 1.95, 0.15, 0.4, { drum: "shaker", pan: 0.3 });
    add(N.D2, 2.3, 0.7, 0.9, { drum: "deep" });
  } else if (inst === "drone") {
    add(N.D3, 0.0, 3.4, 0.6, { pan: -0.2, vowel: "oo" });
    add(N.A3, 0.2, 3.2, 0.45, { pan: 0.2, vowel: "ah" });
  } else if (inst === "lur") {
    add(N.D3, 0.0, 1.4, 0.68, { pan: -0.1, tone: 0.6 });
    add(N.A3, 1.35, 1.9, 0.72, { pan: 0.1, tone: 0.72 });
  } else {
    const seq: [number, number, number][] = [
      [N.D4, 0.0, 0.85], [N.F4, 0.65, 0.75], [N.A4, 1.25, 0.95], [N.G4, 2.0, 0.75], [N.D4, 2.6, 1.2],
    ];
    for (const [m, at, d] of seq) {
      add(m, at, d, 0.62, { pan: 0, tone: 0.58 });
    }
  }
  return renderMusicPcm(notes, {
    lengthSec: 4.2,
    rate,
    loop: false,
    reverb: HALL_WARM,
    targetLufs: -22,
    seed: 919,
  });
}
