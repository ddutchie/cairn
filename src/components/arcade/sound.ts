/**
 * Plays the arcade's effects with Web Audio, and remembers the mute switch.
 * Each take is rendered once by the shared synth (`pixel/synth.ts`, the same
 * one mobile uses) into an AudioBuffer. Routing: effects and background beds
 * each have a bus (volumes from the arcade settings) into a master limiter,
 * so a pile-up gets turned down instead of clipping. World effects also feed
 * the reverb of the space the listener is in (open air, ruins, cave, crypt,
 * boss chamber); changing space crossfades rooms, so tails ring out.
 */

import { muffleCutoff, reflectedWeapon, remainingEchoDelay, SPACES, type AcousticEcho, type AcousticReflection, type AcousticSpace } from "@cairn/shared/arcade/pixel/acoustics";
import { arcadeFx, type AudioStyle } from "@cairn/shared/arcade/pixel/fx-settings";
import { CueGate, LoudnessBudget, MAX_VOICES, reverbSend, voiceToSteal } from "@cairn/shared/arcade/pixel/mix";
import { effectKey, effectTakes } from "@cairn/shared/arcade/little-fire/audio-style";
import { cuePriority, pitchJitterFor, TAKES, type Tone } from "@cairn/shared/arcade/pixel/sound";
import { MASTER_RENDER_GAIN } from "@cairn/shared/arcade/pixel/mastering";
import { renderImpulse, renderPcm } from "@cairn/shared/arcade/pixel/synth";
import { storage } from "@/lib/storage";

const MUTE_KEY = "arcadeMuted";

interface Room {
  input: ConvolverNode;
  wet: GainNode;
}

interface Graph {
  ac: AudioContext;
  sfx: GainNode;
  ambience: GainNode;
  music: GainNode;
  rooms: Map<AcousticSpace, Room>;
  space: AcousticSpace;
}

interface Playing {
  src: AudioBufferSourceNode;
  gain: GainNode;
  priority: number;
  started: number;
  end: number;
}

let graph: Graph | null = null;
const buffers = new Map<string, AudioBuffer>();
const gate = new CueGate();
const budget = new LoudnessBudget();
let playing: Playing[] = [];
const freshStats = () => ({ requested: 0, played: 0, peak: 0, attenuated: 0, rejected: 0, interrupted: 0, last: "" });
let stats = freshStats();

function resetAudioStats(): void {
  stats = freshStats();
  budget.reset();
  gate.clear();
}

function audioStats() {
  const now = graph?.ac.currentTime ?? 0;
  return { ...stats, active: playing.filter(v => v.end > now).length, capacity: MAX_VOICES };
}

/** The Metal surface covers the DOM, so both desktop hosts draw these
 * counters inside the game's debug HUD. No messages when the HUD is off. */
export function monitorFireAudio(report: (lines: string[]) => void): () => void {
  resetAudioStats();
  const cancel = warmFireAudio();
  const timer = window.setInterval(() => {
    if (!arcadeFx().debugSounds) return;
    const s = audioStats();
    const lines = [
      `VOICES ${s.active}/${s.capacity} PEAK ${s.peak}`,
      `PLAY ${s.played}/${s.requested} SOFT ${s.attenuated}`,
      `CUT ${s.interrupted} DROP ${s.rejected}`,
    ];
    if (s.last) lines.push(s.last.toUpperCase());
    report(lines);
  }, 250);
  return () => { cancel(); window.clearInterval(timer); };
}

function rejected(event: string, reason: string): void {
  stats.rejected++;
  stats.last = event + " " + reason;
}

/** Spread first-use synthesis over idle slices. Gameplay can fill the same cache first. */
function warmFireAudio(): () => void {
  const events = ["step-dirt", "step-grass", "chop", "fire-bow", "fire-blade", "fire-magic", "hero-hurt", "foe-melee-tell"];
  let index = 0, task = 0;
  const warm = () => {
    if (isMuted()) return;
    const g = build();
    if (!g) return;
    const event = events[index % events.length];
    const take = Math.floor(index / events.length);
    const bank = effectKey(event);
    const tones = effectTakes(bank)[take];
    if (tones) bufferFor(g.ac, `${bank}#${take}`, tones);
    if (++index < events.length * TAKES) task = window.requestIdleCallback(warm);
  };
  if (typeof window.requestIdleCallback === "function") task = window.requestIdleCallback(warm);
  return () => { if (task) window.cancelIdleCallback(task); };
}
/** The game is paused: the whole audio graph is suspended, tails and beds included. */
let soundPaused = false;

