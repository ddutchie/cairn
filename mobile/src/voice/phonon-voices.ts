/**
 * The natural voices on iPhone: the English voices that come with Phonon's model.
 * The id is the voice's file name in the model folder. Pure.
 */
export interface NaturalVoice {
  id: string;
  gender: "female" | "male";
  accent: "American" | "British";
}

const group = (names: string, gender: NaturalVoice["gender"], accent: NaturalVoice["accent"]): NaturalVoice[] =>
  names.split(" ").map((id) => ({ id, gender, accent }));

export const NATURAL_VOICES: readonly NaturalVoice[] = [
  ...group("Zoey Juniper Everly Harper Hadley Delia", "female", "American"),
  ...group("Easton Micah Trevor Russell Preston Miles", "male", "American"),
  ...group("Maeve Freya Pippa Elodie-Rose Imogen Lottie Bryony", "female", "British"),
  ...group("Alfie Hugh Edwin Spencer Toby Teddy", "male", "British"),
];

export const DEFAULT_NATURAL_VOICE = "Zoey";

export const isNaturalVoiceId = (id: string): boolean => NATURAL_VOICES.some((v) => v.id === id);

/** "Zoey, female, American", for screen readers. */
export const naturalVoiceName = (v: NaturalVoice): string => `${v.id}, ${v.gender}, ${v.accent}`;

export const NATURAL_SAMPLE_RATE = 24_000;

/** What "Play a sample" says. */
export const NATURAL_SAMPLE_TEXT = "Hi, I'm Cairn. Ask me anything about your notes and tasks.";
