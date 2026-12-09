/**
 * A Little Fire's music on desktop: the adaptive tracks and stingers from the
 * game's `music` levels and `sting-*` events, as Web Audio loops on the music
 * bus. Tracks render in a worker the first time they're wanted (falling back to
 * the main thread) and stay cached for the session. The crossfade and the duck
 * under stingers are the shared ones the phone and Apple TV use.
 */

import { MUSIC_TRACKS, type MusicStingerId, type MusicTrackId } from "@cairn/shared/arcade/little-fire/music";
import { isMusicStinger, MusicDuck, MusicMix, SUPERSEDED_BY_STINGER, type MusicLevels } from "@cairn/shared/arcade/little-fire/systems/music";
import type { MusicRenderRequest, MusicRenderResponse } from "./music-render.worker";
import { context, isMuted, musicBus } from "./sound";

type Pcm = { rate: number; left: Float32Array; right: Float32Array };

const buffers = new Map<string, AudioBuffer>();
/** Ids whose render failed this session (left out of later requests). */
const failed = new Set<string>();
const pending = new Map<string, ((pcm: Pcm | null) => void)[]>();
let worker: Worker | null | undefined;

function startWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = typeof Worker === "undefined" ? null : new Worker(new URL("./music-render.worker.ts", import.meta.url), { type: "module" });
  } catch {
    worker = null;
  }
  if (worker) {
    worker.onmessage = (ev: MessageEvent<MusicRenderResponse>) => {
      const msg = ev.data;
      const waiting = pending.get(msg.id) ?? [];
      pending.delete(msg.id);
      for (const done of waiting) done("error" in msg ? null : msg);
    };
    worker.onerror = (ev) => {
      ev.preventDefault();
      worker?.terminate();
      worker = null;
      // Anything still waiting renders on the main thread instead.
      for (const [id, waiting] of [...pending]) {
        pending.delete(id);
        void renderHere(id).then((pcm) => { for (const done of waiting) done(pcm); });
      }
    };
  }
  return worker;
}

async function renderHere(id: string): Promise<Pcm | null> {
  try {
    const { renderMusicStinger, renderMusicTrack } = await import("@cairn/shared/arcade/little-fire/music");
    return isMusicStinger(id) ? renderMusicStinger(id) : renderMusicTrack(id as MusicTrackId);
  } catch {
    return null;
  }
}

/** The decoded buffer for a track or stinger, rendering it on first request. */
function load(ac: AudioContext, id: string): Promise<AudioBuffer | null> {
  const cached = buffers.get(id);
  if (cached) return Promise.resolve(cached);
  // A render that failed fails again: don't redo it every frame for the rest of the session.
  if (failed.has(id)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const done = (pcm: Pcm | null) => {
      if (!pcm) {
        failed.add(id);
        return resolve(null);
      }
      try {
        const buf = ac.createBuffer(2, pcm.left.length, pcm.rate);
        buf.getChannelData(0).set(pcm.left);
        buf.getChannelData(1).set(pcm.right);
        buffers.set(id, buf);
        resolve(buf);
      } catch {
        failed.add(id);
        resolve(null);
      }
    };
    const waiting = pending.get(id);
    if (waiting) return void waiting.push(done);
    const w = startWorker();
    if (w) {
      pending.set(id, [done]);
      const request: MusicRenderRequest = { id, kind: isMusicStinger(id) ? "stinger" : "track" };
      w.postMessage(request);
    } else {
      void renderHere(id).then(done);
    }
  });
}

interface Loop {
  src: AudioBufferSourceNode;
  gain: GainNode;
}

/** One running game's music. `update` on a timer; `stinger` on its events; `stop` when the game closes. */
export class MusicPlayer {
  private readonly mix = new MusicMix();
  private readonly duck = new MusicDuck();
  private readonly loops = new Map<MusicTrackId, Loop>();
  private readonly loading = new Set<MusicTrackId>();
  private stingerSrc: AudioBufferSourceNode | null = null;
  private last = 0;
  /** Bumped by `stop`, so renders that finish afterwards don't start playing. The player can resume later (a hidden tab). */
  private gen = 0;

