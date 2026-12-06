/**
 * Renders all A Little Fire stereo 44.1 kHz music tracks, stingers, and ambience
 * beds to temporary WAV files for `scripts/bake-little-fire-audio.mjs` to encode
 * into `.m4a` via `afconvert`.
 */
import fs from "node:fs";
import path from "node:path";
import { AMBIENCE_LAYERS, LAYER_GAIN, renderAmbienceStereo } from "../../shared/arcade/pixel/ambience";
import { MUSIC_RATE } from "../../shared/arcade/pixel/music-synth";
import { MUSIC_STINGERS, MUSIC_TRACKS, renderMusicStinger, renderMusicTrack } from "../../shared/arcade/little-fire/music";

const outDir = process.argv[2];
if (!outDir) {
  console.error("Usage: render-all.mjs <tmp-wav-dir>");
  process.exit(1);
}

fs.mkdirSync(path.join(outDir, "music"), { recursive: true });
fs.mkdirSync(path.join(outDir, "stingers"), { recursive: true });
fs.mkdirSync(path.join(outDir, "ambience"), { recursive: true });

function writeStereoWav(filePath: string, left: Float32Array, right: Float32Array, rate: number): void {
  const n = left.length;
  const stride = 4; // 2 channels * 16-bit PCM
  const buf = Buffer.allocUnsafe(44 + n * stride);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * stride, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(2, 22); // stereo
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * stride, 28);
  buf.writeUInt16LE(stride, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * stride, 40);
  for (let i = 0; i < n; i++) {
    const l = Math.round(Math.max(-1, Math.min(1, left[i])) * 32767);
    const r = Math.round(Math.max(-1, Math.min(1, right[i])) * 32767);
    buf.writeInt16LE(l, 44 + i * 4);
    buf.writeInt16LE(r, 46 + i * 4);
  }
  fs.writeFileSync(filePath, buf);
}

const t0 = Date.now();
for (const id of MUSIC_TRACKS) {
  const { left, right, rate } = renderMusicTrack(id, MUSIC_RATE, true);
  writeStereoWav(path.join(outDir, "music", `${id}.wav`), left, right, rate);
}
const t1 = Date.now();
for (const id of MUSIC_STINGERS) {
  const { left, right, rate } = renderMusicStinger(id, MUSIC_RATE);
  writeStereoWav(path.join(outDir, "stingers", `${id}.wav`), left, right, rate);
}
const t2 = Date.now();
for (const layer of AMBIENCE_LAYERS) {
  const { left, right, rate } = renderAmbienceStereo(layer, undefined, MUSIC_RATE);
  const gain = LAYER_GAIN[layer] ?? 1;
  for (let i = 0; i < left.length; i++) {
    left[i] *= gain;
    right[i] *= gain;
  }
  writeStereoWav(path.join(outDir, "ambience", `${layer}.wav`), left, right, rate);
}
const t3 = Date.now();
console.log(
  `[audio-bake] rendered ${MUSIC_TRACKS.length} music (${((t1 - t0) / 1000).toFixed(2)}s), ` +
    `${MUSIC_STINGERS.length} stingers (${((t2 - t1) / 1000).toFixed(2)}s), ` +
    `${AMBIENCE_LAYERS.length} stereo beds (${((t3 - t2) / 1000).toFixed(2)}s) @ ${MUSIC_RATE} Hz`,
);
