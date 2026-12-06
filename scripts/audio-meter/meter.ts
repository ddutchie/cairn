/**
 * Offline loudness report for the arcade's synthesised audio (`npm run audio:meter`).
 *
 * Renders every effect take and every ambience bed with the same synth the games use, then
 * measures each with ITU-R BS.1770 K-weighted loudness: momentary max (400 ms window) for
 * effects, integrated for looping beds, plus sample peak. Effects are grouped by name prefix,
 * and anything well away from its group's median is flagged, so a mix pass can start from
 * numbers instead of ears.
 *
 *   --json            machine-readable output
 *   --wav <dir>       also write each rendered sound as a WAV, for listening
 *   --filter <text>   only sounds whose name contains <text>
 *   --gain <n>        render gain (default 0.55, as the native hosts render effects)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AMBIENCE_LAYERS, renderAmbienceLoop } from "../../shared/arcade/pixel/ambience";
import { pcmWav, SOUNDS, soundTakes } from "../../shared/arcade/pixel/sound";
import { RATE, renderPcm } from "../../shared/arcade/pixel/synth";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const option = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const renderGain = Number(option("--gain") ?? 0.55);
const filter = option("--filter");
const wavDir = option("--wav");

/** BS.1770 K-weighting (high shelf, then high-pass) designed for any sample rate. */
function kWeight(pcm: Float32Array, rate: number): Float64Array {
  const stage = (b: number[], a: number[], x: ArrayLike<number>) => {
    const y = new Float64Array(x.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const v = b[0] * x[i] + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2;
      x2 = x1; x1 = x[i]; y2 = y1; y1 = v;
      y[i] = v;
    }
    return y;
  };
  {
    // High shelf: +4 dB above ~1.7 kHz.
    const A = Math.pow(10, 3.99984385397 / 40), w = 2 * Math.PI * 1681.9744509555319 / rate;
    const cos = Math.cos(w), alpha = Math.sin(w) / (2 * 0.7071752369554193), s = 2 * Math.sqrt(A) * alpha;
    const a0 = (A + 1) - (A - 1) * cos + s;
    var shelfB = [A * ((A + 1) + (A - 1) * cos + s), -2 * A * ((A - 1) + (A + 1) * cos), A * ((A + 1) + (A - 1) * cos - s)].map((v) => v / a0);
    var shelfA = [1, 2 * ((A - 1) - (A + 1) * cos) / a0, ((A + 1) - (A - 1) * cos - s) / a0];
  }
  {
    // High-pass at ~38 Hz.
    const w = 2 * Math.PI * 38.13547087613982 / rate, cos = Math.cos(w), alpha = Math.sin(w) / (2 * 0.5003270373253953);
    const a0 = 1 + alpha;
    var hpB = [(1 + cos) / 2 / a0, -(1 + cos) / a0, (1 + cos) / 2 / a0];
    var hpA = [1, -2 * cos / a0, (1 - alpha) / a0];
  }
  return stage(hpB, hpA, stage(shelfB, shelfA, pcm));
}

const lufs = (meanSquare: number) => (meanSquare > 0 ? -0.691 + 10 * Math.log10(meanSquare) : -Infinity);

interface Measure {
  name: string;
  kind: "effect" | "bed";
  group: string;
  seconds: number;
  /** dBFS */
  peak: number;
  /** LUFS: momentary max for effects, integrated (gated) for beds. */
  loudness: number;
  takes: number;
  /** Loudest minus quietest take (LU). */
  takeSpread: number;
}

function momentaryMax(pcm: Float32Array, rate: number): number {
  const k = kWeight(pcm, rate);
  const win = Math.round(0.4 * rate), hop = Math.round(0.1 * rate);
  // A short effect is heard in one 400 ms window, the rest of it silence.
  let best = 0;
  for (let start = 0; start === 0 || start + win <= k.length; start += hop) {
    let sum = 0;
    for (let i = start; i < Math.min(k.length, start + win); i++) sum += k[i] * k[i];
    best = Math.max(best, sum / win);
    if (start + win >= k.length) break;
  }
  return lufs(best);
}

