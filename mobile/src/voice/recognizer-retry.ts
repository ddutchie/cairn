/**
 * When to restart the speech recognizer during a voice conversation. It ends
 * after every utterance and after long silences, so it's normally restarted at
 * once. When it keeps failing (a broken speech model, no connection), restarting
 * at once spins dozens of times a second: wait between tries, then give up.
 */

/** Failures in a row before voice stops trying. */
export const MAX_RECOGNIZER_FAILURES = 3;

/** Ordinary ways for the recognizer to end. */
const NORMAL = new Set(["no-speech", "aborted", "speech-timeout", "interrupted"]);

export class RecognizerRetry {
  private failures = 0;

  error(code: string): void {
    if (!NORMAL.has(code)) this.failures += 1;
  }

  /** It heard something, or the user started over. */
  reset(): void {
    this.failures = 0;
  }

  /** Milliseconds to wait before restarting, or null to give up. */
  delay(): number | null {
    return this.failures >= MAX_RECOGNIZER_FAILURES ? null : this.failures * 1000;
  }
}
