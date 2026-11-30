/**
 * Plays the arcade's effects with Web Audio, and remembers the mute switch.
 * Each take is rendered once by the shared synth (`pixel/synth.ts`, the same
 * one mobile uses) into an AudioBuffer. Routing: effects and background beds
 * each have a bus (volumes from the arcade settings) into a master limiter,
 * so a pile-up gets turned down instead of clipping.
 */

import { reflectedWeapon, remainingEchoDelay, type AcousticEcho, type AcousticReflection } from "@cairn/shared/arcade/pixel/acoustics";
import { arcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { CueGate, LoudnessBudget, MAX_VOICES, voiceToSteal } from "@cairn/shared/arcade/pixel/mix";
import { cuePriority, pitchJitterFor, soundTakes, type Tone } from "@cairn/shared/arcade/pixel/sound";
import { renderPcm } from "@cairn/shared/arcade/pixel/synth";
import { storage } from "@/lib/storage";

const MUTE_KEY = "arcadeMuted";
/** Effects are written with peaks near 0.5; this sits them under the beds' headroom. */
const LEVEL = 0.35;

interface Graph {
  ac: AudioContext;
  sfx: GainNode;
  ambience: GainNode;
  reverb: ConvolverNode | null;
}

interface Playing {
  src: AudioBufferSourceNode;
  priority: number;
  started: number;
  end: number;
}

let graph: Graph | null = null;
const buffers = new Map<string, AudioBuffer>();
const gate = new CueGate();
const budget = new LoudnessBudget();
let playing: Playing[] = [];

export const isMuted = (): boolean => storage.get<boolean>(MUTE_KEY) === true;
export const setMuted = (muted: boolean): void => {
  storage.set(MUTE_KEY, muted);
};

function roomReverb(ac: AudioContext): ConvolverNode | null {
  if (typeof ac.createConvolver !== "function") return null;
  const len = Math.max(1, Math.floor(ac.sampleRate * 0.55));
  const ir = ac.createBuffer(2, len, ac.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      lp += (Math.random() * 2 - 1 - lp) * 0.35;
      data[i] = lp * Math.exp((-i / len) * 5.2);
    }
  }
  const node = ac.createConvolver();
  node.buffer = ir;
  return node;
}

function build(): Graph | null {
  if (graph) return graph;
  if (typeof AudioContext === "undefined") return null;
  const ac = new AudioContext();
  const master = ac.createGain();
  master.gain.value = 0.9;
  let out: AudioNode = ac.destination;
  if (typeof ac.createDynamicsCompressor === "function") {
    // A fast, hard knee near full scale: a limiter, untouched by single effects.
    const limiter = ac.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.knee.value = 4;
    limiter.ratio.value = 16;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.15;
    limiter.connect(ac.destination);
    out = limiter;
  }
  master.connect(out);
  const sfx = ac.createGain();
  const ambience = ac.createGain();
  sfx.connect(master);
  ambience.connect(master);
  const reverb = roomReverb(ac);
  if (reverb) {
    const wet = ac.createGain();
    wet.gain.value = 0.12;
    reverb.connect(wet).connect(sfx);
  }
  graph = { ac, sfx, ambience, reverb };
  return graph;
}

/** Follow the volume settings (cheap; called whenever something plays). */
function syncBuses(g: Graph): void {
  const fx = arcadeFx();
  g.sfx.gain.setTargetAtTime(fx.sfxVolume, g.ac.currentTime, 0.03);
  g.ambience.gain.setTargetAtTime(fx.ambienceVolume, g.ac.currentTime, 0.03);
}

/** The shared audio context (created on first use), or null where Web Audio is missing. */
export function context(): AudioContext | null {
  return build()?.ac ?? null;
}

/** Where the background beds connect: the background bus, at the settings' volume. */
export function ambienceBus(): AudioNode | null {
  const g = build();
  if (!g) return null;
  syncBuses(g);
  return g.ambience;
}

function bufferFor(ac: AudioContext, key: string, tones: Tone[]): AudioBuffer {
  let buf = buffers.get(key);
  if (!buf) {
    const pcm = renderPcm(tones, 1, ac.sampleRate);
    buf = ac.createBuffer(1, pcm.length, ac.sampleRate);
    buf.getChannelData(0).set(pcm);
    buffers.set(key, buf);
  }
  return buf;
}

interface Voice {
  delay?: number;
  rate?: number;
  gain: number;
  pan?: number;
  wet?: boolean;
  priority: number;
}

function start(g: Graph, buf: AudioBuffer, v: Voice): void {
  const { ac } = g;
  const now = ac.currentTime;
  playing = playing.filter((p) => p.end > now);
  if (playing.length >= MAX_VOICES) {
    const victim = voiceToSteal(playing, v.priority);
    if (!victim) return;
    try {
      victim.src.stop();
    } catch {
      // already stopped
    }
    playing.splice(playing.indexOf(victim), 1);
  }
  const src = ac.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = v.rate ?? 1;
  const gain = ac.createGain();
  gain.gain.value = v.gain * LEVEL;
  src.connect(gain);
  let tail: AudioNode = gain;
  if (v.pan !== undefined && typeof ac.createStereoPanner === "function") {
    const panner = ac.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, v.pan));
    tail = gain.connect(panner);
  }
  tail.connect(g.sfx);
  if (v.wet && g.reverb) tail.connect(g.reverb);
  const at = now + (v.delay ?? 0);
  src.start(at);
  playing.push({ src, priority: v.priority, started: performance.now(), end: at + buf.duration / (v.rate ?? 1) });
}

export interface PlaySoundOpts {
  pan?: number;
  gain?: number;
  pitch?: number;
  reflection?: AcousticReflection;
}

export function playSound(event: string, opts?: PlaySoundOpts): void {
  const takes = soundTakes(event);
  if (!takes.length || isMuted()) return;
  const now = performance.now();
  if (!gate.allow(event, opts?.pan ?? 0, now)) return;
  const g = build();
  if (!g) return;
  if (g.ac.state === "suspended") void g.ac.resume();
  syncBuses(g);
  const take = Math.floor(Math.random() * takes.length);
  const jitter = pitchJitterFor(event);
  const rate = opts?.pitch ?? jitter;
  const priority = cuePriority(event);
  const level = opts?.gain ?? 1;
  const gain = level * budget.admit(level, now, priority);
  start(g, bufferFor(g.ac, `${event}#${take}`, takes[take]), { rate, gain, pan: opts?.pan, wet: jitter !== 1, priority });
  const echo = opts?.reflection;
  const dry = echo && reflectedWeapon(event);
  if (dry) {
    const [tones] = soundTakes(dry);
    start(g, bufferFor(g.ac, `${dry}#0`, tones), { delay: echo.delayMs / 1000, rate, gain: gain * echo.gain, pan: echo.pan, priority: 0 });
  }
}

export function playImpactEcho(echo: AcousticEcho): void {
  const delay = remainingEchoDelay(echo);
  const [tones] = soundTakes(echo.event);
  if (delay === undefined || !tones || isMuted()) return;
  const g = build();
  if (!g || g.ac.state !== "running") return;
  start(g, bufferFor(g.ac, `${echo.event}#0`, tones), {
    delay: delay / 1000, gain: echo.gain * echo.reflection.gain, pan: echo.reflection.pan, priority: 0,
  });
}

/** Play and clear what a sim reported. Sims whose events aren't names (the office) are left alone. */
export function playEvents(events: unknown[] | undefined, reflection?: AcousticReflection): void {
  if (!events?.length || typeof events[0] !== "string") return;
  for (const e of events as string[]) playSound(e, { reflection });
  events.length = 0;
}
