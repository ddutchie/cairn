/** Quiet physical details. Material transients and resonances are separate so
 * the shared synth can vary their pitch, timing and level across takes. */
import { grains, lcg, type Sample, type Tone } from "../pixel/synth";
import type { ArmorId } from "./equipment";
import type { FoeKind, HeroClass, NpcRole } from "./models";

const brush = (f: number, d: number, v: number, at = 0, to = f * .52): Tone =>
  ({ wave: "noise", f, to, d, v, at, filter: "band", q: .85, a: d * .09 });
const ring = (f: number, d: number, v: number, at = 0, to = f): Tone =>
  ({ wave: "sine", f, to, d, v, at, detune: 6 });
// One small original texture shared by all debris grains. A sparse impulse
// train excites the grain filter. No asset IO on the game or audio thread.
const grit: Sample = { rate: 44100, pcm: new Float32Array(6615) };
const random = lcg(481);
let energy = 0;
for (let i = 0; i < grit.pcm.length; i++) {
  energy = random() > .986 ? 1 : energy * .967;
  grit.pcm[i] = energy * random();
}
export const debris = (at: number, span: number, count: number, cut: number, seed: number): Tone[] =>
  grains(grit, at, span, count, .21, seed).map(t => ({ ...t, filter: "band", cut, cutTo: cut * .48, q: .9 }));

// Modal resonances. The higher modes of wood decay fastest, while a
// struck plate sustains several inharmonic partials after the contact.
type Mode = [ratio: number, seconds: number, level: number];
const timber: Mode[] = [[1, .23, .19], [2.68, .114, .085], [4.13, .067, .047]];
const plate: Mode[] = [[1, .52, .09], [1.49, .31, .062], [2.21, .19, .044], [3.36, .12, .022]];
const modes = (f: number, at: number, bank: Mode[]) =>
  bank.map(([ratio, d, v], i) => ring(f * ratio, d, v, at + .001 * i));

const wood = (f: number, at = 0): Tone[] => [
  brush(1700, .045, .2, at), ...modes(f, at, timber),
];
const metal = (f: number, at = 0): Tone[] => [
  brush(4800, .034, .22, at), ...modes(f, at, plate),
];
const effort = (pitch: number, throat: number, air: number): Tone[] => [
  brush(1450, .28, air, .015, 490),
  { wave: "sawtooth", f: pitch * 1.22, to: pitch * .84, d: .19, v: .21, at: 0, a: .018,
    filter: "band", cut: throat * 1.35, cutTo: throat * .77, q: 2, vib: .025, vibHz: 13 },
  ring(pitch, .16, .08, .022, pitch * .78),
];

