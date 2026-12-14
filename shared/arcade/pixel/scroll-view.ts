/**
 * A scrollable column's state, with no drawing: how far it has scrolled, a
 * slow auto-scroll, finger drags with a little momentum, and auto-scroll taking
 * over again a while after the finger lets go. Runs on sim ticks, so it moves
 * the same at any frame rate. The caller sizes it each frame (`setSize`) and
 * draws `offset` pixels down the content, inside a clip.
 */
export interface ScrollViewOptions {
  /** Auto-scroll speed in pixels per tick (0 for none). */
  autoSpeed: number;
  /** Ticks auto-scroll waits at the top before it starts, so the first lines can be read. */
  startHold: number;
  /** Ticks after a drag before auto-scroll takes over again. */
  resumeAfter: number;
}

/** How much momentum is kept per tick after a flick. */
const FRICTION = 0.88;
/** A finger held still this many ticks before lifting lets go without a flick. */
const RELEASE_STILL = 3;

export class ScrollView {
  /** Pixels scrolled down from the top, 0..max. */
  offset = 0;
  private velocity = 0;
  private content = 0;
  private view = 0;
  private dragging = false;
  private lastY = 0;
  private moved = 0;
  private hold: number;
  private idle = 0;
  /** Ticks the finger has held still during a drag; a held finger lets go with no flick. */
  private still = 0;

  constructor(readonly options: ScrollViewOptions) {
    this.hold = options.startHold;
  }

  /** The content's height and the window's, in pixels. */
  setSize(content: number, view: number): void {
    this.content = content;
    this.view = view;
    this.clamp();
  }

  /** Furthest it can scroll. */
  get max(): number {
    return Math.max(0, this.content - this.view);
  }

  /** Whether there is more than fits. */
  get scrollable(): boolean {
    return this.max > 0;
  }

  get isDragging(): boolean {
    return this.dragging;
  }

  /** Back to the top, with the start hold again. */
  reset(): void {
    this.offset = 0;
    this.velocity = 0;
    this.dragging = false;
    this.hold = this.options.startHold;
    this.idle = 0;
  }

  /** One tick. `auto` false (Reduce Motion) keeps auto-scroll off; drags still work. */
  step(auto = true): void {
    if (this.dragging) {
      this.still++;
      return;
    }
    if (this.velocity !== 0) {
      this.offset += this.velocity;
      this.velocity *= FRICTION;
      if (Math.abs(this.velocity) < 0.05) this.velocity = 0;
    } else if (this.idle > 0) {
      this.idle--;
    } else if (auto && this.options.autoSpeed > 0) {
      if (this.hold > 0) this.hold--;
      else this.offset += this.options.autoSpeed;
    }
    this.clamp();
  }

  /** A finger comes down at screen `y`. */
  grab(y: number): void {
    this.dragging = true;
    this.lastY = y;
    this.velocity = 0;
    this.moved = 0;
    this.still = 0;
  }

  /** The finger moves to `y`: the content follows it. */
  drag(y: number): void {
    if (!this.dragging) return;
    const d = this.lastY - y;
    this.offset += d;
    this.velocity = d;
    this.moved += Math.abs(d);
    this.lastY = y;
    if (d !== 0) this.still = 0;
    this.clamp();
  }

  /** The finger lifts. Returns how far it moved in all, so a caller can tell a tap from a drag. */
  release(): number {
    if (!this.dragging) return 0;
    this.dragging = false;
    if (this.still > RELEASE_STILL) this.velocity = 0;
    this.idle = this.options.resumeAfter;
    this.hold = 0;
    return this.moved;
  }

  /** Scroll directly by `delta` pixels (stick, D-pad, or arrow keys), pausing auto-scroll briefly. */
  scrollBy(delta: number): void {
    if (delta === 0) return;
    this.offset += delta;
    this.velocity = 0;
    this.idle = this.options.resumeAfter;
    this.hold = 0;
    this.clamp();
  }

  /** The drag is cut off (pointer cancelled, screen resized): it stops where it is, with no flick. */
  cancel(): void {
    if (!this.dragging) return;
    this.dragging = false;
    this.velocity = 0;
    this.idle = this.options.resumeAfter;
    this.hold = 0;
  }

  private clamp(): void {
    const max = this.max;
    if (this.offset < 0 || this.offset > max) {
      this.offset = Math.min(max, Math.max(0, this.offset));
      this.velocity = 0;
    }
  }
}
