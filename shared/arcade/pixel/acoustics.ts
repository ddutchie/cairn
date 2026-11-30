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

export function isReflectiveImpact(event: string): boolean {
  return event === "impact-magic" || event === "foe-titan-slam" || event === "foe-spit-splash";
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
  const dry = event.replace(/-cave$/, "");
  if (dry === "fire-bow" || dry === "fire-blade" || dry === "fire-forge") return dry;
  return undefined;
}
