export type AcousticPoint = [number, number, number];

export interface AcousticProbe {
  source: AcousticPoint;
  listener: AcousticPoint;
  unitsPerMeter: number;
  /** Changes when the listener moves between worlds or starts another run. */
  space: object;
}

export interface AcousticReflection {
  delayMs: number;
  gain: number;
  pan: number;
  confidence: number;
  pathMeters: number;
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
