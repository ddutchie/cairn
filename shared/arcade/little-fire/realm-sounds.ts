/** The World Tree's own voices: its arches, the lantern, the things each realm lets you use, and the heavy blows. */
import type { Tone } from "../pixel/synth";
import { debris } from "./foley";

type More = Partial<Tone>;
const wave = (kind: Tone["wave"]) => (f: number, to: number, d: number, v: number, at = 0, more: More = {}): Tone => ({ wave: kind, f, to, d, v, at, ...more });
const sine = wave("sine"), tri = wave("triangle"), saw = wave("sawtooth"), air = wave("noise");
/** Air through a band: hiss, breath, flame, water. */
const band = (f: number, to: number, d: number, v: number, at = 0, q = 1.2, a = d * 0.2): Tone => air(f, to, d, v, at, { filter: "band", q, a });
/** Struck metal: partials that don't line up, the high ones dying first. */
const struck = (f: number, d: number, v: number, at = 0): Tone[] =>
  [1, 2.32, 3.61, 5.27].map((ratio, i) => sine(f * ratio, f * ratio * 0.995, d / (1 + i * 0.8), v / (1 + i * 0.7), at, { a: 0.002, detune: 7 }));
/** What a heavy blow is made of besides its own material. */
const weight = (f: number, d: number, v: number, at = 0): Tone => tri(f, f * 0.38, d, v, at, { a: 0.004 });
/** Bubbles breaking, one after another. */
const bubbles = (at: number, count: number, step: number, f: number, v: number): Tone[] =>
  Array.from({ length: count }, (_, i) => sine(f * (1 + ((i * 5) % 4) * 0.17), f * (1.7 + ((i * 3) % 4) * 0.2), 0.07, v, at + i * step, { a: 0.008 }));

/** Stepping through any arch: the air folds in and lets go. Each realm adds what lies beyond it. */
const arch = (...beyond: Tone[]): Tone[] => [
  band(300, 2600, 0.55, 0.24, 0, 1.3, 0.3), band(2400, 420, 0.6, 0.14, 0.46, 1.1, 0.05), sine(98, 147, 0.8, 0.16, 0.05, { a: 0.3 }), ...beyond,
];