export const FOLEY = {
  "amb-gear-clothes": [brush(2450, .16, .15), brush(1600, .12, .09, .11)],
  "amb-gear-trailcoat": [brush(950, .18, .22), ...metal(1780, .1)],
  "amb-gear-delver": [...wood(580), ...metal(1120, .073), brush(930, .15, .17, .12)],
  "amb-gear-lamplighter": [...metal(1540), ...metal(1940, .105)],
  "amb-gear-rimeweave": [brush(660, .28, .25), brush(1020, .13, .08, .13)],
  "amb-gear-hearthplate": [...metal(620), brush(1750, .14, .23, .035), ...metal(930, .083)],
  "amb-kit-range": [...wood(840), ...wood(1030, .046), brush(4200, .19, .11)],
  "amb-kit-magic": [brush(1700, .27, .26), ring(1174, .55, .033, .045), ring(1760, .38, .018, .12)],
  "amb-kit-melee": [...wood(144), brush(670, .18, .2, .046)],
  "amb-kit-keeper": [brush(260, .46, .25), ring(95, 1.06, .17, .015, 58), brush(4200, .056, .09, .08)],
  "amb-effort-range": effort(152, 630, .32),
  "amb-effort-magic": [...effort(208, 780, .44), ring(880, .35, .024, .08)],
  "amb-effort-melee": effort(103, 465, .22),
  "amb-effort-keeper": [...effort(89, 380, .2), ring(135, .4, .1, .036, 103)],
  // Pain falls away. An alert intake rises, except for the Keeper's low answering hum.
  "amb-pain-range": [...effort(172, 815, .29), brush(2400, .14, .17, .12)],
  "amb-pain-magic": [...effort(238, 925, .38), ring(960, .29, .045, .025, 540)],
  "amb-pain-melee": [...effort(124, 535, .25), brush(560, .18, .22, .07)],
  "amb-pain-keeper": [...effort(94, 375, .24), ring(112, .36, .14, .04, 67)],
  "amb-alert-range": [brush(720, .17, .22, 0, 2450), ring(161, .1, .045, .03, 198)],
  "amb-alert-magic": [brush(870, .26, .24, 0, 2780), ring(235, .2, .07, .035, 313)],
  "amb-alert-melee": [brush(630, .14, .22, 0, 1550), ring(120, .2, .085, .06, 102)],
  "amb-alert-keeper": [brush(920, .34, .18, 0, 415), ring(91, .45, .11, .035, 79), ring(182, .35, .04, .04, 158)],
  "amb-breath-cold": [brush(1750, .47, .2, 0, 590), brush(800, .42, .1, .12)],
  "amb-breath-tired": [brush(800, .22, .16, 0, 2100), brush(1450, .38, .21, .26)],
  "amb-breath-warm": [brush(1330, .68, .22, 0, 420), ring(190, .33, .034, .02, 116)],
  "amb-wet-boot": [brush(2800, .094, .16), ring(780, .064, .062, .065, 1460), brush(4300, .08, .09, .13)],

  "amb-work-smith": [...metal(690), ...wood(170), ...metal(730, .41), brush(3500, .68, .11, .64), ...debris(.69, .49, 7, 4800, 923)],
  "amb-work-wayfarer": [brush(3400, .19, .19), brush(4100, .29, .12, .19), ...wood(290, .4)],
  "amb-work-keeper": [...wood(175), ...wood(226, .17), brush(4500, .37, .12, .2)],
  "amb-work-mystic": [brush(1070, .36, .22), ring(1540, .43, .065, .37), ring(3180, .21, .024, .38)],
  "amb-work-peddler": [...metal(1920), ...metal(1610, .08), ...metal(2260, .23)],
  "amb-work-nomad": [brush(850, .34, .2), ...wood(295, .28), brush(1500, .25, .11, .4)],
  "amb-door": [ring(264, .37, .055, 0, 375), brush(710, .36, .14), ...wood(125, .38)],
  "amb-cough": [brush(820, .12, .25, 0), brush(530, .18, .17, .16)],
  "amb-bridge": [...wood(125), brush(520, .28, .2, .035), ring(295, .23, .044, .06, 217)],
  "amb-log": [...wood(133), ...wood(225, .11), brush(3200, .6, .19, .13), ...debris(.17, .94, 10, 5600, 530)],
  "amb-scatter": [brush(730, .28, .3), brush(4050, .64, .17, .16), brush(2150, .19, .23, .32), brush(1780, .17, .12, .52), ...debris(.38, .82, 12, 2900, 82)],
  "amb-snow-slip": [brush(780, .55, .27), brush(2800, .31, .14, .36)],
  "amb-scree": [...wood(610), ...wood(840, .13), ...wood(920, .34), brush(2500, .27, .13, .28)],
  "amb-ruin": [...wood(105), brush(750, .45, .24, .08), ...wood(365, .39)],
  "amb-ice": [ring(1180, .28, .07, 0, 290), brush(3100, .09, .26), brush(580, .29, .2, .07)],
  "amb-rain-roof": [0, .077, .225, .27, .45, .61].flatMap((at, i) => wood(530 + i * 65, at)),
  "amb-valhalla": [ring(147, 2.6, .12), ring(220, 2.1, .08, .18), brush(970, .94, .11)],

  "amb-wound-bone": [...wood(785), ...wood(530, .045), brush(3700, .115, .19)],
  "amb-wound-heavy": [...effort(76, 320, .32), brush(350, .22, .2)],
  "amb-wound-small": [brush(2350, .115, .22), ring(770, .13, .083, .014, 320)],
  "amb-wound-hiss": [brush(3900, .29, .32, 0, 760), brush(780, .15, .17)],
  "amb-move-imp": [brush(2300, .076, .17), brush(1600, .09, .16, .093)],
  "amb-move-crawler": [0, .055, .13, .167].map(at => brush(3700, .066, .18, at)),
  "amb-move-bat": [brush(1430, .11, .17), brush(980, .12, .22, .115, 2350)],
  "amb-move-stalker": [brush(520, .25, .22), brush(3200, .18, .092, .094)],
  "amb-move-skeleton": [...wood(595), ...wood(870, .051), ...wood(660, .145)],
  "amb-move-spitter": [brush(680, .2, .2), ring(315, .1, .09, .064, 625), ring(412, .08, .07, .134, 715)],
  "amb-move-shaman": [brush(1770, .25, .22), ...wood(490, .072), ...wood(755, .117)],
  "amb-move-thief": [brush(1200, .128, .26), ...metal(1570, .083)],
  "amb-move-lurker": [brush(3300, .14, .21), brush(2100, .08, .17, .15)],
  "amb-move-husk": [...metal(420), ...metal(610, .19), brush(300, .2, .24)],
  "amb-move-brute": [...wood(113), brush(390, .24, .33), brush(2300, .11, .1, .1)],
  "amb-move-titan": [ring(107, .52, .34, 0, 45), brush(310, .52, .33), ...wood(390, .19), ...wood(620, .32), ...debris(.21, .86, 8, 1050, 726)],
} satisfies Record<`amb-gear-${ArmorId}` | `amb-kit-${HeroClass}` | `amb-${"effort" | "pain" | "alert"}-${HeroClass}`
  | `amb-work-${NpcRole | "nomad"}` | `amb-move-${FoeKind}`, Tone[]> & Record<string, Tone[]>;

export function woundCue(kind: FoeKind) {
  switch (kind) {
    case "skeleton": return "amb-wound-bone";
    case "brute": case "titan": case "stalker": case "husk": return "amb-wound-heavy";
    case "lurker": case "spitter": case "crawler": return "amb-wound-hiss";
    default: return "amb-wound-small";
  }
}
