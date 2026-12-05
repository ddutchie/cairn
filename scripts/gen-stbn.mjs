#!/usr/bin/env node
/**
 * Writes shared/arcade/gpu/shaders/stbn.ts: spatiotemporal blue noise (Wolfe et al. 2022), a stack of
 * 16 tileable 64×64 slices with two independent channels (R, G). Each pixel's values are blue across
 * the screen in every slice and also across slices, so a renderer that steps one slice per frame and
 * accumulates over time converges faster than with one blue-noise tile shifted each frame.
 *
 * Each channel is a void-and-cluster rank map (Ulichney 1993, as scripts/gen-blue-noise.mjs) over the
 * 64×64×16 torus, with an energy kernel that is a spatial Gaussian times a temporal Gaussian. The
 * kernel is cut at 3σ in space, which keeps a run to a minute or two. Deterministic.
 *
 * The output is a tall RG8 image, 64 wide and 64×16 high: slice s is rows 64s…64s+63.
 *
 *   node scripts/gen-stbn.mjs
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const N = 64;
const T = 16;
const SIGMA = 1.9;
const SIGMA_T = 1.0;
const R = Math.ceil(SIGMA * 3);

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

const SIDE = 2 * R + 1;
const kernel = new Float64Array(T * SIDE * SIDE);
for (let t = 0; t < T; t++) {
  const dt = Math.min(t, T - t);
  const kt = Math.exp(-(dt * dt) / (2 * SIGMA_T * SIGMA_T));
  for (let y = -R; y <= R; y++) {
    for (let x = -R; x <= R; x++) {
      kernel[(t * SIDE + y + R) * SIDE + x + R] = kt * Math.exp(-(x * x + y * y) / (2 * SIGMA * SIGMA));
    }
  }
}

function rankMap(seed) {
  const rnd = mulberry32(seed);
  const plane = N * N;
  const total = plane * T;
  const energy = new Float64Array(total);
  const on = new Uint8Array(total);
  const bias = Float64Array.from({ length: total }, () => rnd() * 1e-9);
  const splat = (p, sign) => {
    const pt = (p / plane) | 0, rem = p - pt * plane, py = (rem / N) | 0, px = rem - py * N;
    for (let t = 0; t < T; t++) {
      const zt = ((pt + t) % T) * plane;
      for (let y = -R; y <= R; y++) {
        const row = zt + ((py + y + N) % N) * N;
        const krow = (t * SIDE + y + R) * SIDE + R;
        for (let x = -R; x <= R; x++) energy[row + ((px + x + N) % N)] += sign * kernel[krow + x];
      }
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

  const seedCount = Math.round(total * 0.1);
  for (let placed = 0; placed < seedCount; ) {
    const p = Math.floor(rnd() * total);
    if (!on[p]) { on[p] = 1; splat(p, 1); placed++; }
  }
  for (let guard = 0; guard < 4000; guard++) {
    const cluster = extreme(1, true);
    on[cluster] = 0; splat(cluster, -1);
    const hole = extreme(0, false);
    on[hole] = 1; splat(hole, 1);
    if (hole === cluster) break;
  }

  const rank = new Int32Array(total).fill(-1);
  const seedOn = on.slice(), seedEnergy = energy.slice();
  for (let r = seedCount - 1; r >= 0; r--) {
    const c = extreme(1, true);
    on[c] = 0; splat(c, -1);
    rank[c] = r;
  }
  on.set(seedOn); energy.set(seedEnergy);
  for (let r = seedCount; r < total; r++) {
    const v = extreme(0, false);
    on[v] = 1; splat(v, 1);
    rank[v] = r;
  }
  return rank;
}

const total = N * N * T;
const r = rankMap(0x57b001);
const g = rankMap(0x57b002);
const bytes = new Uint8Array(total * 2);
for (let i = 0; i < total; i++) {
  bytes[i * 2] = (r[i] * 256 / total) | 0;
  bytes[i * 2 + 1] = (g[i] * 256 / total) | 0;
}
const out = join(dirname(fileURLToPath(import.meta.url)), "../shared/arcade/gpu/shaders/stbn.ts");
writeFileSync(out, `/**
 * Spatiotemporal blue noise: ${T} tileable ${N}×${N} slices, two channels (RG8), stacked as a ${N}-wide,
 * ${N * T}-high image (slice s is rows ${N}s…${N}s+${N - 1}). From scripts/gen-stbn.mjs. Generated: do not edit.
 */
export const STBN_SIZE = ${N};
export const STBN_SLICES = ${T};
export const STBN_RG_B64 =
  "${Buffer.from(bytes).toString("base64")}";
`);
console.log(`[gen-stbn] wrote ${out}`);
