/**
 * Records the frames that arrived late, with what the host was doing around
 * them, so a stutter seen on a device can be copied out as text. The
 * performance overlay owns the recorder; each host measures its own frame loop
 * and passes a `FrameWork` per presented frame.
 */

import { STEP_MS } from "./step-clock";

/** A gap between frames longer than this is a hitch (the overlay's red cross). */
export const HITCH_MS = STEP_MS * 1.2;
/** Hitches kept for the report; older ones are only counted. */
const KEEP = 50;
/** A hitch this soon after a finger goes down counts as following it. */
const TOUCH_WINDOW_MS = 500;

/** Touch events handled since the previous frame, and the time spent in them. */
export interface InputSample {
  starts: number;
  moves: number;
  ends: number;
  ms: number;
  /** A finger was still down when the frame ran. */
  held: boolean;
}

export interface FrameWork {
  /** CPU ms spent stepping the sim, and how many steps ran. */
  step: number;
  steps: number;
  /** CPU ms spent drawing, including the WebGL calls. */
  draw: number;
  /** CPU ms for the whole frame callback (step, draw and the rest). */
  tick: number;
  /** Ms between the frame's timestamp and its callback starting. */
  late: number;
  /** Triangle data sent to the GPU, where the host knows it. */
  kb: number;
  input: InputSample;
  /** What happened on this frame (terrain rebuilt, cave entered, sounds…). */
  tags: string[];
  /** Where the game was: state, phase, foes, triangles. */
  context: string;
}

/** What the overlay itself observed since the previous frame. */
export interface FrameWatch {
  panelOpen: boolean;
  /** Longest wait between ticks of the 4 ms timer, or null while it is off. */
  timerMs: number | null;
}

interface Hitch {
  n: number;
  at: number;
  gap: number;
  /** The frame before the gap, whose work could have caused it. */
  before: FrameWork;
  /** The late frame: its input and start delay belong to the gap. */
  after: FrameWork;
  watch: FrameWatch;
}

const ms = (v: number) => v.toFixed(1);

function describeInput({ starts, moves, ends, ms: spent, held }: InputSample): string {
  const events = [starts && `down ${starts}`, moves && `move ${moves}`, ends && `up ${ends}`].filter(Boolean).join(" ");
  if (!events) return held ? "finger held" : "no touch";
  return `${events} (${ms(spent)}ms)${held ? ", finger held" : ""}`;
}

export class HitchRecorder {
  /** Every hitch since the last `clear()`, including those no longer kept. */
  count = 0;
  private frames = 0;
  private kept: Hitch[] = [];
  private last: { now: number; work: FrameWork } | null = null;
  private played = 0;
  /** On-time frames that ran no step, one, or more: as stepped, and as a plain accumulator would have. */
  private stepped = [0, 0, 0];
  private plain = [0, 0, 0];
  private plainAcc = 0;
  private heldFrames = 0;
  private heldHitches = 0;
  private panelFrames = 0;
  private touches = 0;
  private touchesHit = 0;
  /** When fingers went down that no hitch has followed yet. */
  private waiting: number[] = [];

  /**
   * Record one presented frame. A late frame was held up by the one before it,
   * so a hitch carries that frame's work as well as its own.
   */
  frame(now: number, work: FrameWork, watch: FrameWatch): void {
    const last = this.last;
    this.last = { now, work };
    if (!last) return;
    const gap = now - last.now;
    if (gap <= 0) return;
    this.frames++;
    this.played += gap;
    const { held, starts } = work.input;
    if (held) this.heldFrames++;
    if (watch.panelOpen) this.panelFrames++;
    this.touches += starts;
    for (let i = 0; i < starts; i++) this.waiting.push(this.played);
    while (this.waiting.length && this.played - gap - this.waiting[0] > TOUCH_WINDOW_MS) this.waiting.shift();
    this.plainAcc += Math.min(100, gap);
    const plainSteps = Math.floor(this.plainAcc / STEP_MS);
    this.plainAcc -= plainSteps * STEP_MS;
    if (gap <= HITCH_MS) {
      this.stepped[Math.min(2, work.steps)]++;
      this.plain[Math.min(2, plainSteps)]++;
      return;
    }
    if (held) this.heldHitches++;
    this.touchesHit += this.waiting.length;
    this.waiting = [];
    this.kept.push({ n: ++this.count, at: this.played, gap, before: last.work, after: work, watch });
    if (this.kept.length > KEEP) this.kept.shift();
  }

  /** Forget the previous frame, so a pause is not counted as a hitch. */
  reset(): void {
    this.last = null;
    this.plainAcc = 0;
    this.waiting = [];
  }

  clear(): void {
    this.count = this.frames = this.played = 0;
    this.heldFrames = this.heldHitches = this.panelFrames = this.touches = this.touchesHit = 0;
    this.kept = [];
    this.stepped = [0, 0, 0];
    this.plain = [0, 0, 0];
    this.reset();
  }

