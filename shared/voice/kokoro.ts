/**
 * Kokoro-82M facts shared by the main-process engine and the settings UI.
 *
 * Kokoro (Apache-2.0) is run from the ONNX export on Hugging Face. Each voice
 * is a small float32 file of 510 style vectors, one per possible input length;
 * the engine picks the vector for the phoneme count of each chunk.
 */

export const KOKORO_REPO = "onnx-community/Kokoro-82M-v1.0-ONNX";
export const KOKORO_MODEL_FILE = "onnx/model_quantized.onnx";
export const KOKORO_SAMPLE_RATE = 24_000;
export const KOKORO_STYLE_DIM = 256;
/** Phoneme tokens per call; the model's context is 512 including the two pad tokens. */
export const KOKORO_MAX_PHONEMES = 510;
/** Rough download size shown in settings (quantized model, tokenizer, one voice). */
export const KOKORO_DOWNLOAD_MB = 93;

/** A voice file holds 510 style vectors of 256 float32s: exactly this many bytes. */
export const KOKORO_VOICE_BYTES = KOKORO_MAX_PHONEMES * KOKORO_STYLE_DIM * 4;
/** The quantized model is about 92 MB; anything far smaller is an error page or a cut-off file. */
export const KOKORO_MODEL_MIN_BYTES = 80 * 1024 * 1024;

/** Whether a downloaded Kokoro file has the size it must have. */
export function isKokoroFileSize(file: string, bytes: number): boolean {
  if (file === KOKORO_MODEL_FILE) return bytes >= KOKORO_MODEL_MIN_BYTES;
  return bytes === KOKORO_VOICE_BYTES;
}

export interface KokoroVoice {
  id: string;
  label: string;
  accent: "American" | "British";
}

/** The few voices Cairn offers; the best-rated ones from Kokoro's voice list. */
export const KOKORO_VOICES: readonly KokoroVoice[] = [
  { id: "af_heart", label: "Heart", accent: "American" },
  { id: "af_bella", label: "Bella", accent: "American" },
  { id: "am_michael", label: "Michael", accent: "American" },
  { id: "bf_emma", label: "Emma", accent: "British" },
  { id: "bm_george", label: "George", accent: "British" },
] as const;

export const DEFAULT_KOKORO_VOICE = "af_heart";

export function isKokoroVoice(id: string): boolean {
  return KOKORO_VOICES.some((v) => v.id === id);
}

export function kokoroVoiceFile(id: string): string {
  return `voices/${id}.bin`;
}

/**
 * Start of the style vector for an input of `tokenCount` ids (pad tokens included),
 * as a float offset into the voice file. Matches Kokoro's reference code.
 */
export function styleOffset(tokenCount: number): number {
  const phonemes = Math.min(Math.max(tokenCount - 2, 0), KOKORO_MAX_PHONEMES - 1);
  return phonemes * KOKORO_STYLE_DIM;
}

/** Copy one style vector out of a voice file. */
export function styleVector(voice: Float32Array, tokenCount: number): Float32Array {
  const start = styleOffset(tokenCount);
  if (voice.length < start + KOKORO_STYLE_DIM) {
    throw new Error(`Voice file too short: ${voice.length} floats`);
  }
  return voice.slice(start, start + KOKORO_STYLE_DIM);
}

/**
 * Split a phoneme string into pieces the model can take in one call,
 * preferring sentence punctuation, then commas, then spaces.
 */
export function chunkPhonemes(phonemes: string, max = KOKORO_MAX_PHONEMES): string[] {
  const chunks: string[] = [];
  let rest = phonemes.trim();
  while ([...rest].length > max) {
    const chars = [...rest];
    const window = chars.slice(0, max).join("");
    let cut = -1;
    for (const marks of [/[.!?…]/g, /[,;:—]/g, / /g]) {
      let m: RegExpExecArray | null;
      let last = -1;
      marks.lastIndex = 0;
      while ((m = marks.exec(window))) last = m.index + m[0].length;
      if (last > max / 3) {
        cut = last;
        break;
      }
    }
    if (cut < 0) cut = window.length;
    chunks.push(window.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks.filter(Boolean);
}

/** Clamp the speaking speed to what sounds natural. */
export function clampSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return 1;
  return Math.min(1.5, Math.max(0.7, speed));
}

/**
 * Kokoro's phoneme vocabulary (from the model's own config, Apache-2.0):
 * one id per symbol. Id 0 is the pad token placed at both ends of the input.
 */
// prettier-ignore
export const KOKORO_VOCAB: Readonly<Record<string, number>> = {
  ";": 1, ":": 2, ",": 3, ".": 4, "!": 5, "?": 6, "—": 9, "…": 10, "\"": 11, "(": 12, ")": 13, "“": 14,
  "”": 15, " ": 16, "̃": 17, "ʣ": 18, "ʥ": 19, "ʦ": 20, "ʨ": 21, "ᵝ": 22, "ꭧ": 23, "A": 24, "I": 25, "O": 31,
  "Q": 33, "S": 35, "T": 36, "W": 39, "Y": 41, "ᵊ": 42, "a": 43, "b": 44, "c": 45, "d": 46, "e": 47, "f": 48,
  "h": 50, "i": 51, "j": 52, "k": 53, "l": 54, "m": 55, "n": 56, "o": 57, "p": 58, "q": 59, "r": 60, "s": 61,
  "t": 62, "u": 63, "v": 64, "w": 65, "x": 66, "y": 67, "z": 68, "ɑ": 69, "ɐ": 70, "ɒ": 71, "æ": 72, "β": 75,
  "ɔ": 76, "ɕ": 77, "ç": 78, "ɖ": 80, "ð": 81, "ʤ": 82, "ə": 83, "ɚ": 85, "ɛ": 86, "ɜ": 87, "ɟ": 90, "ɡ": 92,
  "ɥ": 99, "ɨ": 101, "ɪ": 102, "ʝ": 103, "ɯ": 110, "ɰ": 111, "ŋ": 112, "ɳ": 113, "ɲ": 114, "ɴ": 115,
  "ø": 116, "ɸ": 118, "θ": 119, "œ": 120, "ɹ": 123, "ɾ": 125, "ɻ": 126, "ʁ": 128, "ɽ": 129, "ʂ": 130,
  "ʃ": 131, "ʈ": 132, "ʧ": 133, "ʊ": 135, "ʋ": 136, "ʌ": 138, "ɣ": 139, "ɤ": 140, "χ": 142, "ʎ": 143,
  "ʒ": 147, "ʔ": 148, "ˈ": 156, "ˌ": 157, "ː": 158, "ʰ": 162, "ʲ": 164, "↓": 169, "→": 171, "↗": 172,
  "↘": 173, "ᵻ": 177,
};

/** Phonemes to model input ids, with the pad token at both ends. Unknown symbols are dropped. */
export function kokoroTokenIds(phonemes: string): number[] {
  const ids = [0];
  for (const ch of phonemes) {
    const id = KOKORO_VOCAB[ch];
    if (id !== undefined) ids.push(id);
  }
  ids.push(0);
  return ids;
}
