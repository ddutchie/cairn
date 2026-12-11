import { describe, expect, it } from "vitest";

import { activityProps, pausedLine } from "./activity-content";

const base = { phase: "listening" as const, muted: false, turnRunning: false, steps: 0, stepLine: null };

describe("activityProps", () => {
  it("listens with a hint while nothing runs", () => {
    expect(activityProps(base)).toEqual({ status: "Listening", detail: "Say what you need.", muted: false, ended: false });
  });

  it("names the current step while a task runs", () => {
    const p = activityProps({ ...base, phase: "thinking", turnRunning: true, steps: 2, stepLine: "Searched notes for invoices" });
    expect(p.status).toBe("Working");
    expect(p.detail).toBe("Step 3. Searched notes for invoices");
  });

  it("shows muted over the phase", () => {
    const p = activityProps({ ...base, phase: "speaking", muted: true });
    expect(p.status).toBe("Muted");
    expect(p.muted).toBe(true);
  });

  it("clips a long step", () => {
    const p = activityProps({ ...base, turnRunning: true, stepLine: "Updated note ".concat("word ".repeat(30)) });
    expect(p.detail.length).toBeLessThanOrEqual(70);
    expect(p.detail.endsWith("…")).toBe(true);
  });

  it("says where a task ended by End stands", () => {
    expect(activityProps({ ...base, turnRunning: true, steps: 3, stepLine: "x", pause: "ended" })).toEqual({
      status: "Paused",
      detail: "Paused at step 3. Open Cairn to continue.",
      muted: false,
      ended: true,
    });
    expect(activityProps({ ...base, pause: "ended" }).status).toBe("Voice ended");
  });

  it("says the step is still finishing right after End, not paused", () => {
    expect(activityProps({ ...base, turnRunning: true, steps: 3, stepLine: "x", pause: "ended", finishing: true })).toEqual({
      status: "Voice ended",
      detail: "Finishing step 4.",
      muted: false,
      ended: true,
    });
    // Once the task has finished, finishing no longer applies.
    expect(activityProps({ ...base, pause: "ended", finishing: true }).detail).toBe("Open Cairn to talk again.");
  });

  it("says a phone call paused it", () => {
    expect(activityProps({ ...base, turnRunning: true, steps: 1, stepLine: "x", pause: "call" }).status).toBe("Paused by your call");
  });
});

describe("pausedLine", () => {
  it("leaves out the step before the first one", () => {
    expect(pausedLine(0)).toBe("Paused. Open Cairn to continue.");
  });
});
