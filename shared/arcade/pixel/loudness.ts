/**
 * ITU-R BS.1770 loudness for the arcade's synthesised audio: K-weighting designed for any
 * sample rate, momentary max (loudest 400 ms window) for one-shot effects, and gated integrated
 * loudness for looping beds. Used by the mastering trims (`mastering.ts`) and `npm run audio:meter`.
 */

type Coeffs = { b: [number, number, number]; a: [number, number, number] };

const kCache = new Map<number, [Coeffs, Coeffs]>();

function kCoeffs(rate: number): [Coeffs, Coeffs] {
  const hit = kCache.get(rate);
  if (hit) return hit;
  // High shelf: about +4 dB above 1.7 kHz.
  const A = Math.pow(10, 3.99984385397 / 40), w1 = 2 * Math.PI * 1681.9744509555319 / rate;
  const c1 = Math.cos(w1), s = 2 * Math.sqrt(A) * (Math.sin(w1) / (2 * 0.7071752369554193));
  const n1 = (A + 1) - (A - 1) * c1 + s;
  const shelf: Coeffs = {
    b: [A * ((A + 1) + (A - 1) * c1 + s) / n1, -2 * A * ((A - 1) + (A + 1) * c1) / n1, A * ((A + 1) + (A - 1) * c1 - s) / n1],
    a: [1, 2 * ((A - 1) - (A + 1) * c1) / n1, ((A + 1) - (A - 1) * c1 - s) / n1],
  };
  // High-pass at about 38 Hz.
  const w2 = 2 * Math.PI * 38.13547087613982 / rate, c2 = Math.cos(w2), alpha = Math.sin(w2) / (2 * 0.5003270373253953);
  const n2 = 1 + alpha;
  const highpass: Coeffs = { b: [(1 + c2) / 2 / n2, -(1 + c2) / n2, (1 + c2) / 2 / n2], a: [1, -2 * c2 / n2, (1 - alpha) / n2] };
  const pair: [Coeffs, Coeffs] = [shelf, highpass];
  kCache.set(rate, pair);
  return pair;
}

function biquadRun({ b, a }: Coeffs, x: ArrayLike<number>): Float64Array {
  const y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b[0] * x[i] + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v;
    y[i] = v;
  }
  return y;
}

/** The K-weighted signal (BS.1770's pre-filter). */
export function kWeight(pcm: ArrayLike<number>, rate: number): Float64Array {
  const [shelf, highpass] = kCoeffs(rate);
  return biquadRun(highpass, biquadRun(shelf, pcm));
}

/** Mean square to LUFS. */
export const lufsOf = (meanSquare: number): number => (meanSquare > 0 ? -0.691 + 10 * Math.log10(meanSquare) : -Infinity);

/** Mean squares of 400 ms blocks every 100 ms. A sound shorter than one block is one block padded with silence. */
function blocks(pcm: ArrayLike<number>, rate: number): number[] {
  const k = kWeight(pcm, rate);
  const win = Math.round(0.4 * rate), hop = Math.round(0.1 * rate);
  const out: number[] = [];
  for (let start = 0; ; start += hop) {
    let sum = 0;
    const end = Math.min(k.length, start + win);
    for (let i = start; i < end; i++) sum += k[i] * k[i];
    out.push(sum / win);
    if (start + win >= k.length) break;
  }
  return out;
}

/** Loudest 400 ms window (LUFS): how loud a one-shot effect sounds. */
export function momentaryMax(pcm: ArrayLike<number>, rate: number): number {
  return lufsOf(Math.max(...blocks(pcm, rate)));
}

/** Gated integrated loudness (LUFS) of a loop or a long recording. */
export function integratedLoudness(pcm: ArrayLike<number>, rate: number): number {
  const absolute = blocks(pcm, rate).filter((b) => lufsOf(b) > -70);
  if (!absolute.length) return -Infinity;
  const mean = (list: number[]) => list.reduce((s, b) => s + b, 0) / list.length;
  const relative = lufsOf(mean(absolute)) - 10;
  const kept = absolute.filter((b) => lufsOf(b) > relative);
  return lufsOf(mean(kept.length ? kept : absolute));
}

/** Sample peak (linear). */
export function peakLinear(pcm: ArrayLike<number>): number {
  let p = 0;
  for (let i = 0; i < pcm.length; i++) p = Math.max(p, Math.abs(pcm[i]));
  return p;
}

export const dbToGain = (db: number): number => Math.pow(10, db / 20);
export const gainToDb = (gain: number): number => (gain > 0 ? 20 * Math.log10(gain) : -Infinity);
