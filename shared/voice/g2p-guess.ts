/**
 * Guess how to say a word no dictionary knows, such as most names, instead of
 * spelling it out letter by letter.
 *
 * A TypeScript port of g2p_en's out-of-vocabulary model (Kyubyong Park,
 * Apache-2.0): a small GRU encoder-decoder trained on the CMU dictionary that
 * reads letters and writes ARPAbet phones. Its weights ship as
 * `checkpoint20.npz` in g2p_en's wheel; `readNpz` reads them. The phones are
 * then written in Misaki's symbols, which is what Kokoro reads. Pure.
 */

/** Where the checkpoint is kept, beside the pronunciation dictionaries. */
export const G2P_GUESS_FILE = "g2p_en.npz";

const GRAPHEMES = ["<pad>", "<unk>", "</s>", ..."abcdefghijklmnopqrstuvwxyz"];
// prettier-ignore
const PHONES = ["<pad>", "<unk>", "<s>", "</s>",
  "AA0", "AA1", "AA2", "AE0", "AE1", "AE2", "AH0", "AH1", "AH2", "AO0", "AO1", "AO2", "AW0", "AW1", "AW2",
  "AY0", "AY1", "AY2", "B", "CH", "D", "DH", "EH0", "EH1", "EH2", "ER0", "ER1", "ER2", "EY0", "EY1", "EY2",
  "F", "G", "HH", "IH0", "IH1", "IH2", "IY0", "IY1", "IY2", "JH", "K", "L", "M", "N", "NG", "OW0", "OW1",
  "OW2", "OY0", "OY1", "OY2", "P", "R", "S", "SH", "T", "TH", "UH0", "UH1", "UH2", "UW", "UW0", "UW1", "UW2",
  "V", "W", "Y", "Z", "ZH"];
const START = 2;
const END = 3;
const MAX_PHONES = 20;

export interface Tensor {
  shape: number[];
  data: Float32Array;
}

/** The arrays g2p_en's checkpoint holds, by name. */
const WEIGHTS = [
  "enc_emb", "enc_w_ih", "enc_w_hh", "enc_b_ih", "enc_b_hh",
  "dec_emb", "dec_w_ih", "dec_w_hh", "dec_b_ih", "dec_b_hh",
  "fc_w", "fc_b",
] as const;
export type GuessWeights = Record<(typeof WEIGHTS)[number], Tensor>;

/** Read one little-endian float32 `.npy` array. */
export function readNpy(bytes: Uint8Array): Tensor {
  if (bytes[0] !== 0x93 || String.fromCharCode(...bytes.subarray(1, 6)) !== "NUMPY") throw new Error("Not a .npy file");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const major = bytes[6]!;
  const headerLen = major >= 2 ? view.getUint32(8, true) : view.getUint16(8, true);
  const start = (major >= 2 ? 12 : 10) + headerLen;
  const header = new TextDecoder().decode(bytes.subarray(major >= 2 ? 12 : 10, start));
  if (!/'descr':\s*'<f4'/.test(header)) throw new Error("Only little-endian float32 arrays are supported");
  if (/'fortran_order':\s*True/.test(header)) throw new Error("Fortran-ordered arrays aren't supported");
  const shapeText = /'shape':\s*\(([^)]*)\)/.exec(header)?.[1] ?? "";
  const shape = shapeText.split(",").map((s) => s.trim()).filter(Boolean).map(Number);
  const count = shape.reduce((a, b) => a * b, 1);
  const data = new Float32Array(count);
  for (let i = 0; i < count; i += 1) data[i] = view.getFloat32(start + i * 4, true);
  return { shape, data };
}

/** Pick g2p_en's arrays out of an `.npz`, given a way to read its entries by name. */
export function guessWeightsFrom(readEntry: (name: string) => Uint8Array | null): GuessWeights {
  const out = {} as GuessWeights;
  for (const name of WEIGHTS) {
    const bytes = readEntry(`${name}.npy`);
    if (!bytes) throw new Error(`The pronunciation model is missing ${name}`);
    out[name] = readNpy(bytes);
  }
  return out;
}

/** Lowercase a to z only, accents dropped rather than the letter ("René" is "rene"), as g2p_en does. */
function asciiLetters(word: string): string {
  return word.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z]/g, "");
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** y = W·x + b for W of shape [rows, cols]. */
function affine(w: Tensor, x: Float32Array, b: Tensor, out: Float32Array): void {
  const cols = w.shape[1]!;
  for (let r = 0; r < out.length; r += 1) {
    let sum = b.data[r]!;
    const row = r * cols;
    for (let c = 0; c < cols; c += 1) sum += w.data[row + c]! * x[c]!;
    out[r] = sum;
  }
}

