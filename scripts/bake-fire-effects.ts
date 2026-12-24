// Run from the repo root with the CC0 sources in <root>/{impact-sounds,rpg-audio,field}. See docs/little-fire-audio.md.
// esbuild scripts/bake-fire-effects.ts --bundle --platform=node --outfile=/tmp/bake.cjs && node /tmp/bake.cjs <root>
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { soundTakes } from "../shared/arcade/pixel/sound";
import { measureTones, scaleTones } from "../shared/arcade/pixel/mastering";
import { dbToGain } from "../shared/arcade/pixel/loudness";
import { sampleSlice } from "../shared/arcade/pixel/synth";
import { decodeClip } from "../shared/arcade/little-fire/decode-clip";
import { REALM_SOUNDS } from "../shared/arcade/little-fire/realm-sounds";
import { clips as baked } from "../shared/arcade/little-fire/effects.generated";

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
// Reuse short nonverbal phrases across characters. Contour, timing and register distinguish them.
const pant = field("843335_16019975-lq.ogg", [3.055, 5.19, 10.62], .41, "highpass=f=115,lowpass=f=6100", .018, .09);
const gasp = field("151206_140737-lq.ogg", [.135, 1.51, 8.11], .49, "highpass=f=140,lowpass=f=7000", .022, .095);
const pain = field("grunts", [6.91, 29.82, 44.91], .45, "highpass=f=85,lowpass=f=5200", .018, .095);
const creature = (...names: string[]) => names.map(name => "voices/creatures/" + name);
const growls = creature("monster_01", "monster_02", "monster_06");
const grunts = creature("grunt_03", "grunt_04", "grunt_05");
const ice = field("ice.ogg", [.51, 2.47, 3.95], .46, "highpass=f=110,lowpass=f=8800,volume=-4dB", .012, .19);
const embers = field("fire", [8.55, 10.47, 11.57], .45, "highpass=f=520,lowpass=f=7600,volume=15dB", .025, .23);
const gale = field("park_ambience_wind", [2.76, 6.48, 8.54], 1.46, "highpass=f=95,lowpass=f=720,lowpass=f=720,volume=17dB", .42, .72);
const leaves = impact("footstep_grass");
const steel = impact("impactMetal_medium");
const plate = impact("impactPlate_light");
const timber = impact("impactWood_heavy");
const creak = rpg("creak1", "creak2", "creak3");
const latch = rpg("metalClick", "metalLatch", "metalClick");
const clicks = creature("bug_02", "bug_03", "bug_04");
const chirps = creature("cute_01", "cute_02", "cute_04");
const cues: Record<string, string[] | ReturnType<typeof hit>[]> = {
  "amb-effort-range": [hit(pant, 1.12, 0, 1, .25)],
  "amb-effort-magic": [hit(gasp, 1.16, 0, 1, .32)],
  "amb-effort-melee": [hit(pant, .92), hit(pain, 1.04, .02, .22, .17)],
  "amb-effort-keeper": [hit(pain, .78, 0, 1, .32), hit(pant, .7, .09, .55)],
  "amb-pain-range": [hit(gasp, 1.07), hit(pant, 1.2, .12, .6, .18)],
  "amb-pain-magic": [hit(gasp, 1.29), hit(gasp, 1.02, .115, .38, .21)],
  "amb-pain-melee": [hit(pain, 1.02)],
  "amb-pain-keeper": [hit(pain, .72), hit(pant, .74, .16, .6)],
  "amb-alert-range": [hit(gasp, 1.23, 0, 1, .2)],
  "amb-alert-magic": [hit(gasp, .96, 0, 1, .33)],
  "amb-alert-melee": [hit(pant, 1.07, 0, 1, .24)],
  "amb-alert-keeper": [hit(pant, .71, 0, 1, .45)],
  "amb-breath-cold": [hit(pant, .85)],
  "amb-breath-warm": [hit(gasp, .79)],
  "amb-breath-tired": [hit(pant, 1.08, 0, 1, .24), hit(pant, .93, .28, .85)],
  "foe-ambient-imp": [hit(chirps, 1.32, 0, 1, .12), hit(chirps, 1.55, .13, .72, .13)],
  "foe-ambient-bat": [hit(clicks, 1.91, 0, 1, .115), hit(chirps, 2.1, .05, .38, .09)],
  "foe-ambient-crawler": [hit(clicks, 1.14, 0, 1, .13), hit(clicks, 1.45, .16, .74, .145)],
  "foe-ambient-spitter": [hit(creature("spit_01", "spit_02", "spit_03"), .83, 0, 1, .43)],
  "foe-ambient-skeleton": [hit(wood, 1.45), hit(wood, 1.17, .083, .69), hit(clicks, .7, .2, .33, .19)],
  "foe-ambient-lurker": [hit(clicks, .53, 0, .8, .38), hit(gasp, .68, .08, .42, .32)],
  "foe-ambient-thief": [hit(pant, 1.34, 0, 1, .25), hit(leather, 1.15, .09, .14, .2)],
  "foe-ambient-shaman": [hit(grunts, 1.22), hit(grunts, .98, .24, .56, .29)],
  "foe-ambient-growl": [hit(growls, .9, 0, 1, .48)],
  "foe-ambient-husk": [hit(growls, .7, 0, 1, .4), hit(coins, .62, .06, .4, .2)],
  "foe-ambient-heavy": [hit(creature("troll_01", "troll_02", "troll_03"), .84, 0, 1, .51)],
  "foe-ambient-titan": [hit(creature("roar_01", "roar_02", "roar_03"), .66, 0, 1, .68), hit(growls, .59, .09, .35, .61)],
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
  "amb-ice": ice,
  "amb-snow-slip": [hit(snow, .68), hit(snow, .86, .214, .55), hit(snow, 1.16, .39, .23)],
  // Separate the rain transients from the low rolls so neither doubles the looping rain bed.
  "amb-rain-roof": field(storm, [108.88, 134.38, 215.64], .84, "highpass=f=1400,lowpass=f=7600,volume=8dB", .085, .31),
  "amb-thunder": field(storm, [89.72, 52.18, 108.27], 1.92, "highpass=f=36,lowpass=f=1550,volume=-3dB", .045, .91),
  "amb-bird-chirp": field("park_ambience_birds", [1.49, 9.73, 19.11], .24, birds, .035, .09),
  "amb-bird-trill": field("park_ambience_birds", [10.72, 22.04, 22.79], .62, birds, .07, .14),
  "amb-ember-pop": embers,
  "amb-river-ripple": river,
  "amb-wind-gust": gale,
  "step-grass": impact("footstep_grass"),
  "step-snow": impact("footstep_snow"),
  "step-wood": [hit(impact("footstep_wood")), hit(wood, .74, .013, .72), hit(impact("impactWood_heavy"), .68, .027, .42)],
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
  "amb-move-husk": [hit(heavy, .92, 0, 1, .2), hit(coins, .71, .05, .4, .16)],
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
  // The World Tree (realm-sounds.ts). Everything here comes from clips other cues already use.
  "arch-bifrost": [hit(gale, 1.25, 0, 1, .9), hit(plate, 1.7, .3, .16, .3)],
  "arch-muspelheim": [hit(gale, .8, 0, 1, .9), hit(embers, .7, .3, .9), hit(embers, .95, .62, .6)],
  "arch-niflheim": [hit(gale, 1.1), hit(ice, 1.15, .42, .5)],
  "arch-jotunheim": [hit(gale, .62, 0, 1, 1.3), hit(cavern, .7, .3, .8)],
  "arch-svartalfheim": [hit(gale, .85, 0, .8, .9), hit(steel, .8, .42, .42), hit(steel, .98, .68, .28)],
  "arch-helheim": [hit(cavern, .92), hit(gale, .7, .1, .5, 1.1)],
  "tree-out": [hit(gale, 1.15, 0, 1, .7), hit(leaves, .85, .3, .3)],
  "tree-rise": [hit(cavern, .6), hit(stone, .5, .15, .7), hit(creak, .6, .45, .9), hit(timber, .5, .95, .8), hit(stone, .62, 1.3, .6), hit(timber, .58, 1.7, .7)],
  "ratatoskr": [hit(chirps, 1.7, 0, 1, .12), hit(chirps, 1.95, .14, .8, .11), hit(chirps, 1.6, .3, .7, .14)],
  "ember-draw": [hit(embers, 1.1)],
  "lantern-shut": [hit(latch, .92), hit(plate, 1.6, .02, .3, .16)],
  "lantern-open": [hit(latch, 1.2), hit(embers, 1.25, .05, .35, .22)],
  "lantern-raise": [hit(latch, 1.1, 0, .35), hit(embers, .85, .05)],
  "lantern-flare": [hit(embers, .62), hit(embers, .8, .16, .9), hit(plate, 1.3, 0, .2, .2)],
  "rune-light": [hit(embers, .9), hit(stone, 1.2, 0, .25, .2)],
  "forge-light": [hit(gale, .9, 0, .8, .5), hit(embers, .66, .36), hit(steel, .74, .62, .4)],
  "channel-pour": [hit(river, .55), hit(embers, .6, .12, .8), hit(embers, .75, .42, .6)],
  "ferry-bell": [hit(steel, .5), hit(steel, .66, 0, .3), hit(creak, .9, .5, .12)],
  "spring-warm": [hit(river, .8), hit(plunks, .7, .12, .6), hit(plunks, .85, .38, .5)],
  "spring-cold": [hit(snow, .8), hit(ice, 1.1, .3, .7)],
  "ice-plunge": [hit(ice, .85), hit(plunks, .5, .05, 1), hit(river, .75, .12, 1.1)],
  "water-boil": [hit(river, .5), hit(plunks, .45, .1, .8), hit(plunks, .55, .34, .8), hit(plunks, .5, .6, .8)],
  "torch-plant": [hit(impact("impactPlank_medium"), .85), hit(embers, .95, .13, .8)],
  "blow-hammer": [hit(steel, .55), hit(heavy, .6, 0, .7), hit(plate, .6, .02, .4)],
  "blow-hand": [hit(stone, .45), hit(heavy, .5, 0, .8), hit(stone, .62, .16, .5), hit(stone, .9, .34, .25)],
  "blow-ice": [hit(ice, .7), hit(stone, .75, 0, .6), hit(heavy, .7, 0, .5)],
  "blow-fire": [hit(embers, .5), hit(heavy, .55, 0, .9), hit(embers, .66, .16, .8)],
  "blow-burst": [hit(heavy, .7), hit(embers, .6, .02, .9), hit(stone, 1.1, .1, .35)],
  // Things of the valley and caves that were still only synthesised.
  "world-fire-light": [hit(embers, .85), hit(embers, 1.15, .16, .5, .3)],
  "world-gate": [hit(stone, .6, 0, .7), hit(creak, .62, .03, 1, .5), hit(timber, .55, .4, .8)],
  "world-chest": [hit(latch, .9), hit(creak, 1.1, .05, .6, .4)],
  "world-pot-break": [hit(stone, 1.8), hit(coins, 1.5, .03, .4, .2), hit(stone, 2.1, .1, .5)],
  "trap-click": [hit(latch, 1.3)],
  "trap-spikes": [hit(plate, 1.4), hit(stone, 1.3, 0, .4)],
  "trap-blade": [hit(cloth, .8), hit(plate, 1.2, .05, .35, .25)],
  "trap-rumble": [hit(cavern, .7), hit(stone, .55, .2, .5), hit(stone, .65, .5, .4)],
  "trap-crumble": [hit(stone, .85), hit(stone, 1.1, .12, .7), hit(stone, 1.35, .22, .6)],
  "trap-crash": [hit(stone, .5), hit(heavy, .55, 0, .8), hit(timber, .6, .05, .5)],
  "foe-titan-slam": [hit(heavy, .5), hit(stone, .55, .02, .7)],
  "body-fall": [hit(heavy, .85), hit(cloth, .8, .06, .5)],
  "fire-sputter": [hit(embers, .85), hit(snow, 1.1, .04, .8, .25)],
  "storm-gust": [hit(gale, 1.4, 0, 1, .8), hit(leaves, .6, .1, .3)],
  "wood-pickup": [hit(wood, .95, 0, 1, .2)],
  "feed": [hit(impact("impactWood_medium"), .85), hit(embers, 1, .06, .6, .35)],
  "hearth-hit": [hit(timber, .8), hit(embers, .9, .02, .6)],
  "amb-branch-creak": [hit(creak, .75)],
  "amb-leaves": [hit(leaves, .6), hit(leaves, .75, .3, .6)],
  "amb-bridge": [hit(rpg("creak1", "creak2", "creak3"), .83, 0, 1, .56)],
};
// Only what the cues use. A clip already baked stands in when its source is not at hand.
const clips: Record<string, string> = {};
// Borrow only the voiced centres of words. Each character stays in one register.
const speech = (file: string, start: number, duration: number) =>
  field(file, [start], duration, "highpass=f=95,lowpass=f=5600", .014, .035)[0];
