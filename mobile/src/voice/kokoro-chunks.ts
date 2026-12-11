/**
 * The text side of the natural voice on iPhone: the same shared steps the
 * desktop runs before Kokoro (English phonemes, Kokoro's token ids, the voice's
 * style vector for that length), shaped for the Core ML module.
 */
import { chunkPhonemes, kokoroTokenIds, styleVector } from "@cairn/shared/voice/kokoro";

export interface KokoroChunk {
  ids: Int32Array;
  style: Float32Array;
}

export interface Phonemizer {
  phonemize(text: string): string;
}

/** One model call per chunk; chunks with no sounds (only pad tokens) are skipped. */
export function kokoroChunks(text: string, g2p: Phonemizer, voice: Float32Array): KokoroChunk[] {
  const chunks: KokoroChunk[] = [];
  for (const phonemes of chunkPhonemes(g2p.phonemize(text))) {
    const ids = kokoroTokenIds(phonemes);
    if (ids.length <= 2) continue;
    chunks.push({ ids: Int32Array.from(ids), style: styleVector(voice, ids.length) });
  }
  return chunks;
}

/** Bytes from the native module back to float32 samples (copying when unaligned). */
export function pcmFromBytes(bytes: Uint8Array): Float32Array {
  const usable = bytes.byteLength - (bytes.byteLength % 4);
  if (bytes.byteOffset % 4 === 0) return new Float32Array(bytes.buffer, bytes.byteOffset, usable / 4);
  return new Float32Array(bytes.slice(0, usable).buffer);
}
