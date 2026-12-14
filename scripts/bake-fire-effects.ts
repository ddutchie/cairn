// Run from the repo root with the CC0 sources in <root>/{impact-sounds,rpg-audio,field}. See docs/little-fire-audio.md.
// esbuild scripts/bake-fire-effects.ts --bundle --platform=node --outfile=/tmp/bake.cjs && node /tmp/bake.cjs <root>
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { soundTakes } from "../shared/arcade/pixel/sound";
import { measureTones, scaleTones } from "../shared/arcade/pixel/mastering";
import { dbToGain } from "../shared/arcade/pixel/loudness";
import { sampleSlice } from "../shared/arcade/pixel/synth";
import { decodeClip } from "../shared/arcade/little-fire/decode-clip";

const impact = (name: string) => [0, 1, 2].map(i => `impact-sounds/Audio/${name}_00${i}`);
const rpg = (...names: string[]) => names.map(name => "rpg-audio/Audio/" + name);
// Each timed hit is mixed into the same voice. Short tails leave space for attack warnings.
const hit = (files: string[], ratio = 1, at = 0, gain = 1, seconds = 2) => ({ files, ratio, at, gain, seconds });
const wood = impact("impactWood_light");
const cloth = rpg("cloth1", "cloth2", "cloth3");
const soft = impact("impactSoft_medium");
const heavy = impact("impactSoft_heavy");
const leather = rpg("handleSmallLeather", "handleSmallLeather2", "clothBelt");
const coins = rpg("handleCoins", "handleCoins2");
// Time offsets in the original recordings. Shape the excerpts before encoding to keep
// the space around a call quiet and let water and wind swell into the ambient beds.
const excerpts = new Map<string, { source: string; start: number; duration: number; filter: string }>();
function field(source: string, starts: number[], duration: number, filter: string, attack: number, release: number) {
  return starts.map(start => {
    const key = "field/" + source + "@" + start;
    const fades = `afade=t=in:d=${attack},afade=t=out:st=${duration - release}:d=${release}`;
    excerpts.set(key, { source: /\.(ogg|mp3)$/.test(source) ? source : source + ".wav", start, duration, filter: filter + "," + fades });
    return key;
  });
}
const storm = "Dark_Rainy_Night(ambience).ogg";
const birds = "highpass=f=1900,highpass=f=1900,lowpass=f=6800,volume=20dB";
const drops = field("water drops.mp3", [4.49, 40.11, 47.59], .29, "highpass=f=400,lowpass=f=8200", .009, .115);
const plunks = field("water_drops_1.ogg", [.38, 2.08, 3.68], .33, "highpass=f=160,volume=18dB", .012, .13);
const snow = field("ssd.mp3", [.46, 1.12, 1.64], .385, "highpass=f=100,volume=8dB", .016, .115);
const cavern = field("dark_cavern_ambient_002.ogg", [12, 49, 93], 1.19, "highpass=f=74,lowpass=f=820,volume=-6dB", .28, .51);
const stone = impact("impactMining");
const river = field("park_ambience_river", [2.6, 10.16, 13.12], .82, "highpass=f=260,lowpass=f=4900,volume=14dB", .16, .42);
const cues: Record<string, string[] | ReturnType<typeof hit>[]> = {
  // Drips land with the visible particles. Keep their attacks short, with the host providing the room tail.
  "water-drop-light": [hit(drops, 1.35, 0, 1, .17)],
  "water-drop-deep": [hit(plunks, .83, 0, 1, .29)],
  "amb-cave-drip": [hit(plunks, 1.08), hit(drops, 1.2, .22, .12)],
  "step-water": [hit(plunks, .93), hit(river, 1.45, 0, .65, .23)],
  "amb-wet-boot": [hit(drops, 1.5, 0, .35, .13), hit(plunks, 1.62, .085, .5, .105)],
  "world-sluice": [hit(stone, .66, 0, .32, .32), hit(river, .72, .08, 2), hit(river, 1.05, .24)],
  "amb-cave-pebbles": [hit(stone, 1.65, 0, 1, .12), hit(stone, 1.95, .09, .62, .09), hit(stone, 1.37, .24, .42, .18)],
  "amb-cave-groan": [hit(cavern, .81), hit(stone, .55, .12, .14, .42)],
  "amb-cave-moan": [hit(cavern, 1.28)],
  "amb-crypt-settle": [hit(stone, .64), hit(stone, .82, .21, .54), hit(cavern, .95, .09, .48)],
  "amb-ice": field("ice.ogg", [.51, 2.47, 3.95], .46, "highpass=f=110,lowpass=f=8800,volume=-4dB", .012, .19),
  "amb-snow-slip": [hit(snow, .68), hit(snow, .86, .214, .55), hit(snow, 1.16, .39, .23)],
  // Separate the rain transients from the low rolls so neither doubles the looping rain bed.
  "amb-rain-roof": field(storm, [108.88, 134.38, 215.64], .84, "highpass=f=1400,lowpass=f=7600,volume=8dB", .085, .31),
  "amb-thunder": field(storm, [89.72, 52.18, 108.27], 1.92, "highpass=f=36,lowpass=f=1550,volume=-3dB", .045, .91),
  "amb-bird-chirp": field("park_ambience_birds", [1.49, 9.73, 19.11], .24, birds, .035, .09),
  "amb-bird-trill": field("park_ambience_birds", [10.72, 22.04, 22.79], .62, birds, .07, .14),
  "amb-ember-pop": field("fire", [8.55, 10.47, 11.57], .45, "highpass=f=520,lowpass=f=7600,volume=15dB", .025, .23),
  "amb-river-ripple": river,
  "amb-wind-gust": field("park_ambience_wind", [2.76, 6.48, 8.54], 1.46, "highpass=f=95,lowpass=f=720,lowpass=f=720,volume=17dB", .42, .72),
  "step-grass": impact("footstep_grass"),
  "step-snow": impact("footstep_snow"),
  "step-wood": impact("footstep_wood"),
  "step-stone": impact("footstep_concrete"),
  "step-dirt": rpg("footstep00", "footstep01", "footstep02"),
  "amb-gear-clothes": rpg("cloth1", "cloth2", "cloth3"),
  "amb-gear-rimeweave": rpg("cloth2", "cloth3", "cloth4"),
  "amb-gear-trailcoat": rpg("handleSmallLeather", "handleSmallLeather2", "clothBelt"),
  "amb-gear-delver": rpg("beltHandle1", "beltHandle2", "clothBelt2"),
  "amb-gear-lamplighter": rpg("metalClick", "metalLatch", "beltHandle1"),
  "amb-gear-hearthplate": impact("impactPlate_light"),
  "amb-door": rpg("doorOpen_1", "doorOpen_2", "doorClose_1"),
  "amb-log": impact("impactWood_medium"),
  "amb-wound-bone": impact("impactWood_light"),
  "amb-wound-heavy": impact("impactPunch_heavy"),
  "amb-wound-small": impact("impactSoft_medium"),
  "impact-stone": impact("impactMining"),
  "impact-wood": impact("impactPlank_medium"),
  chop: rpg("chop"),
  fell: impact("impactWood_heavy"),
  "amb-move-imp": [hit(soft, 1.6, 0, 1, .09), hit(soft, 1.85, .095, .7, .1)],
  "amb-move-crawler": [hit(wood, 2.1, 0, 1, .05), hit(wood, 2.4, .055, .65, .04), hit(wood, 1.95, .13, .75, .06)],
  "amb-move-bat": [hit(cloth, 1.75, 0, 1, .11), hit(cloth, 2, .115, .72, .1)],
  "amb-move-stalker": [hit(impact("footstep_grass"), .78, 0, 1, .32)],
  "amb-move-skeleton": [hit(wood, 1.45, 0, 1, .12), hit(wood, 1.8, .073, .63, .1)],
  "amb-move-spitter": [hit(leather, .73, 0, 1, .26)],
  "amb-move-shaman": [hit(cloth, .88, 0, 1, .35), hit(wood, 1.25, .09, .24, .15)],
  "amb-move-thief": [hit(leather, 1.24, 0, 1, .19), hit(coins, 1.17, .08, .18, .12)],
  "amb-move-lurker": [hit(cloth, .68, 0, 1, .31)],
  "amb-move-brute": [hit(heavy, .79, 0, 1, .32), hit(leather, .85, .06, .36, .23)],
  "amb-move-titan": [hit(impact("impactWood_heavy"), .54, 0, 1, .55), hit(impact("impactMining"), .67, .085, .36, .3)],

  "foe-death-small": [hit(soft, 1.17)],
  "foe-death-skeleton": [hit(wood, .89), hit(wood, 1.28, .068, .8), hit(wood, 1.62, .15, .5), hit(wood, 1.09, .26, .28)],
  "foe-death-bat": [hit(cloth, 1.55, 0, 1, .17), hit(soft, 1.4, .125, .58)],
  "foe-death-stalker": [hit(impact("footstep_grass"), .7), hit(heavy, .93, .12)],
  "foe-death-spitter": [hit(impact("impactPunch_medium"), .83), hit(leather, .82, .04, .42, .29)],
  "foe-death-shaman": [hit(cloth, .72), hit(wood, .85, .18, .58), hit(wood, 1.1, .32, .25)],
  "foe-death-brute": [hit(heavy, .62), hit(impact("impactPlate_light"), .79, .14, .38, .38)],
  "foe-death-titan": [hit(impact("impactWood_heavy"), .48), hit(heavy, .65, .22), hit(impact("impactMining"), .56, .39, .58)],

  "amb-work-smith": [hit(impact("impactMetal_medium"), .92, 0, 1, .58), hit(impact("impactMetal_medium"), 1.07, .41, .72, .65)],
  "amb-work-keeper": [hit(impact("impactWood_medium"), .82), hit(wood, 1.03, .17, .65)],
  "amb-work-mystic": rpg("bookFlip1", "bookFlip2", "bookFlip3"),
  "amb-work-peddler": coins,
  "amb-work-wayfarer": cloth,
  "amb-work-nomad": [hit(leather, .92), hit(wood, .85, .28, .3)],
  "amb-bridge": [hit(rpg("creak1", "creak2", "creak3"), .83, 0, 1, .56)],
};
const clips: Record<string, string> = {};
function encode(path: string) {
  const excerpt = excerpts.get(path);
  const source = excerpt
    ? ["-ss", String(excerpt.start), "-i", join(process.argv[2], "field", excerpt.source)]
    : ["-i", join(process.argv[2], path + ".ogg")];
  const filter = excerpt?.filter ?? "silenceremove=start_periods=1:start_threshold=-52dB:start_silence=0.006";
  const pcm = execFileSync("ffmpeg", ["-v", "error", ...source, "-ac", "1", "-ar", "24000",
    "-af", filter, "-t", String(excerpt?.duration ?? 2), "-f", "mulaw", "-"]);
  if (excerpt && pcm.length < excerpt.duration * 24000 - 1) throw Error("Incomplete source for " + path);
  return pcm.toString("hex");
}