const murmurs = [speech("727359", .39, .38), speech("727359", 1.75, .46), speech("727359", 3.61, .34)];
const thinking = [.22, .66, 1.12].map(t => speech("394231", t, .44));
const laughter = [speech("720133", .48, .43), speech("720133", 1.03, .49), speech("720133", 1.79, .52)];
cues["amb-cough"] = [hit([speech("272029", .012, .72)])];
for (const [role, actor, speed] of [
  ["smith", "Male", .84], ["nomad", "Male", .76], ["wayfarer", "Male", 1.01],
  ["keeper", "Female", .81], ["mystic", "Female", .97], ["peddler", "Female", 1.09],
] as const) {
  const high = actor === "Female";
  const part = (name: string, start: number) => speech("../voices/" + actor + "/" + name, start, .135);
  const vowels = [part("round", .14), part("level", .08), part("mission_completed", .075),
    part("go", .14), part("2", .16), part("ready", .09), part("9", .13)];
  const say = (name: string, ...layers: ReturnType<typeof hit>[]) => { cues[`voice-${role}-${name}`] = layers; };
  for (const [i, vowel] of ["a", "e", "i", "o", "u"].entries()) {
    say(vowel, hit([vowels[i], vowels[i + 2], vowels[(i + 4) % 7]], speed));
  }
  say("hum", hit(high ? murmurs : thinking, speed));
  say("ask", hit(high ? [speech("170768", .07, .58), murmurs[0], murmurs[1]] : thinking, speed * 1.09));
  say("huh", hit([vowels[0], vowels[3], vowels[6]], speed * .92), hit(pant, speed, .055, .24, .14));
  say("sigh", hit(high ? gasp : pant, speed * .89));
  say("cheer", hit(high ? [speech("151223", .035, .65)] : laughter, speed));
}