export const REALM_SOUNDS = {
  // Ways in and out.
  "arch-bifrost": arch(...[523, 659, 784, 988, 1175, 1319].map((f, i) => sine(f, f, 0.62, 0.075, 0.2 + i * 0.075, { a: 0.03, detune: 8 }))),
  "arch-muspelheim": arch(band(700, 1900, 0.9, 0.24, 0.3, 0.9), tri(73, 55, 0.9, 0.26, 0.32, { a: 0.1 }), ...debris(0.5, 0.6, 7, 2300, 91)),
  "arch-niflheim": arch(band(900, 1700, 1.1, 0.2, 0.3, 4, 0.4), ...[1480, 1976, 2637].map((f, i) => sine(f, f * 0.99, 0.5, 0.05, 0.42 + i * 0.11, { a: 0.004 }))),
  "arch-jotunheim": arch(saw(58, 49, 1.1, 0.24, 0.3, { a: 0.22, filter: "low", cut: 340, detune: 16 }), band(240, 170, 1, 0.22, 0.34, 2, 0.3)),
  "arch-svartalfheim": arch(...struck(392, 0.7, 0.13, 0.42), ...struck(523, 0.6, 0.09, 0.68), band(420, 900, 0.7, 0.12, 0.35)),
  "arch-helheim": arch(sine(110, 82, 1.2, 0.2, 0.3, { a: 0.3, vib: 0.02, vibHz: 4 }), sine(117, 87, 1.1, 0.12, 0.36, { a: 0.3 }), band(500, 260, 1.1, 0.16, 0.32, 5, 0.4)),
  // Waking in the valley: the same breath let out, and a bird's worth of light on the end.
  "tree-out": [
    band(1900, 420, 0.7, 0.22, 0, 1.1, 0.12), sine(147, 98, 0.7, 0.13, 0, { a: 0.1 }),
    ...[784, 659, 523].map((f, i) => sine(f, f, 0.42, 0.08, 0.16 + i * 0.1, { a: 0.03 })),
  ],
  // The World Tree breaking ground: the earth first, then the wood through it, then what it throws up.
  "tree-rise": [
    tri(41, 58, 2.6, 0.42, 0, { a: 0.5, hold: 0.8, vib: 0.05, vibHz: 7 }), air(150, 260, 2.6, 0.4, 0, { a: 0.4, hold: 0.9 }),
    saw(92, 131, 1.5, 0.15, 0.45, { a: 0.3, filter: "band", cut: 700, q: 5, vib: 0.05, vibHz: 10 }),
    saw(118, 84, 1.1, 0.13, 1.35, { a: 0.1, filter: "band", cut: 950, q: 5, vib: 0.06, vibHz: 13 }),
    ...[0.4, 0.95, 1.7].map(at => air(2600, 700, 0.09, 0.28, at, { a: 0.002 })), ...debris(0.3, 2.2, 22, 1500, 640),
  ],
  // The two who talk.
  "rune-read": [tri(294, 294, 0.8, 0.14, 0, { a: 0.05, detune: 5 }), tri(440, 440, 0.7, 0.11, 0.13, { a: 0.05 }), sine(587, 587, 0.9, 0.1, 0.26, { a: 0.08, detune: 9 }), band(900, 500, 0.5, 0.1, 0, 2)],
  "ratatoskr": [0, 0.075, 0.135, 0.255, 0.315, 0.42].map((at, i) =>
    tri([1650, 1900, 1540, 2150, 1780, 2300][i], [2250, 1500, 2050, 1600, 2400, 1700][i], 0.055, 0.17, at, { a: 0.004, vib: 0.05, vibHz: 34 })),
  // The lantern.
  "ember-draw": [band(500, 1900, 0.32, 0.28, 0, 1.1), sine(330, 495, 0.42, 0.13, 0.06, { a: 0.05 }), air(4200, 1200, 0.05, 0.17, 0.24)],
  "lantern-shut": [air(3800, 1300, 0.035, 0.24), ...struck(820, 0.13, 0.12, 0.01), tri(210, 120, 0.09, 0.2, 0.015), band(1300, 300, 0.2, 0.12, 0.03, 1, 0.01)],
  "lantern-open": [...struck(1040, 0.16, 0.12), air(4200, 1900, 0.03, 0.2), band(420, 1700, 0.26, 0.2, 0.04, 1, 0.1)],
  "lantern-raise": [band(420, 3000, 0.5, 0.32, 0, 1, 0.14), ...[392, 587, 784].map((f, i) => sine(f, f * 1.01, 0.62, 0.1, 0.05 + i * 0.045, { a: 0.05, detune: 6 }))],
  "lantern-flare": [
    band(700, 2600, 0.7, 0.36, 0, 0.8, 0.06), saw(196, 294, 0.6, 0.13, 0, { a: 0.03, filter: "low", cut: 1500, vib: 0.05, vibHz: 14 }),
    tri(880, 740, 0.14, 0.16, 0), tri(880, 740, 0.14, 0.16, 0.2),
  ],
  // What each realm lets you light, ring and warm.
  "rune-light": [band(480, 2100, 0.4, 0.3, 0, 1), sine(587, 587, 0.9, 0.13, 0.1, { a: 0.01, detune: 8 }), sine(880, 880, 0.8, 0.09, 0.17, { a: 0.01 }), sine(1320, 1320, 0.5, 0.045, 0.24, { a: 0.01 })],
  "forge-light": [band(210, 760, 0.42, 0.34, 0, 1.3, 0.3), band(700, 2400, 0.4, 0.34, 0.36, 0.9, 0.03), weight(96, 0.35, 0.3, 0.38), ...struck(311, 0.6, 0.11, 0.62)],
  "channel-pour": [band(330, 760, 0.9, 0.3, 0, 1.1, 0.14), tri(82, 65, 0.8, 0.22, 0.05, { a: 0.12 }), ...bubbles(0.2, 6, 0.1, 170, 0.1), band(5200, 3000, 0.7, 0.13, 0.15, 0.8, 0.05)],
  "ferry-bell": [...struck(247, 1.9, 0.27), air(2600, 900, 0.03, 0.16), sine(124, 123, 1.5, 0.15, 0, { a: 0.02 }), ...struck(247, 1.2, 0.09, 0.62)],
  "spring-warm": [...bubbles(0, 9, 0.075, 300, 0.12), band(900, 1700, 0.8, 0.16, 0, 1.1, 0.2), ...[523, 659].map((f, i) => sine(f, f, 0.6, 0.07, 0.15 + i * 0.12, { a: 0.08 }))],
  "spring-cold": [band(5200, 1500, 0.75, 0.24, 0, 0.8, 0.02), sine(659, 494, 0.6, 0.09, 0, { a: 0.05 }), ...[2093, 2637, 3136].map((f, i) => sine(f, f * 0.98, 0.16, 0.08, 0.46 + i * 0.07, { a: 0.002 }))],
  "ice-plunge": [air(3600, 500, 0.2, 0.36), air(1500, 260, 0.6, 0.34, 0.08), weight(120, 0.3, 0.3, 0.05), ...bubbles(0.3, 6, 0.07, 240, 0.11)],
  "water-boil": [...bubbles(0, 13, 0.062, 130, 0.16), band(260, 520, 0.9, 0.26, 0, 1.4, 0.4)],
  "torch-plant": [weight(165, 0.12, 0.34), air(900, 300, 0.1, 0.26), band(520, 2300, 0.34, 0.27, 0.13, 1, 0.08), air(4000, 1100, 0.04, 0.14, 0.3)],
  // Heavy blows, by what lands.
  "blow-hammer": [...struck(174, 0.8, 0.26), weight(98, 0.4, 0.46), air(3200, 500, 0.12, 0.36)],
  "blow-hand": [weight(72, 0.7, 0.5), air(520, 90, 0.6, 0.48), ...debris(0.08, 0.8, 14, 900, 377)],
  "blow-ice": [weight(110, 0.42, 0.42), air(5200, 900, 0.22, 0.42), ...[1760, 2349, 2960, 3520].map((f, i) => sine(f, f * 0.96, 0.22, 0.08, 0.03 + i * 0.045, { a: 0.002 }))],
  "blow-fire": [weight(92, 0.5, 0.42), band(2600, 320, 0.7, 0.42, 0, 0.8, 0.01), band(700, 1500, 0.6, 0.22, 0.16, 1, 0.1)],
  "blow-burst": [air(2200, 160, 0.36, 0.48), weight(130, 0.32, 0.42), ...debris(0.06, 0.45, 9, 2600, 203)],
} satisfies Record<string, Tone[]>;
