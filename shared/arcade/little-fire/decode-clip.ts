import type { Sample } from "../pixel/synth";

// G.711 μ-law packed as hex also works in JavaScriptCore without browser codecs or atob.
export function decodeClip(hex: string): Sample {
  if (hex.length % 2 !== 0) throw new Error(`decodeClip: odd hex length ${hex.length}`);
  if (!/^(?:[0-9a-fA-F]{2})*$/.test(hex)) throw new Error("decodeClip: not hex");
  const pcm = new Float32Array(hex.length / 2);
  for (let i = 0; i < pcm.length; i++) {
    const code = 255 ^ parseInt(hex.slice(2 * i, 2 * i + 2), 16);
    const magnitude = (((code & 15) * 8 + 132) << ((code >> 4) & 7)) - 132;
    pcm[i] = (code & 128 ? -magnitude : magnitude) / 32768;
  }
  return { rate: 24000, pcm };
}