function sourceOf(path: string, root: string) {
  const excerpt = excerpts.get(path);
  return excerpt ? join(root, "field", excerpt.source) : join(root, path + ".ogg");
}

function clip(path: string) {
  const root = process.argv[2], old = (baked as Record<string, string>)[path];
  return old && !(root && existsSync(sourceOf(path, root))) ? old : encode(path);
}

function encode(path: string) {
  const root = process.argv[2];
  if (!root || !existsSync(root)) {
    throw Error("Usage: node /tmp/bake.cjs <root> — <root> holds the CC0 sources (impact-sounds/, rpg-audio/, field/)");
  }
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
  } catch {
    throw Error("bake-fire-effects needs ffmpeg on PATH");
  }
  const excerpt = excerpts.get(path);
  const source = excerpt
    ? ["-ss", String(excerpt.start), "-i", sourceOf(path, root)]
    : ["-i", sourceOf(path, root)];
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
      const sample = decodeClip(clips[file] ??= clip(file));
      const speed = ratio * [1, .965, 1.03][i];
      return { file, tone: sampleSlice(sample, at, 0, seconds, speed, gain) };
    });
    const target = measureTones(original).loudness;
    const tones = layers.map(layer => layer.tone);
    const recorded = measureTones(tones);
    const level = Math.min(dbToGain(target - recorded.loudness), .88 / recorded.peak);
    // Keep the synthetic calls, movement rhythms and low end prominent in the new mixes.
    // Keep the buzzy vowel generator well behind the human voice in Hybrid.
    const blend = event.startsWith("voice-") ? 16 : /^(arch|tree)-/.test(event) ? .6 : event in REALM_SOUNDS ? .9 : excerpts.has(layers[0].file) ? 1 : event.startsWith("foe-death-") ? .72 : event.startsWith("amb-move-") ? .9 : 1.3;
    const hybrid = measureTones([...original, ...scaleTones(tones, level * blend)]);
    const trim = Math.min(dbToGain(target - hybrid.loudness), .88 / hybrid.peak);
    if (!Number.isFinite(level + trim)) throw Error(event);
    return { layers: layers.map(({ file, tone }) => ({
      file, ratio: tone.f, at: tone.at, seconds: tone.d, level: tone.v * level,
    })), blend, trim };
  });
  return [event, takes];
});
if (!existsSync("shared/arcade/little-fire/audio-style.ts")) {
  throw Error("Run bake-fire-effects from the repo root so effects.generated.ts lands in shared/arcade/little-fire/");
}
writeFileSync("shared/arcade/little-fire/effects.generated.ts",
  "// Generated by scripts/bake-fire-effects.ts from Kenney, Thimras and PagDev (CC0).\n" +
  "export const clips: Record<string, string> = " + JSON.stringify(clips, null, 2) + ";\n" +
  "type Layer = { file: string; ratio: number; at: number; seconds: number; level: number };\n" +
  "export const banks = new Map<string, { layers: Layer[]; blend: number; trim: number }[]>(" +
  JSON.stringify(banks) + ");\n");