  /** Plain text for pasting; `header` describes the device and settings. */
  report(header: string[]): string {
    const lines = this.kept.map(({ n, at, gap, before: b, after: a, watch }) => {
      const rest = Math.max(0, b.tick - b.step - b.draw);
      const outside = Math.max(0, gap - b.tick);
      return [
        `#${n} t=${ms(at / 1000)}s gap=${ms(gap)}`,
        `step ${ms(b.step)} (x${b.steps}) draw ${ms(b.draw)} rest ${ms(rest)} outside ${ms(outside)}`,
        `late ${ms(a.late)}${watch.timerMs === null ? "" : ` timer ${ms(watch.timerMs)}`} gpu-data ${Math.round(b.kb)}KB`,
        describeInput(a.input) + (watch.panelOpen ? ", panel open" : ""),
        b.tags.join(", ") || "-",
        `next: ${a.tags.join(", ") || "-"}`,
        a.context,
      ].join(" | ");
    });
    const percent = (n: number) => `${this.frames ? Math.round((100 * n) / this.frames) : 0}%`;
    const spread = ([none, one, more]: number[]) => `none ${none}, one ${one}, two+ ${more}`;
    return [
      ...header,
      `${this.count} hitches (gap > ${ms(HITCH_MS)}ms) in ${this.frames} frames, ${ms(this.played / 1000)}s played${this.count > this.kept.length ? `; last ${this.kept.length} shown` : ""}`,
      `finger down on ${percent(this.heldFrames)} of frames and ${this.heldHitches} of ${this.count} hitches; ${this.touches} touches began, ${this.touchesHit} followed by a hitch within ${TOUCH_WINDOW_MS / 1000}s`,
      `panel open on ${percent(this.panelFrames)} of frames`,
      `sim steps on on-time frames: ${spread(this.stepped)} (plain accumulator: ${spread(this.plain)})`,
      "ms; step/draw/rest/tags are the frame before the gap, late/touch/next the frame that arrived late; outside = gap minus the measured step+draw+rest, so it includes the wait for the callback; timer = longest wait for a 4ms timer (near the gap: page busy; small: page idle)",
      ...lines,
    ].join("\n");
  }
}

/** What the probe reads from a sim and its renderer; every field is optional. */
interface ProbeSim {
  state?: unknown;
  phase?: unknown;
  cave?: unknown;
  enemies?: { length: number };
  events?: readonly unknown[];
  soundCues?: readonly { event: string }[];
}
interface ProbeRenderer {
  fb?: { gpuStatic?: { version: number } | null };
  caveChunks?: { bakes: number };
}

export interface FrameProbe {
  /** Call after each sim step, before the host empties `sim.events` and `sim.soundCues`. */
  stepped(): void;
  /** Run a touch handler, timing it. `held`: a finger is still down afterwards. */
  input(kind: "down" | "move" | "up", held: boolean, handle: () => void): void;
  /** Call after drawing: the touches, tags and context for this frame. */
  read(tris: number): Pick<FrameWork, "input" | "tags" | "context">;
}

/** Watches a game for the events likely to make a frame slow. */
export function createFrameProbe(sim: object, renderer: object, clock: () => number = () => performance.now()): FrameProbe {
  const s = sim as ProbeSim;
  const r = renderer as ProbeRenderer;
  let cave = !!s.cave;
  let terrain = r.fb?.gpuStatic?.version;
  let bakes = r.caveChunks?.bakes ?? 0;
  const heard = new Set<string>();
  let touch: InputSample = { starts: 0, moves: 0, ends: 0, ms: 0, held: false };
  const stepped = () => {
    for (const e of s.events ?? []) if (typeof e === "string") heard.add(e);
    for (const cue of s.soundCues ?? []) heard.add(cue.event);
  };
  return {
    stepped,
    input(kind, held, handle) {
      const start = clock();
      handle();
      touch.ms += clock() - start;
      touch[kind === "down" ? "starts" : kind === "move" ? "moves" : "ends"]++;
      touch.held = held;
      // A tap can raise events that the next step clears.
      stepped();
    },
    read(tris) {
      const tags: string[] = [];
      if (!!s.cave !== cave) {
        cave = !!s.cave;
        tags.push(cave ? "cave-enter" : "cave-leave");
      }
      const version = r.fb?.gpuStatic?.version;
      if (version !== undefined && version !== terrain) {
        terrain = version;
        tags.push("terrain-rebuild");
      }
      const baked = r.caveChunks?.bakes ?? 0;
      if (baked > bakes) tags.push(`cave-chunks x${baked - bakes}`);
      bakes = baked;
      if (heard.size) tags.push(`events: ${[...heard].join(" ")}`);
      heard.clear();
      const context = [
        typeof s.state === "string" ? s.state : null,
        s.cave ? "cave" : typeof s.phase === "string" ? s.phase : null,
        s.enemies ? `${s.enemies.length} foes` : null,
        `${tris} tris`,
      ].filter(Boolean).join(", ");
      const input = touch;
      touch = { starts: 0, moves: 0, ends: 0, ms: 0, held: input.held };
      return { input, tags, context };
    },
  };
}
