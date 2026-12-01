/**
 * Turns frame gaps into fixed 60 Hz sim steps.
 *
 * A plain accumulator judders when the display also runs near 60 Hz: with a
 * timestamp rounded to 1 ms (iOS) and the remainder sitting near a step
 * boundary, frames alternate between no step and two, although every frame is
 * on time. So times within a little of a half step (one 120 Hz frame) are
 * taken to be exactly that.
 */

export const STEP_MS = 1000 / 60;
const HALF = STEP_MS / 2;
const TOLERANCE_MS = 1.5;

function snap(ms: number): number {
  const near = Math.round(ms / HALF) * HALF;
  return Math.abs(ms - near) < TOLERANCE_MS ? near : ms;
}

export class StepClock {
  private acc = 0;

  /** Add one frame gap and return how many steps to run, at most `max`; time past `max` is dropped. */
  advance(gapMs: number, max: number): number {
    this.acc = snap(this.acc + snap(gapMs));
    // The epsilon absorbs float error in sums of half steps.
    const due = Math.max(0, Math.floor((this.acc + 0.001) / STEP_MS));
    if (due > max) {
      this.acc = 0;
      return max;
    }
    this.acc -= due * STEP_MS;
    return due;
  }

  /** How far into the next step the frame is, for drawing between steps. */
  get alpha(): number {
    return Math.max(0, this.acc / STEP_MS);
  }

  reset(): void {
    this.acc = 0;
  }
}
