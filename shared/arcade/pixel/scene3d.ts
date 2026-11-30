/**
 * Shared 3D render-side tick synchronization utility (`FxTicker`) eliminating
 * duplicate manual `Math.min(4, Math.max(0, t - lastT))` catch-up timers and
 * world/level/loop reset checks across 3D arcade renderers.
 *
 * Pure TypeScript, no DOM/Node APIs.
 */

export class FxTicker {
  private lastT = -1;
  private lastKey: string | number = "";
  private hasKey = false;

  reset(t = -1, key?: string | number): void {
    this.lastT = t;
    if (key !== undefined) {
      this.lastKey = key;
      this.hasKey = true;
    } else {
      this.hasKey = false;
    }
  }

  /**
   * Compute caught-up frame count since the last call. When `key` changes from
   * the previous call (worldVersion, levelIdx, loop), returns `{ steps: 0, reset: true }`
   * and syncs `lastT = t` so pools can clear cleanly.
   */
  tick(t: number, key: string | number = "", maxCatchUp = 4): { steps: number; reset: boolean } {
    if (!this.hasKey || key !== this.lastKey) {
      const firstRun = !this.hasKey;
      this.hasKey = true;
      this.lastKey = key;
      this.lastT = t;
      if (!firstRun || key !== "") return { steps: 0, reset: true };
      return { steps: 1, reset: false };
    }
    const steps = this.lastT < 0 ? 1 : Math.min(maxCatchUp, Math.max(0, t - this.lastT));
    this.lastT = t;
    return { steps, reset: false };
  }
}