/**
 * Pause or resume all arcade sound at once. Suspending the context freezes
 * every playing effect, reverb tail and background loop where it is, so a
 * paused game goes silent immediately and picks up where it left off.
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

/** The space's reverb (built on first use): a convolver with the shared synth's impulse response. */
function room(g: Graph, space: AcousticSpace): Room | null {
  const have = g.rooms.get(space);
  if (have) return have;
  const { ac } = g;
  if (typeof ac.createConvolver !== "function") return null;
  const [left, right] = renderImpulse(SPACES[space], ac.sampleRate);
  const ir = ac.createBuffer(2, left.length, ac.sampleRate);
  ir.getChannelData(0).set(left);
  ir.getChannelData(1).set(right);
  const input = ac.createConvolver();
  // The impulse is already normalised the way mobile's baked reverb is.
  input.normalize = false;
  input.buffer = ir;
  const wet = ac.createGain();
  wet.gain.value = space === g.space ? SPACES[space].wet : 0;
  input.connect(wet).connect(g.sfx);
  const made = { input, wet };
  g.rooms.set(space, made);
  return made;
}

/** Hear effects through `space` from now on; the previous room's tail rings out. */
export function setAcousticSpace(space: AcousticSpace = "open"): void {
  const g = graph;
  if (!g || g.space === space) return;
  g.space = space;
  for (const [name, r] of g.rooms) r.wet.gain.setTargetAtTime(name === space ? SPACES[name].wet : 0, g.ac.currentTime, 0.25);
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
  const music = ac.createGain();
  sfx.connect(master);
  ambience.connect(master);
  music.connect(master);
  graph = { ac, sfx, ambience, music, rooms: new Map(), space: "open" };
  return graph;
}

/** Follow the volume settings (cheap; called whenever something plays). */
function syncBuses(g: Graph): void {
  const fx = arcadeFx();
  g.sfx.gain.setTargetAtTime(fx.sfxVolume, g.ac.currentTime, 0.03);
  g.ambience.gain.setTargetAtTime(fx.ambienceVolume, g.ac.currentTime, 0.03);
  g.music.gain.setTargetAtTime(fx.musicVolume, g.ac.currentTime, 0.03);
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

/** Where music connects: the music bus, at the settings' volume. */
export function musicBus(): AudioNode | null {
  const g = build();
  if (!g) return null;
  syncBuses(g);
  return g.music;
}

function bufferFor(ac: AudioContext, key: string, tones: Tone[]): AudioBuffer {
  let buf = buffers.get(key);
  if (!buf) {
    // Mastered level (mastering.ts): the same render gain every host uses, so effects and beds balance alike.
    const pcm = renderPcm(tones, MASTER_RENDER_GAIN, ac.sampleRate);
    buf = ac.createBuffer(1, pcm.length, ac.sampleRate);
    buf.getChannelData(0).set(pcm);
    buffers.set(key, buf);
  }
  return buf;
}

interface Voice {
  event: string;
  delay?: number;
  rate?: number;
  gain: number;
  pan?: number;
  /** Share sent to the current room's reverb. */
  send?: number;
  muffle?: number;
  priority: number;
}

function start(g: Graph, buf: AudioBuffer, v: Voice): void {
  const { ac } = g;
  const now = ac.currentTime;
  playing = playing.filter((p) => p.end > now);
  if (playing.length >= MAX_VOICES) {
    const victim = voiceToSteal(playing, v.priority);
    if (!victim) return rejected(v.event, "voice limit");
    stats.interrupted++;
    try {
      victim.gain.gain.setValueAtTime(victim.gain.gain.value, now);
      victim.gain.gain.linearRampToValueAtTime(0, now + .006);
      victim.src.stop(now + .006);
    } catch {
      // already stopped
    }
    playing.splice(playing.indexOf(victim), 1);
  }
  const src = ac.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = v.rate ?? 1;
  const gain = ac.createGain();
  gain.gain.value = v.gain;
  let head: AudioNode = src;
  if (v.muffle && v.muffle > 0.02) {
    const lp = ac.createBiquadFilter();
    lp.type = "lowpass";
    lp.Q.value = 0.71;
    lp.frequency.value = muffleCutoff(v.muffle);
    head = src.connect(lp);
  }
  head.connect(gain);
  let tail: AudioNode = gain;
  if (v.pan !== undefined && typeof ac.createStereoPanner === "function") {
    const panner = ac.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, v.pan));
    tail = gain.connect(panner);
  }
  tail.connect(g.sfx);
  const r = v.send ? room(g, g.space) : null;
  if (r) {
    if (v.send === 1) tail.connect(r.input);
    else {
      const send = ac.createGain();
      send.gain.value = v.send!;
      tail.connect(send).connect(r.input);
    }
  }
  const at = now + (v.delay ?? 0);
  src.start(at);
  stats.played++;
  stats.peak = Math.max(stats.peak, playing.length + 1);
  playing.push({ src, gain, priority: v.priority, started: performance.now(), end: at + buf.duration / (v.rate ?? 1) });
}

