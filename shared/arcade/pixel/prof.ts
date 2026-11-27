/**
 * Central performance profiler for the arcade engine (see docs/arcade-play.md).
 *
 * Two data sources, both free when off:
 *
 * - Counters: the engine calls `prof.add("tri")` at hot call sites
 *   (`Framebuffer3D`, `PostFx`). One branch when no profiler is attached.
 *   Known counters: `tri`, `grid`, `mesh`, `meshtri`, `box`, `shadow` (fans),
 *   `lit` (all `litAt` evals), `trlit` (per-tri evals inside `drawTri`),
 *   `post`, `bloom`.
 * - Spans: renderers bracket sections (`prof.begin("terrain")` … `prof.end("terrain")`)
 *   to attribute milliseconds. Section granularity only — never per-tri.
 *
 * `frame()` marks a drawn-frame boundary; `sample()` returns per-frame
 * averages since the previous sample. The stress bench (`arcade:stress`)
 * and the harness overlay (`&prof=1`) both read from here, so a future
 * in-game overlay can too.
 */
export interface ProfSample {
  frames: number;
  /** Average count per frame, e.g. `{ tri: 7132, lit: 3794 }`. */
  counts: Record<string, number>;
  /** Average milliseconds per frame per span, e.g. `{ terrain: 8.3 }`. */
  spans: Record<string, number>;
}

export class Profiler {
  enabled = false;
  /** Cumulative counters (never reset; `sample()` diffs). */
  readonly counts: Record<string, number> = {};
  private spansTotal: Record<string, number> = {};
  private spanOpen: Record<string, number> = {};
  private frames = 0;
  private lastCounts: Record<string, number> = {};
  private lastSpans: Record<string, number> = {};
  private lastFrames = 0;
  private last: ProfSample = { frames: 0, counts: {}, spans: {} };

  /** Engine hot-path hook: count one call-site event. */
  add(name: string, n = 1): void {
    this.counts[name] = (this.counts[name] ?? 0) + n;
  }

  /** Renderer section start. Calls must nest properly; unpaired `end` is ignored. */
  begin(name: string): void {
    this.spanOpen[name] = performance.now();
  }

  /** Renderer section end; the elapsed time accumulates under `name`. */
  end(name: string): void {
    const t0 = this.spanOpen[name];
    if (t0 === undefined) return;
    delete this.spanOpen[name];
    this.spansTotal[name] = (this.spansTotal[name] ?? 0) + (performance.now() - t0);
  }

  /** Mark one drawn frame (bench loop and harness tick call this). */
  frame(): void {
    this.frames++;
  }

  /**
   * Per-frame averages since the previous `sample()`. Renderers keep drawing
   * into the cumulative totals; only the baseline moves.
   */
  sample(): ProfSample {
    const f = Math.max(1, this.frames - this.lastFrames);
    const counts: Record<string, number> = {};
    for (const k of Object.keys(this.counts)) {
      counts[k] = ((this.counts[k] ?? 0) - (this.lastCounts[k] ?? 0)) / f;
    }
    const spans: Record<string, number> = {};
    for (const k of Object.keys(this.spansTotal)) {
      spans[k] = ((this.spansTotal[k] ?? 0) - (this.lastSpans[k] ?? 0)) / f;
    }
    this.lastCounts = { ...this.counts };
    this.lastSpans = { ...this.spansTotal };
    this.lastFrames = this.frames;
    this.last = { frames: this.frames, counts, spans };
    return this.last;
  }

  /** One-line summary for the harness overlay (from the last `sample()`). */
  text(): string {
    const { counts, spans } = this.last;
    const tri = counts.tri ?? 0;
    const lit = counts.lit ?? 0;
    const top = Object.entries(spans)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k, v]) => `${k} ${v.toFixed(1)}`)
      .join(" ");
    return `tri ${tri.toFixed(0)} lit ${lit.toFixed(0)}${top ? ` · ${top}` : ""}`;
  }
}
