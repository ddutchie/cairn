import { describe, expect, it } from "vitest";

import { MAX_RECOGNIZER_FAILURES, RecognizerRetry } from "./recognizer-retry";

describe("RecognizerRetry", () => {
  it("restarts at once after silence or an abort", () => {
    const retry = new RecognizerRetry();
    for (const code of ["no-speech", "aborted", "speech-timeout", "interrupted", "no-speech"]) retry.error(code);
    expect(retry.delay()).toBe(0);
  });

  it("waits longer after each failure, then gives up", () => {
    const retry = new RecognizerRetry();
    retry.error("audio-capture");
    expect(retry.delay()).toBe(1000);
    for (let i = 1; i < MAX_RECOGNIZER_FAILURES; i++) retry.error("network");
    expect(retry.delay()).toBeNull();
  });

  it("starts over once something is heard", () => {
    const retry = new RecognizerRetry();
    retry.error("network");
    retry.reset();
    expect(retry.delay()).toBe(0);
  });
});
