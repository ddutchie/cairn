/**
 * Phonon, the natural voice on Apple devices: the iPhone app and Macs with
 * Apple silicon. It runs on Core ML (the Neural Engine where there is one).
 *
 * The model is one archive from Phonon's own release, pinned and checked
 * against its SHA-256. The voices are the English ones that come with it; a
 * voice's id is its file name in the model folder. Pure.
 */

/** The Phonon release the app builds against and downloads its model from. */
export const PHONON_TAG = "v0.8.4";
const RELEASE = `https://github.com/gradium-ai/xn-ptts/releases/download/${PHONON_TAG}`;

export const PHONON_MODEL_URL = `${RELEASE}/phonon-31m-en-coreml.zip`;
export const PHONON_MODEL_SHA256 = "843f9b39bed2068861777b121f12b9a233c2595d0175317ed2f12c55ea78217f";
/** Rough size shown before downloading. */
export const PHONON_MODEL_MB = 94;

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