function integrated(pcm: Float32Array, rate: number): number {
  const k = kWeight(pcm, rate);
  const win = Math.round(0.4 * rate), hop = Math.round(0.1 * rate);
  const blocks: number[] = [];
  for (let start = 0; start + win <= k.length; start += hop) {
    let sum = 0;
    for (let i = start; i < start + win; i++) sum += k[i] * k[i];
    blocks.push(sum / win);
  }
  const gate = (list: number[], floor: number) => list.filter((b) => lufs(b) > floor);
  const absolute = gate(blocks, -70);
  if (!absolute.length) return -Infinity;
  const relative = lufs(absolute.reduce((a, b) => a + b, 0) / absolute.length) - 10;
  const kept = gate(absolute, relative);
  return lufs(kept.reduce((a, b) => a + b, 0) / Math.max(1, kept.length));
}

const peakDb = (pcm: Float32Array) => {
  let p = 0;
  for (const v of pcm) p = Math.max(p, Math.abs(v));
  return p > 0 ? 20 * Math.log10(p) : -Infinity;
};

const groupOf = (name: string) => {
  const dash = name.indexOf("-");
  return dash > 0 ? name.slice(0, dash) : "misc";
};

const rows: Measure[] = [];
if (wavDir) mkdirSync(wavDir, { recursive: true });

for (const name of Object.keys(SOUNDS).sort()) {
  if (filter && !name.includes(filter)) continue;
  const takes = soundTakes(name);
  if (!takes.length) continue;
  const louds = takes.map((t) => momentaryMax(renderPcm(t, renderGain, RATE), RATE));
  const first = renderPcm(takes[0], renderGain, RATE);
  if (wavDir) writeFileSync(join(wavDir, `${name}.wav`), pcmWav(first));
  rows.push({
    name, kind: "effect", group: groupOf(name), seconds: first.length / RATE, peak: peakDb(first),
    loudness: louds[0], takes: takes.length, takeSpread: Math.max(...louds) - Math.min(...louds),
  });
}
for (const layer of AMBIENCE_LAYERS) {
  if (filter && !layer.includes(filter)) continue;
  const pcm = renderAmbienceLoop(layer);
  if (wavDir) writeFileSync(join(wavDir, `bed-${layer}.wav`), pcmWav(pcm));
  rows.push({
    name: layer, kind: "bed", group: "bed", seconds: pcm.length / RATE, peak: peakDb(pcm),
    loudness: integrated(pcm, RATE), takes: 1, takeSpread: 0,
  });
}

const median = (list: number[]) => {
  const s = list.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : -Infinity;
};
const groupMedian = new Map<string, number>();
for (const g of new Set(rows.map((r) => r.group))) groupMedian.set(g, median(rows.filter((r) => r.group === g).map((r) => r.loudness)));
const effectMedian = median(rows.filter((r) => r.kind === "effect").map((r) => r.loudness));

if (flag("--json")) {
  console.log(JSON.stringify({ renderGain, rate: RATE, effectMedian, rows }, null, 2));
} else {
  const f = (v: number) => (Number.isFinite(v) ? v.toFixed(1).padStart(6) : "  -inf");
  console.log(`Render gain ${renderGain} · ${RATE} Hz · effects median ${effectMedian.toFixed(1)} LUFS (momentary max)\n`);
  console.log("name                          kind     sec    LUFS   peak  vs group  vs all  takes spread");
  for (const r of rows.sort((a, b) => b.loudness - a.loudness)) {
    const vsGroup = r.loudness - (groupMedian.get(r.group) ?? 0), vsAll = r.loudness - effectMedian;
    const mark = r.peak > -1 ? " CLIP?" : r.kind === "effect" && Math.abs(vsAll) > 9 ? (vsAll > 0 ? " LOUD" : " QUIET") : "";
    console.log(`${r.name.padEnd(30)}${r.kind.padEnd(7)}${r.seconds.toFixed(2).padStart(5)} ${f(r.loudness)} ${f(r.peak)}  ${f(vsGroup)}  ${f(vsAll)}  ${String(r.takes).padStart(3)} ${f(r.takeSpread)}${mark}`);
  }
}
