/** Plays the arcade's synthesised effects with Web Audio, and remembers the mute switch. */

import { reflectedWeapon, remainingEchoDelay, type AcousticEcho, type AcousticReflection } from "@cairn/shared/arcade/pixel/acoustics";
import { pitchJitterFor, SOUNDS, type Tone } from "@cairn/shared/arcade/pixel/sound";
import { storage } from "@/lib/storage";

const MUTE_KEY = "arcadeMuted";
/** The same effect again this soon is dropped, so a burst of kills is not a wall of noise. */
const REPEAT_MS = 45;

let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;
let reverb: ConvolverNode | null = null;
let reverbWet: GainNode | null = null;
const lastAt = new Map<string, number>();

export const isMuted = (): boolean => storage.get<boolean>(MUTE_KEY) === true;
export const setMuted = (muted: boolean): void => {
  storage.set(MUTE_KEY, muted);
};

function ensureReverb(ac: AudioContext): void {
  if (reverb || typeof ac.createConvolver !== "function") return;
  const len = Math.max(1, Math.floor(ac.sampleRate * 0.55));
  const ir = ac.createBuffer(2, len, ac.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const env = Math.exp((-i / len) * 5.2);
      lp += (Math.random() * 2 - 1 - lp) * 0.35;
      data[i] = lp * env;
    }
  }
  reverb = ac.createConvolver();
  reverb.buffer = ir;
  reverbWet = ac.createGain();
  reverbWet.gain.value = 0.12;
  reverb.connect(reverbWet).connect(ac.destination);
}

/** The shared audio context (created on first use), or null where Web Audio is missing. */
export function context(): AudioContext | null {
  if (ctx) return ctx;
  if (typeof AudioContext === "undefined") return null;
  ctx = new AudioContext();
  noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  ensureReverb(ctx);
  return ctx;
}

export interface PlaySoundOpts {
  pan?: number;
  gain?: number;
  pitch?: number;
  reflection?: AcousticReflection;
}

function playTone(ac: AudioContext, t: Tone, pitch: number, gainScale: number, pan: number | undefined, wetRoom: boolean): void {
  const start = ac.currentTime + t.at;
  const end = start + t.d;
  const gain = ac.createGain();
  gain.gain.setValueAtTime(t.v * 0.35 * gainScale, start);
  gain.gain.exponentialRampToValueAtTime(0.001, end);
  if (pan !== undefined && typeof ac.createStereoPanner === "function") {
    const panner = ac.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    gain.connect(panner).connect(ac.destination);
    if (wetRoom && reverb) panner.connect(reverb);
  } else {
    gain.connect(ac.destination);
    if (wetRoom && reverb) gain.connect(reverb);
  }
  if (t.wave === "noise") {
    const src = ac.createBufferSource();
    src.buffer = noise;
    const filter = ac.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(Math.max(40, t.f * pitch), start);
    if (t.to) filter.frequency.exponentialRampToValueAtTime(Math.max(40, t.to * pitch), end);
    src.connect(filter).connect(gain);
    src.start(start);
    src.stop(end);
    return;
  }
  const osc = ac.createOscillator();
  osc.type = t.wave;
  osc.frequency.setValueAtTime(Math.max(20, t.f * pitch), start);
  if (t.to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, t.to * pitch), end);
  osc.connect(gain);
  osc.start(start);
  osc.stop(end);
}

export function playSound(event: string, opts?: PlaySoundOpts): void {
  const tones = SOUNDS[event];
  if (!tones || isMuted()) return;
  const now = performance.now();
  if (now - (lastAt.get(event) ?? -REPEAT_MS) < REPEAT_MS) return;
  lastAt.set(event, now);
  const ac = context();
  if (!ac) return;
  if (ac.state === "suspended") void ac.resume();
  const jitter = pitchJitterFor(event);
  const pitch = opts?.pitch ?? jitter;
  const gainScale = opts?.gain ?? 1;
  const wetRoom = jitter !== 1;
  for (const t of tones) playTone(ac, t, pitch, gainScale, opts?.pan, wetRoom);
  const echo = opts?.reflection;
  const dry = echo && reflectedWeapon(event);
  if (dry) {
    for (const t of SOUNDS[dry]) {
      playTone(ac, { ...t, at: t.at + echo.delayMs / 1000 }, pitch, gainScale * echo.gain, echo.pan, false);
    }
  }
}

export function playImpactEcho(echo: AcousticEcho): void {
  const delay = remainingEchoDelay(echo);
  const tones = SOUNDS[echo.event];
  if (delay === undefined || !tones || isMuted()) return;
  const ac = context();
  if (!ac || ac.state !== "running") return;
  for (const t of tones) {
    playTone(ac, { ...t, at: t.at + delay / 1000 }, 1, echo.gain * echo.reflection.gain, echo.reflection.pan, false);
  }
}

/** Play and clear what a sim reported. Sims whose events aren't names (the office) are left alone. */
export function playEvents(events: unknown[] | undefined, reflection?: AcousticReflection): void {
  if (!events?.length || typeof events[0] !== "string") return;
  for (const e of events as string[]) playSound(e, { reflection });
  events.length = 0;
}
