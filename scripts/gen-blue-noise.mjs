#!/usr/bin/env node
/**
 * Writes shared/arcade/gpu/shaders/blue-noise.ts: a 64×64 tileable blue-noise
 * texture with two independent channels (R, G), for the GPU marches' per-pixel
 * offsets. Each channel is a void-and-cluster rank map (Ulichney 1993): pixels
 * are placed one at a time in the largest remaining void of a toroidal
 * Gaussian energy field, and a pixel's value is the order it was placed in.
 * Deterministic: the same seeds always give the same bytes.
 *
 *   node scripts/gen-blue-noise.mjs
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const N = 64;
const SIGMA = 1.9;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Toroidal Gaussian, indexed by wrapped offset. */
const kernel = new Float64Array(N * N);
for (let y = 0; y < N; y++) {
  for (let x = 0; x < N; x++) {
    const dx = Math.min(x, N - x), dy = Math.min(y, N - y);
    kernel[y * N + x] = Math.exp(-(dx * dx + dy * dy) / (2 * SIGMA * SIGMA));
  }
}

/** Rank map 0..N*N-1 built by void filling, with the tightest cluster swapped out of the seed pattern first. */
function rankMap(seed) {
  const rnd = mulberry32(seed);
  const total = N * N;
  const energy = new Float64Array(total);
  const on = new Uint8Array(total);
  // Tiny per-pixel bias breaks ties deterministically.
  const bias = Float64Array.from({ length: total }, () => rnd() * 1e-9);
  const splat = (p, sign) => {
    const px = p % N, py = (p / N) | 0;
    for (let y = 0; y < N; y++) {
      const ky = ((y - py + N) % N) * N;
      const row = y * N;
      for (let x = 0; x < N; x++) energy[row + x] += sign * kernel[ky + ((x - px + N) % N)];
    }
  };
  const extreme = (want, max) => {
    let best = -1, bestE = max ? -Infinity : Infinity;
    for (let i = 0; i < total; i++) {
      if (on[i] !== want) continue;
      const e = energy[i] + bias[i];
      if (max ? e > bestE : e < bestE) { bestE = e; best = i; }
    }
    return best;
  };

  // Seed: 10% random points, relaxed by moving the tightest cluster into the largest void.
  const seedCount = Math.round(total * 0.1);
  for (let placed = 0; placed < seedCount; ) {
    const p = Math.floor(rnd() * total);
    if (!on[p]) { on[p] = 1; splat(p, 1); placed++; }
  }
  for (let guard = 0; guard < total; guard++) {
    const cluster = extreme(1, true);
    on[cluster] = 0; splat(cluster, -1);
    const hole = extreme(0, false);
    on[hole] = 1; splat(hole, 1);
    if (hole === cluster) break;
  }

  const rank = new Int32Array(total).fill(-1);
  // Phase 1: rank the seed points by removing the tightest cluster.
  const seedOn = on.slice(), seedEnergy = energy.slice();
  for (let r = seedCount - 1; r >= 0; r--) {
    const c = extreme(1, true);
    on[c] = 0; splat(c, -1);
    rank[c] = r;
  }
  on.set(seedOn); energy.set(seedEnergy);
  // Phase 2: fill the largest void until every pixel has a rank.
  for (let r = seedCount; r < total; r++) {
    const v = extreme(0, false);
    on[v] = 1; splat(v, 1);
    rank[v] = r;
  }
  return rank;
}

const r = rankMap(0x5eed01);
const g = rankMap(0x5eed02);
const bytes = new Uint8Array(N * N * 2);
for (let i = 0; i < N * N; i++) {
  // Rank to 0..255 with the 4096 ranks spread evenly (16 per level).
  bytes[i * 2] = (r[i] * 256 / (N * N)) | 0;
  bytes[i * 2 + 1] = (g[i] * 256 / (N * N)) | 0;
}
const out = join(dirname(fileURLToPath(import.meta.url)), "../shared/arcade/gpu/shaders/blue-noise.ts");
writeFileSync(out, `/**
 * 64×64 tileable blue noise, two independent channels (RG8, row-major), from
 * scripts/gen-blue-noise.mjs (void-and-cluster). Generated: do not edit.
 */
export const BLUE_NOISE_SIZE = ${N};
export const BLUE_NOISE_RG_B64 =
  "${Buffer.from(bytes).toString("base64")}";
`);
console.log(`[gen-blue-noise] wrote ${out}`);
