// Repeatable steady-state references at default slider settings, before host
// limiting, panning or reverb. Measure the individual buses and their sum.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { effectKey, effectTakes } from "../../shared/arcade/little-fire/audio-style";
import { renderMusicTrack, type MusicTrackId } from "../../shared/arcade/little-fire/music";
import { computeMusicLevels, type MusicDirectorInput } from "../../shared/arcade/little-fire/systems/music";
import { LAYER_GAIN, renderAmbienceLoop, type AmbienceLayer } from "../../shared/arcade/pixel/ambience";
import { integratedLoudness, peakLinear, gainToDb } from "../../shared/arcade/pixel/loudness";
import { MASTER_RENDER_GAIN } from "../../shared/arcade/pixel/mastering";
import { pcmWav } from "../../shared/arcade/pixel/sound";
import { RATE, renderPcm } from "../../shared/arcade/pixel/synth";

const scenes: [string, Partial<MusicDirectorInput>, Partial<Record<AmbienceLayer, number>>, string[], number][] = [
  ["bridge", {}, { river: .65, wind: .25 }, ["step-wood"], 1.35],
  ["village", { inVillage: true }, { fire: .65, wind: .25 }, ["voice-smith-hum", "voice-smith-a", "voice-smith-i", "voice-smith-ask"], .86],
  ["cave", { inCave: true, space: "cave" }, { cave: .72, surf: .6 }, ["step-stone"], 1],
  ["winter", { winter: true }, { blizzard: .77, snow: .35, wind: .45 }, ["step-snow"], 1],
  ["raid", { phase: "night", danger: 5 }, { tension: .92, dread: .54, rain: .68 }, ["foe-melee-tell", "hero-hurt"], .9],
  ["boss", { bossActive: true, bossEnraged: true }, { boss: .85, tension: .7, dread: .45 }, ["foe-melee-tell", "hero-hurt"], .9],
];
const blank = () => new Float32Array(6 * RATE);
function add(out: Float32Array, pcm: Float32Array, gain: number, t = 0) {
  const start = Math.round(t * RATE);
  for (let i = 0; i < pcm.length && i + start < out.length; i++) out[start + i] += pcm[i] * gain;
}
const preview = new Float32Array(scenes.length * blank().length);
console.log("Scene   music / ambience / effects / sum (mono LUFS-I) / peak dBFS");
for (const [index, [name, input, beds, events, gain]] of scenes.entries()) {
  const levels = computeMusicLevels({ state: "play", phase: "day", act: 1, cozyMode: false, inCave: false,
    space: "open", afterlife: false, danger: 0, bossActive: false, bossEnraged: false, winter: false, ...input });
  const music = blank(), ambience = blank(), effects = blank(), sum = blank();
  for (const id of Object.keys(levels) as MusicTrackId[]) {
    const track = renderMusicTrack(id, RATE);
    for (const channel of [track.left, track.right]) add(music, channel, levels[id]! / 2);
  }
  for (const id of Object.keys(beds) as AmbienceLayer[]) add(ambience, renderAmbienceLoop(id), beds[id]! * LAYER_GAIN[id]);
  const stride = events[0].startsWith("step-") ? .19 : events.length === 4 ? .65 : .95;
  for (let i = 0; .25 + i * stride < 6; i++) {
    const takes = effectTakes(effectKey(events[i % events.length], "hybrid"));
    add(effects, renderPcm(takes[i % takes.length], MASTER_RENDER_GAIN), gain, .25 + i * stride);
  }
  for (const bus of [music, ambience, effects]) add(sum, bus, 1);
  console.log(name.padEnd(8), ...[music, ambience, effects, sum].map(p => integratedLoudness(p, RATE).toFixed(1)), gainToDb(peakLinear(sum)).toFixed(1));
  if (peakLinear(sum) >= 1 || !Number.isFinite(peakLinear(sum))) throw Error(name + " invalid peak");
  preview.set(sum, index * sum.length);
}
if (process.argv[2]) {
  mkdirSync(dirname(process.argv[2]), { recursive: true });
  writeFileSync(process.argv[2], pcmWav(preview, preview));
}
