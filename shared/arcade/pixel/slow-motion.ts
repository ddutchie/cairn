/**
 * Slow motion on a fixed-tick sim: a time scale that dips, holds, then eases
 * back to full speed. The sim still ticks at its own rate; `tick()` says which
 * real ticks run gameplay (a running total of the scale, so 0.4 runs two ticks
 * in five, evenly). Effects drawn between gameplay ticks (debris, flashes) step
 * by `scale` each real tick instead, so they drift smoothly rather than jump.
 */
export class SlowMotion {
  private left = 0;
  private len = 0;
  private floor = 1;
  private hold = 0;
  private acc = 0;
  /** Where the moment happened, for a camera to push in on (null when it has none). */
  focus: { x: number; y: number; z: number } | null = null;

  /**
   * Slow down for `ticks` real ticks: at `floor` speed for the first `hold`
   * share, then easing back to 1. A stronger or longer one already running wins.
   */
  start(ticks: number, floor: number, hold = 0.4, focus: { x: number; y: number; z: number } | null = null): void {
    if (this.left > 0 && floor >= this.floor && ticks <= this.left) return;
    this.len = this.left = Math.max(1, ticks);
    this.floor = Math.min(1, Math.max(0.05, floor));
    this.hold = Math.min(0.95, Math.max(0, hold));
    this.focus = focus;
  }

  get active(): boolean {
    return this.left > 0;
  }

  /** How far into the slow moment (0..1), for a camera or grade to follow; 0 when not slowed. */
  get progress(): number {
    return this.left > 0 ? 1 - this.left / this.len : 0;
  }

  /**
   * How far a camera should push in (0..1): quickly in as the moment starts,
   * held, then eased back out over its second half. 0 with no `focus`.
   */
  get push(): number {
    if (!this.focus) return 0;
    const p = this.progress;
    return Math.min(1, p / 0.12) * (p < 0.5 ? 1 : 1 - ((p - 0.5) / 0.5) ** 2);
  }

  /** The time scale this tick: 1 is full speed. */
  get scale(): number {
    if (this.left <= 0) return 1;
    const u = 1 - this.left / this.len;
    if (u < this.hold) return this.floor;
    const k = (u - this.hold) / (1 - this.hold);
    return this.floor + (1 - this.floor) * k * k * (3 - 2 * k);
  }

  /** One real tick. Returns whether gameplay runs on it. */
  tick(): boolean {
    if (this.left <= 0) return true;
    this.acc += this.scale;
    if (--this.left <= 0) {
      this.focus = null;
      this.acc = 0;
      return true;
    }
    if (this.acc < 1) return false;
    this.acc -= 1;
    return true;
  }

  reset(): void {
    this.left = this.len = this.acc = 0;
    this.floor = 1;
    this.focus = null;
  }
}
