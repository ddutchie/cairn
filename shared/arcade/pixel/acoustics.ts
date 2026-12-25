import type { RoomReverb } from "./synth";

/** The kind of space the listener is in: picks the reverb every effect is heard through. */
export type AcousticSpace = "open" | "ruins" | "cave" | "crypt" | "chamber";

export const SPACES: Record<AcousticSpace, RoomReverb> = {
  open: { decay: 0.45, wet: 0.12, damp: 3800, predelay: 0.006 },
  ruins: { decay: 0.8, wet: 0.24, damp: 4200, predelay: 0.012 },
  cave: { decay: 1.7, wet: 0.48, damp: 2600, predelay: 0.022 },
  crypt: { decay: 1.15, wet: 0.4, damp: 3400, predelay: 0.016 },
  chamber: { decay: 2.4, wet: 0.56, damp: 2200, predelay: 0.03 },
};

export const isAcousticSpace = (v: unknown): v is AcousticSpace => typeof v === "string" && v in SPACES;

/**
 * Muffle 0..1 (0 = clear) as a low-pass cutoff: from 12 kHz down to 700 Hz,
 * evenly in pitch. Distance takes off the top end; rock in the way, more.
 */
export function muffleCutoff(muffle: number): number {
  return 12000 * Math.pow(700 / 12000, Math.max(0, Math.min(1, muffle)));
}

/** Muffle in three steps (clear, dulled, behind rock), for hosts that pre-render each. */
export function muffleStep(muffle: number): 0 | 1 | 2 {
  return muffle < 0.25 ? 0 : muffle < 0.7 ? 1 : 2;
}

export const MUFFLE_STEPS = [0, 0.5, 0.9] as const;

export type AcousticPoint = [number, number, number];

export interface AcousticProbe {
  source: AcousticPoint;
  listener: AcousticPoint;
  unitsPerMeter: number;
  /** Changes when the listener moves between worlds or starts another run. */
  space: object;
  impact?: { event: string; gain: number; at: number };
}

export interface AcousticReflection {
  delayMs: number;
  gain: number;
  pan: number;
  confidence: number;
  pathMeters: number;
}

export interface AcousticEcho {
  event: string;
  at: number;
  gain: number;
  reflection: AcousticReflection;
}

/** Heavy, sharp world sounds whose echo off nearby rock the screen-space probe looks for. */
const REFLECTIVE = new Set([
  "impact-magic", "foe-titan-slam", "foe-spit-splash",
  "foe-death-brute", "foe-death-titan", "trap-crash", "amb-thunder",
  "blow-hammer", "blow-hand", "blow-ice", "blow-fire", "blow-burst",
]);

export function isReflectiveImpact(event: string): boolean {
  return REFLECTIVE.has(event);
}

/** Late GPU results are discarded so an echo doesn't sound like a second hit. */
export function remainingEchoDelay(echo: AcousticEcho, now = Date.now()): number | undefined {
  const remaining = echo.at + echo.reflection.delayMs - now;
  return remaining < -18 ? undefined : Math.max(0, remaining);
}

export const ACOUSTIC_GRID = 16;
export const MAX_ECHO_MS = 96;

/** RGBA probe grid, ordered bottom-up like the G-buffer. */
export function strongestReflection(samples: Uint8Array, directMeters: number): (AcousticReflection & { index: number }) | undefined {
  let best = 0;
  let index = -1;
  for (let i = 0; i < samples.length; i += 4) {
    if (samples[i] > best) {
      best = samples[i];
      index = i / 4;
    }
  }
  if (best < 12) return undefined;
  const i = index * 4;
  const delayMs = (samples[i + 1] / 255) * MAX_ECHO_MS;
  return {
    index,
    confidence: samples[i + 3] / 255,
    gain: (best / 255) * 0.38,
    delayMs,
    pan: (samples[i + 2] / 255) * 2 - 1,
    pathMeters: directMeters + delayMs * 0.343,
  };
}

/** Weapon attacks at the hero's position are the first emitters to use the probe. */
export function reflectedWeapon(event: string): string | undefined {
  if (event === "fire-bow" || event === "fire-blade" || event === "fire-forge") return event;
  return undefined;
}