  update(levels: MusicLevels | undefined, paused: boolean): void {
    const now = performance.now();
    const dt = this.last ? Math.min(0.2, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    const cur = this.mix.step(paused ? undefined : levels, isMuted(), dt);
    const duck = this.duck.step(now, dt);
    if (!this.loops.size && !MUSIC_TRACKS.some((t) => cur[t] > 0)) return;
    const ac = context();
    // Browsers keep audio suspended until a gesture; the game's first input resumes it.
    if (!ac || ac.state === "suspended") return;
    for (const id of MUSIC_TRACKS) {
      const loop = this.loops.get(id);
      if (loop) {
        loop.gain.gain.setTargetAtTime(cur[id] * duck, ac.currentTime, 0.05);
        if (cur[id] === 0) this.drop(id);
      } else if (cur[id] > 0.004 && !this.loading.has(id)) {
        this.loading.add(id);
        const gen = this.gen;
        void load(ac, id).then((buf) => {
          this.loading.delete(id);
          if (buf && gen === this.gen && !this.loops.has(id)) this.start(ac, id, buf);
        });
      }
    }
  }

  /** Plays a stinger over the loops (which duck under it). Returns false when it can't. */
  stinger(id: MusicStingerId, paused: boolean): boolean {
    const ac = context();
    if (paused || isMuted() || !ac || ac.state === "suspended") return false;
    const gen = this.gen;
    void load(ac, id).then((buf) => {
      if (!buf || gen !== this.gen) return;
      const bus = musicBus() ?? ac.destination;
      try { this.stingerSrc?.stop(); } catch { /* already stopped */ }
      this.stingerSrc?.disconnect();
      const src = ac.createBufferSource();
      src.buffer = buf;
      src.connect(bus);
      src.start();
      this.stingerSrc = src;
      this.duck.trigger(performance.now(), buf.duration);
    });
    return true;
  }

  stop(): void {
    this.gen++;
    this.last = 0;
    for (const id of MUSIC_TRACKS) this.mix.cur[id] = 0;
    this.duck.reset();
    for (const id of [...this.loops.keys()]) this.drop(id);
    try { this.stingerSrc?.stop(); } catch { /* already stopped */ }
    this.stingerSrc?.disconnect();
    this.stingerSrc = null;
  }

  private start(ac: AudioContext, id: MusicTrackId, buf: AudioBuffer): void {
    const src = ac.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const gain = ac.createGain();
    gain.gain.value = 0;
    src.connect(gain).connect(musicBus() ?? ac.destination);
    src.start();
    this.loops.set(id, { src, gain });
  }

  private drop(id: MusicTrackId): void {
    const loop = this.loops.get(id);
    if (!loop) return;
    try { loop.src.stop(); } catch { /* already stopped */ }
    loop.src.disconnect();
    loop.gain.disconnect();
    this.loops.delete(id);
  }
}

/**
 * Plays the stingers among a step's events and returns the events left for the
 * sound effects: without the short cues a stinger replaces (`win`, `over`, `boon`).
 * When it filters, the events are moved into the returned list and `events` is emptied:
 * `playEvents` clears only the list it is given, and a sim's queue left full would ask
 * for the same stinger again on every step.
 */
export function withStingers(music: MusicPlayer, events: unknown[] | undefined, paused: boolean): unknown[] | undefined {
  if (!events?.length) return events;
  let stung = false;
  for (const e of events) if (typeof e === "string" && isMusicStinger(e) && music.stinger(e, paused)) stung = true;
  if (!stung) return events;
  const rest = events.filter((e) => !(typeof e === "string" && SUPERSEDED_BY_STINGER.has(e)));
  events.length = 0;
  return rest;
}