/** One PyTorch-style GRU step (gates in r, z, n order). */
function gruCell(x: Float32Array, h: Float32Array, wih: Tensor, whh: Tensor, bih: Tensor, bhh: Tensor): Float32Array {
  const size = h.length;
  const gi = new Float32Array(3 * size);
  const gh = new Float32Array(3 * size);
  affine(wih, x, bih, gi);
  affine(whh, h, bhh, gh);
  const next = new Float32Array(size);
  for (let i = 0; i < size; i += 1) {
    const r = sigmoid(gi[i]! + gh[i]!);
    const z = sigmoid(gi[size + i]! + gh[size + i]!);
    const n = Math.tanh(gi[2 * size + i]! + r * gh[2 * size + i]!);
    next[i] = (1 - z) * n + z * h[i]!;
  }
  return next;
}

function row(t: Tensor, i: number): Float32Array {
  const cols = t.shape[1]!;
  return t.data.subarray(i * cols, (i + 1) * cols);
}

/** ARPAbet phones for a word, as g2p_en predicts them. */
export function predictPhones(w: GuessWeights, word: string): string[] {
  const letters = [...asciiLetters(word)];
  if (letters.length === 0) return [];
  const ids = [...letters.map((c) => GRAPHEMES.indexOf(c)), GRAPHEMES.indexOf("</s>")];
  let h: Float32Array = new Float32Array(w.enc_w_hh.shape[1]!);
  for (const id of ids) h = gruCell(row(w.enc_emb, id), h, w.enc_w_ih, w.enc_w_hh, w.enc_b_ih, w.enc_b_hh);

  const phones: string[] = [];
  let prev = START;
  const logits = new Float32Array(w.fc_b.shape[0]!);
  for (let step = 0; step < MAX_PHONES; step += 1) {
    h = gruCell(row(w.dec_emb, prev), h, w.dec_w_ih, w.dec_w_hh, w.dec_b_ih, w.dec_b_hh);
    affine(w.fc_w, h, w.fc_b, logits);
    let best = 0;
    for (let i = 1; i < logits.length; i += 1) if (logits[i]! > logits[best]!) best = i;
    if (best === END) break;
    phones.push(PHONES[best] ?? "<unk>");
    prev = best;
  }
  return phones.filter((p) => !p.startsWith("<"));
}

// ARPAbet to Misaki's American symbols, as its own dictionary writes them
// (diphthongs as one capital letter: bite bˈIt, bait bˈAt, boat bˈOt, now nˈW, boy bˈY).
const VOWELS: Record<string, string> = {
  AA: "ɑ", AE: "æ", AO: "ɔ", AW: "W", AY: "I", EH: "ɛ", EY: "A", IH: "ɪ", IY: "i", OW: "O", OY: "Y", UH: "ʊ", UW: "u",
};
const CONSONANTS: Record<string, string> = {
  B: "b", CH: "ʧ", D: "d", DH: "ð", F: "f", G: "ɡ", HH: "h", JH: "ʤ", K: "k", L: "l", M: "m", N: "n", NG: "ŋ",
  P: "p", R: "ɹ", S: "s", SH: "ʃ", T: "t", TH: "θ", V: "v", W: "w", Y: "j", Z: "z", ZH: "ʒ",
};

function vowelPart(phone: string): { base: string; stress: string } | null {
  const m = /^([A-Z]{2})([012])?$/.exec(phone);
  if (!m || !(m[1]! in VOWELS || m[1] === "AH" || m[1] === "ER")) return null;
  return { base: m[1]!, stress: m[2] ?? "0" };
}

/** ARPAbet phones in Misaki's symbols, with stress marks before their vowels and the American flap. */
export function arpabetToMisaki(phones: readonly string[]): string {
  let out = "";
  for (let i = 0; i < phones.length; i += 1) {
    const p = phones[i]!;
    const v = vowelPart(p);
    if (v) {
      const mark = v.stress === "1" ? "ˈ" : v.stress === "2" ? "ˌ" : "";
      const sound =
        v.base === "AH" ? (v.stress === "0" ? "ə" : "ʌ") :
        v.base === "ER" ? (v.stress === "0" ? "əɹ" : "ɜɹ") :
        VOWELS[v.base]!;
      out += mark + sound;
      continue;
    }
    // t between a vowel (or r) and an unstressed vowel is a flap, as in "water" wˈɔɾəɹ.
    if (p === "T" && i > 0 && i + 1 < phones.length) {
      const before = vowelPart(phones[i - 1]!) !== null || phones[i - 1] === "R";
      const after = vowelPart(phones[i + 1]!);
      if (before && after && after.stress === "0") {
        out += "ɾ";
        continue;
      }
    }
    out += CONSONANTS[p] ?? "";
  }
  return out;
}

/** A guesser for EnglishG2P: Misaki phonemes for any word of two or more letters. */
export function makeGuesser(weights: GuessWeights): (word: string) => string | null {
  const cache = new Map<string, string | null>();
  return (word) => {
    const key = word.toLowerCase();
    if (cache.has(key)) return cache.get(key)!;
    const letters = asciiLetters(key);
    const guess = letters.length >= 2 ? arpabetToMisaki(predictPhones(weights, letters)) || null : null;
    if (cache.size > 2000) cache.clear();
    cache.set(key, guess);
    return guess;
  };
}
