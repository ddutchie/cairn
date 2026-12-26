/**
 * Picks the picture quality a device can hold, by drawing a busy scene at a few settings and
 * timing the GPU. A browser won't say how fast a device is, and its frame rate won't either: the
 * screen caps it, and a phone saving power halves it.
 */
import { gpuSync } from "./pixel/canvas-backend";
import type { ArcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";

export type Look = Pick<ArcadeFx, "quality" | "crisp" | "res3d" | "upscale" | "taa">;

/** From the cheapest to the richest. */
export const LOOKS: readonly Look[] = [
  { quality: "low", crisp: 0, res3d: "game", upscale: false, taa: true },
  { quality: "low", crisp: 2, res3d: "full", upscale: true, taa: true },
  { quality: "balanced", crisp: 3, res3d: "full", upscale: true, taa: true },
  { quality: "high", crisp: 3, res3d: "full", upscale: true, taa: true },
  { quality: "high", crisp: 4, res3d: "full", upscale: true, taa: true },
];
/** In the middle: one or two more timings settle it either way. */
const FIRST = 2;
/** This many times over the budget, only the cheapest look is worth trying. */
const HOPELESS = 10;

/** Milliseconds a frame may take. 60 a second leaves 16.7, less what the game itself needs, a worse scene, and a phone's heat. */
export const BUDGET_MS = { touch: 8, desktop: 9 } as const;
/** Slower than this in play, and it is the picture that holds the game up. */
export const TOO_SLOW_MS = 13;

export const lookOf = ({ quality, crisp, res3d, upscale, taa }: Look): Look => ({ quality, crisp, res3d, upscale, taa });
export const sameLook = (a: Look, b: Look): boolean =>
  a.quality === b.quality && a.crisp === b.crisp && a.res3d === b.res3d && a.upscale === b.upscale && a.taa === b.taa;

/** The richest of `count` looks whose cost is within `budget`. The cheapest only where the next can't keep up at all: it is a plain sight. Null when nothing could be timed. */
export async function richest(count: number, first: number, budget: number, cost: (look: number) => Promise<number | null>): Promise<number | null> {
  const start = await cost(first);
  if (start === null) return null;
  if (start > budget) {
    // A look one step down won't be a tenth of it.
    if (start > budget * HOPELESS) return 0;
    for (let look = first - 1; look > 0; look--) {
      const ms = await cost(look);
      if (ms !== null && ms <= (look === 1 ? Math.max(budget, TOO_SLOW_MS) : budget)) return look;
    }
    return 0;
  }
  let best = first;
  while (best + 1 < count) {
    const ms = await cost(best + 1);
    if (ms === null || ms > budget) break;
    best++;
  }
  return best;
}

/** Milliseconds for one frame, the GPU's work included; null without a 3D context. The quickest of a few: a shader still being built or another app only ever adds. */
export function frameCost(draw: () => void, atLeastMs: number): number | null {
  if (!gpuSync()) return null;
  const start = performance.now();
  let from = start, best = Infinity;
  // Twice at the least, or a single hiccup would be all there is to go by.
  for (let timed = 0; timed < 2 || from - start < atLeastMs; timed++) {
    // Safari's clock steps by whole milliseconds, so time a few frames as one.
    for (let i = 0; i < 4; i++) draw();
    gpuSync();
    const now = performance.now();
    best = Math.min(best, (now - from) / 4);
    from = now;
  }
  return best;
}

const SETTLE_FRAMES = 8, TIMED_MS = 90;
/** A frame this slow time after time, and there is no real GPU. A phone building its shaders is over it sooner. */
const HOPELESS_MS = 2500;
const breathe = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/** Which of `LOOKS` this device can hold, or null when it can't tell in `patienceMs`. */
export function fitLook(draw: () => void, budget: number, wear: (look: Look) => void, onTimed?: (look: number, ms: number | null) => void, patienceMs = 6000): Promise<number | null> {
  let until = 0;
  return richest(LOOKS.length, FIRST, budget, async look => {
    if (until && performance.now() > until) return null;
    wear(LOOKS[look]);
    // The first frames build shaders and history, which play never pays for again.
    draw();
    if (!gpuSync()) return null;
    until ||= performance.now() + patienceMs;
    await breathe();
    const since = performance.now();
    let alone = Infinity;
    for (let from = since; alone > budget * HOPELESS && from - since < HOPELESS_MS; from = performance.now()) {
      draw();
      gpuSync();
      alone = performance.now() - from;
      await breathe();
    }
    const hopeless = alone > budget * HOPELESS;
    if (!hopeless) {
      for (let i = 0; i < SETTLE_FRAMES; i++) draw();
      gpuSync();
      await breathe();
    }
    const ms = hopeless ? alone : frameCost(draw, TIMED_MS);
    onTimed?.(look, ms);
    await breathe();
    return ms;
  });
}

/** Watches play for a look that has become too much, as when a phone warms up. */
export class SlowWatch {
  private slow = 0;
  private seen = 0;
  private rest = 0;

  /** `gap` is the time since the last frame. True when it is worth timing the picture. */
  frame(gap: number): boolean {
    if (this.rest > 0) { this.rest -= gap; return false; }
    this.seen++;
    // Under 50 a second. One long stall is loading, not a slow picture.
    if (gap > 20) this.slow++;
    if (this.seen < 180) return false;
    const struggling = this.slow > 90;
    this.seen = this.slow = 0;
    // A picture that proves cheap is held back by something else: ask again in a while.
    this.rest = struggling ? 30_000 : 0;
    return struggling;
  }
}