// Match the mastered original per take offline so a cold start never has to meter the new layers.
const banks = Object.entries(cues).map(([event, recipe]) => {
  const hits = typeof recipe[0] === "string" ? [hit(recipe as string[])] : recipe as ReturnType<typeof hit>[];
  const originals = soundTakes(event);
  if (!originals.length) throw Error("Unknown cue " + event);
  const takes = originals.map((original, i) => {
    const layers = hits.map(({ files, ratio, at, gain, seconds }, j) => {
      const file = files[(i + j) % files.length];
      const sample = decodeClip(clips[file] ??= encode(file));
      const speed = ratio * [1, .965, 1.03][i];
      return { file, tone: sampleSlice(sample, at, 0, seconds, speed, gain) };
    });
    const target = measureTones(original).loudness;
    const tones = layers.map(layer => layer.tone);
    const recorded = measureTones(tones);
    const level = Math.min(dbToGain(target - recorded.loudness), .88 / recorded.peak);
    // Keep the synthetic calls, movement rhythms and low end prominent in the new mixes.
    const blend = excerpts.has(layers[0].file) ? 1 : event.startsWith("foe-death-") ? .72 : event.startsWith("amb-move-") ? .9 : 1.3;
    const hybrid = measureTones([...original, ...scaleTones(tones, level * blend)]);
    const trim = Math.min(dbToGain(target - hybrid.loudness), .88 / hybrid.peak);
    if (!Number.isFinite(level + trim)) throw Error(event);
    return { layers: layers.map(({ file, tone }) => ({
      file, ratio: tone.f, at: tone.at, seconds: tone.d, level: tone.v * level,
    })), blend, trim };
  });
  return [event, takes];
});
writeFileSync("shared/arcade/little-fire/effects.generated.ts",
  "// Generated by scripts/bake-fire-effects.ts from Kenney, Thimras and PagDev (CC0).\n" +
  "export const clips: Record<string, string> = " + JSON.stringify(clips, null, 2) + ";\n" +
  "type Layer = { file: string; ratio: number; at: number; seconds: number; level: number };\n" +
  "export const banks = new Map<string, { layers: Layer[]; blend: number; trim: number }[]>(" +
  JSON.stringify(banks) + ");\n");