export interface PlaySoundOpts {
  audioStyle?: AudioStyle;
  pan?: number;
  gain?: number;
  pitch?: number;
  muffle?: number;
  reflection?: AcousticReflection;
}

export function playSound(event: string, opts?: PlaySoundOpts): void {
  const bank = effectKey(event, opts?.audioStyle);
  const takes = effectTakes(bank);
  if (!takes.length || isMuted()) return;
  const now = performance.now();
  stats.requested++;
  if (!gate.allow(event, opts?.pan ?? 0, now)) return rejected(event, "duplicate");
  const g = build();
  if (!g || soundPaused) return rejected(event, "unavailable");
  if (g.ac.state === "suspended") void g.ac.resume();
  syncBuses(g);
  const take = Math.floor(Math.random() * takes.length);
  const jitter = pitchJitterFor(event);
  const rate = opts?.pitch ?? jitter;
  const priority = cuePriority(event);
  const level = opts?.gain ?? 1;
  const scale = budget.admit(level, now, priority, event);
  if (scale < 1) stats.attenuated++;
  const gain = level * scale;
  start(g, bufferFor(g.ac, `${bank}#${take}`, takes[take]), { event, rate, gain, pan: opts?.pan, muffle: opts?.muffle, send: reverbSend(event), priority });
  const echo = opts?.reflection;
  const dry = echo && reflectedWeapon(event);
  if (dry) {
    const dryBank = effectKey(dry, opts?.audioStyle);
    const [tones] = effectTakes(dryBank);
    stats.requested++;
    start(g, bufferFor(g.ac, `${dryBank}#0`, tones), { event: dry, delay: echo.delayMs / 1000, rate, gain: gain * echo.gain, pan: echo.pan, priority: 0 });
  }
}

export function playImpactEcho(echo: AcousticEcho): void {
  const delay = remainingEchoDelay(echo);
  const bank = effectKey(echo.event);
  const [tones] = effectTakes(bank);
  if (delay === undefined || !tones || isMuted()) return;
  const g = build();
  if (!g || g.ac.state !== "running") return;
  stats.requested++;
  start(g, bufferFor(g.ac, `${bank}#0`, tones), { event: echo.event,
    delay: delay / 1000, gain: echo.gain * echo.reflection.gain, pan: echo.reflection.pan, priority: 0,
  });
}

/** Play and clear what a sim reported. Sims whose events aren't names (the office) are left alone. */
export function playEvents(events: unknown[] | undefined, reflection?: AcousticReflection, audioStyle?: AudioStyle): void {
  if (!events?.length || typeof events[0] !== "string") return;
  for (const e of events as string[]) playSound(e, { reflection, audioStyle });
  events.length = 0;
}
