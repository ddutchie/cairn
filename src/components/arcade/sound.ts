/** Plays the arcade's synthesised effects with Web Audio, and remembers the mute switch. */

import { SOUNDS, type Tone } from "@cairn/shared/arcade/pixel/sound";
import { storage } from "@/lib/storage";

const MUTE_KEY = "arcadeMuted";
/** The same effect again this soon is dropped, so a burst of kills is not a wall of noise. */
const REPEAT_MS = 45;

let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;
const lastAt = new Map<string, number>();

export const isMuted = (): boolean => storage.get<boolean>(MUTE_KEY) === true;
export const setMuted = (muted: boolean): void => {
  storage.set(MUTE_KEY, muted);
};

/** The shared audio context (created on first use), or null where Web Audio is missing. */
export function context(): AudioContext | null {
  if (ctx) return ctx;
  if (typeof AudioContext === "undefined") return null;
  ctx = new AudioContext();
  noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return ctx;
}

function playTone(ac: AudioContext, t: Tone): void {
  const start = ac.currentTime + t.at;
  const end = start + t.d;
  const gain = ac.createGain();
  gain.gain.setValueAtTime(t.v * 0.35, start);
  gain.gain.exponentialRampToValueAtTime(0.001, end);
  gain.connect(ac.destination);
  if (t.wave === "noise") {
    const src = ac.createBufferSource();
    src.buffer = noise;
    const filter = ac.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(t.f, start);
    if (t.to) filter.frequency.exponentialRampToValueAtTime(t.to, end);
    src.connect(filter).connect(gain);
    src.start(start);
    src.stop(end);
    return;
  }
  const osc = ac.createOscillator();
  osc.type = t.wave;
  osc.frequency.setValueAtTime(t.f, start);
  if (t.to) osc.frequency.exponentialRampToValueAtTime(t.to, end);
  osc.connect(gain);
  osc.start(start);
  osc.stop(end);
}

export function playSound(event: string): void {
  const tones = SOUNDS[event];
  if (!tones || isMuted()) return;
  const now = performance.now();
  if (now - (lastAt.get(event) ?? -REPEAT_MS) < REPEAT_MS) return;
  lastAt.set(event, now);
  const ac = context();
  if (!ac) return;
  if (ac.state === "suspended") void ac.resume();
  for (const t of tones) playTone(ac, t);
}

/** Play and clear what a sim reported. Sims whose events aren't names (the office) are left alone. */
export function playEvents(events: unknown[] | undefined): void {
  if (!events?.length || typeof events[0] !== "string") return;
  for (const e of events as string[]) playSound(e);
  events.length = 0;
}
