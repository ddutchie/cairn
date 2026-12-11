/** Small PCM helpers for the voice pipeline (mono Float32 samples in [-1, 1]). Pure. */

/** Root-mean-square level of a frame. */
export function rms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}

/** Level in decibels relative to full scale (silence → -100). */
export function dbfs(samples: Float32Array): number {
  const level = rms(samples);
  return level > 0 ? Math.max(-100, 20 * Math.log10(level)) : -100;
}

/**
 * Resample mono audio. Downsampling averages each output sample's source span
 * (a box filter, enough to keep speech intelligible for recognition);
 * upsampling interpolates linearly.
 */
export function resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || input.length === 0) return input.slice();
  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLength);
  if (ratio > 1) {
    for (let i = 0; i < outLength; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(input.length, Math.floor((i + 1) * ratio));
      let sum = 0;
      for (let j = start; j < end; j++) sum += input[j];
      out[i] = end > start ? sum / (end - start) : input[Math.min(start, input.length - 1)];
    }
  } else {
    for (let i = 0; i < outLength; i++) {
      const pos = i * ratio;
      const j = Math.floor(pos);
      const frac = pos - j;
      const a = input[j];
      const b = input[Math.min(j + 1, input.length - 1)];
      out[i] = a + (b - a) * frac;
    }
  }
  return out;
}

/** Join frames into one buffer. */
export function concatFloat32(chunks: readonly Float32Array[]): Float32Array {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) { out.set(c, offset); offset += c.length; }
  return out;
}

/** Trim near-silent samples from both ends (keeps a little padding). */
export function trimSilence(samples: Float32Array, sampleRate: number, thresholdDb = -50, padMs = 80): Float32Array {
  const window = Math.max(1, Math.round(sampleRate * 0.02));
  const loud = (i: number) => dbfs(samples.subarray(i, Math.min(samples.length, i + window))) > thresholdDb;
  let start = 0;
  while (start < samples.length && !loud(start)) start += window;
  let end = samples.length;
  while (end > start && !loud(Math.max(start, end - window))) end -= window;
  const pad = Math.round((sampleRate * padMs) / 1000);
  return samples.slice(Math.max(0, start - pad), Math.min(samples.length, end + pad));
}
