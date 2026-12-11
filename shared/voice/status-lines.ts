/**
 * Short spoken status lines while a turn runs tools ("Searching your notes"),
 * at most one every few seconds and never the same line twice in a row. Pure.
 */
export class StatusLineThrottle {
  private lastAt = -Infinity;
  private lastText = "";

  constructor(private readonly minIntervalMs = 4000) {}

  /** The line to say now, or null to stay quiet. */
  offer(text: string, now: number): string | null {
    const line = text.replace(/\s+/g, " ").trim().replace(/[.…]+$/, "");
    if (!line) return null;
    if (now - this.lastAt < this.minIntervalMs) return null;
    if (line.toLowerCase() === this.lastText.toLowerCase()) return null;
    this.lastAt = now;
    this.lastText = line;
    return `${line}.`;
  }

  reset(): void {
    this.lastAt = -Infinity;
    this.lastText = "";
  }
}
