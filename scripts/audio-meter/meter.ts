/**
 * Offline loudness report for the arcade's synthesised audio (`npm run audio:meter`).
 *
 * Renders every effect take (mastered, as `soundTakes` serves them) and every ambience bed with
 * the same synth the games use, and measures each with ITU-R BS.1770 loudness (`pixel/loudness.ts`):
 * momentary max for effects, against their category target (`pixel/mastering.ts`); integrated for
 * beds, before and after their layer gain. See docs/audio-mastering.md.
 *
 *   --json            machine-readable output
 *   --wav <dir>       also write each rendered sound (as mixed) as a WAV, for listening
 *   --filter <text>   only sounds whose name contains <text>
 *   --raw             measure effects without their mastering trim (what the sound design gives)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AMBIENCE_LAYERS, LAYER_GAIN, renderAmbienceLoop } from "../../shared/arcade/pixel/ambience";
import { gainToDb, integratedLoudness, momentaryMax, peakLinear } from "../../shared/arcade/pixel/loudness";
import { CATEGORY_TARGET, masterTrim, MASTER_RENDER_GAIN, mixCategory, scaleTones } from "../../shared/arcade/pixel/mastering";
import { pcmWav, SOUNDS, soundTakes } from "../../shared/arcade/pixel/sound";
import { RATE, renderPcm } from "../../shared/arcade/pixel/synth";

const args = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const filter = option("--filter");
const wavDir = option("--wav");
const raw = args.includes("--raw");

interface Row {
  name: string;
  kind: "effect" | "bed";
  category: string;
  seconds: number;
  /** Sample peak, dBFS. */
  peak: number;
  /** LUFS: momentary max for effects, integrated for beds (after layer gain). */
  loudness: number;
  target: number;
  /** Mastering trim applied (dB). */
  trim: number;
  takes: number;
  /** Loudest minus quietest take (LU). */
  takeSpread: number;
}

const rows: Row[] = [];
if (wavDir) mkdirSync(wavDir, { recursive: true });

for (const name of Object.keys(SOUNDS).sort()) {
  if (filter && !name.includes(filter)) continue;
  const mastered = soundTakes(name);
  if (!mastered.length) continue;
  const trim = masterTrim(name, []); // cached by soundTakes above
  const takes = raw ? mastered.map((t) => scaleTones(t, 1 / trim)) : mastered;
  const pcms = takes.map((t) => renderPcm(t, MASTER_RENDER_GAIN, RATE));
  const louds = pcms.map((p) => momentaryMax(p, RATE));
  if (wavDir) writeFileSync(join(wavDir, `${name}.wav`), pcmWav(pcms[0]));
  const category = mixCategory(name);
  rows.push({
    name, kind: "effect", category, seconds: pcms[0].length / RATE, peak: gainToDb(peakLinear(pcms[0])),
    loudness: louds[0], target: CATEGORY_TARGET[category], trim: raw ? 0 : gainToDb(trim),
    takes: takes.length, takeSpread: Math.max(...louds) - Math.min(...louds),
  });
}
for (const layer of AMBIENCE_LAYERS) {
  if (filter && !layer.includes(filter)) continue;
  const pcm = renderAmbienceLoop(layer);
  const gain = LAYER_GAIN[layer];
  for (let i = 0; i < pcm.length; i++) pcm[i] *= gain;
  if (wavDir) writeFileSync(join(wavDir, `bed-${layer}.wav`), pcmWav(pcm));
  const loudness = integratedLoudness(pcm, RATE);
  rows.push({
    name: layer, kind: "bed", category: "bed", seconds: pcm.length / RATE, peak: gainToDb(peakLinear(pcm)),
    loudness, target: loudness, trim: gainToDb(gain), takes: 1, takeSpread: 0,
  });
}

if (args.includes("--json")) {
  console.log(JSON.stringify({ renderGain: MASTER_RENDER_GAIN, rate: RATE, raw, rows }, null, 2));
} else {
  const f = (v: number) => (Number.isFinite(v) ? v.toFixed(1).padStart(6) : "  -inf");
  const effects = rows.filter((r) => r.kind === "effect");
  const misses = effects.filter((r) => Math.abs(r.loudness - r.target) > 3);
  console.log(`Render gain ${MASTER_RENDER_GAIN} · ${RATE} Hz · ${raw ? "raw (no mastering trim)" : "mastered"} · ${effects.length} effects, ${misses.length} more than 3 LU off target\n`);
  console.log("name                          category    sec    LUFS  target   miss   trim   peak  takes spread");
  for (const r of rows.sort((a, b) => b.loudness - a.loudness)) {
    const miss = r.loudness - r.target;
    const mark = r.peak > -1 ? " CLIP?" : r.kind === "effect" && Math.abs(miss) > 3 ? (miss > 0 ? " LOUD" : " QUIET") : "";
    console.log(`${r.name.padEnd(30)}${r.category.padEnd(9)}${r.seconds.toFixed(2).padStart(6)} ${f(r.loudness)} ${f(r.target)} ${f(miss)} ${f(r.trim)} ${f(r.peak)}  ${String(r.takes).padStart(3)} ${f(r.takeSpread)}${mark}`);
  }
}
