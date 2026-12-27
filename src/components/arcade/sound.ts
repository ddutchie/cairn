/**
 * Plays the arcade's effects with Web Audio, and remembers the mute switch.
 * Each take is rendered once by the shared synth (`pixel/synth.ts`, the same
 * one mobile uses) into an AudioBuffer. Everything runs into one limiter, so a
 * pile-up gets turned down instead of clipping; tactile effects also feed a
 * short room reverb.
 */

import { CueGate, LoudnessBudget, MAX_VOICES } from "@cairn/shared/arcade/pixel/mix";
import { isTactile, pitchJitterFor, soundTakes } from "@cairn/shared/arcade/pixel/sound";
import { MASTER_RENDER_GAIN } from "@cairn/shared/arcade/pixel/mastering";
import { renderImpulse, renderPcm, ROOM_WET, type Tone } from "@cairn/shared/arcade/pixel/synth";
import { storage } from "@/lib/storage";

const MUTE_KEY = "arcadeMuted";

interface Graph {
  ac: AudioContext;
  master: GainNode;
  room: ConvolverNode;
}

interface Playing {
  src: AudioBufferSourceNode;
  gain: GainNode;
  end: number;
}

let graph: Graph | null = null;
const buffers = new Map<string, AudioBuffer>();
const gate = new CueGate();
const budget = new LoudnessBudget();
/** Oldest first. */
let playing: Playing[] = [];
let soundPaused = false;
let idle: ReturnType<typeof setTimeout> | undefined;
/** A running audio context keeps the sound card awake, so it is suspended after this long without a sound. */
const IDLE_MS = 5000;

/**
 * Pause or resume all arcade sound at once. Suspending the context freezes
 * every playing effect and reverb tail where it is, so a paused game goes
 * silent immediately and picks up where it left off.
 */
export function setSoundPaused(paused: boolean): void {
  soundPaused = paused;
  const ac = graph?.ac;
  if (!ac) return;
  if (paused && ac.state === "running") void ac.suspend();
  else if (!paused && ac.state === "suspended") void ac.resume();
}

export const isMuted = (): boolean => storage.get<boolean>(MUTE_KEY) === true;
export const setMuted = (muted: boolean): void => {
  storage.set(MUTE_KEY, muted);
};

function build(): Graph | null {
  if (graph) return graph;
  if (typeof AudioContext === "undefined") return null;
  const ac = new AudioContext();
  // A fast, hard knee near full scale: a limiter, untouched by single effects.
  const limiter = ac.createDynamicsCompressor();
  limiter.threshold.value = -8;
  limiter.knee.value = 4;
  limiter.ratio.value = 16;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.15;
  const master = ac.createGain();
  master.gain.value = 0.9;
  master.connect(limiter).connect(ac.destination);

  const [left, right] = renderImpulse(ac.sampleRate);
  const ir = ac.createBuffer(2, left.length, ac.sampleRate);
  ir.getChannelData(0).set(left);
  ir.getChannelData(1).set(right);
  const room = ac.createConvolver();
  // The impulse is already normalised the way mobile's baked reverb is.
  room.normalize = false;
  room.buffer = ir;
  const wet = ac.createGain();
  wet.gain.value = ROOM_WET;
  room.connect(wet).connect(master);

  graph = { ac, master, room };
  return graph;
}

function bufferFor(ac: AudioContext, key: string, tones: Tone[]): AudioBuffer {
  let buf = buffers.get(key);
  if (!buf) {
    const pcm = renderPcm(tones, MASTER_RENDER_GAIN, ac.sampleRate);
    buf = ac.createBuffer(1, pcm.length, ac.sampleRate);
    buf.getChannelData(0).set(pcm);
    buffers.set(key, buf);
  }
  return buf;
}

/** Fade out the oldest effect so a new one has room. */
function dropOldest(now: number): void {
  const oldest = playing.shift();
  if (!oldest) return;
  try {
    oldest.gain.gain.setValueAtTime(oldest.gain.gain.value, now);
    oldest.gain.gain.linearRampToValueAtTime(0, now + 0.006);
    oldest.src.stop(now + 0.006);
  } catch {
    // already stopped
  }
}

function playSound(event: string): void {
  const takes = soundTakes(event);
  if (!takes.length || isMuted()) return;
  const at = performance.now();
  if (!gate.allow(event, at)) return;
  const g = build();
  if (!g || soundPaused) return;
  const { ac } = g;
  if (ac.state === "suspended") void ac.resume();
  const now = ac.currentTime;
  playing = playing.filter((p) => p.end > now);
  if (playing.length >= MAX_VOICES) dropOldest(now);

  const take = Math.floor(Math.random() * takes.length);
  const src = ac.createBufferSource();
  src.buffer = bufferFor(ac, `${event}#${take}`, takes[take]);
  src.playbackRate.value = pitchJitterFor(event);
  const gain = ac.createGain();
  gain.gain.value = budget.admit(event, at);
  src.connect(gain).connect(g.master);
  if (isTactile(event)) gain.connect(g.room);
  src.start(now);
  playing.push({ src, gain, end: now + src.buffer.duration / src.playbackRate.value });
  clearTimeout(idle);
  idle = setTimeout(() => {
    if (ac.state === "running") void ac.suspend();
  }, IDLE_MS);
}

/** Play and clear what a sim reported. Sims whose events aren't names (the office) are left alone. */
export function playEvents(events: unknown[] | undefined): void {
  if (!events?.length || typeof events[0] !== "string") return;
  for (const e of events as string[]) playSound(e);
  events.length = 0;
}
