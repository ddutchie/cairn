/**
 * Onboarding progress dots count only the steps this build shows: the web
 * build has no tools or voice step, so it gets no dots for them.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render } from "@testing-library/react";
import { PROGRESS_STEPS, Shell, progressStepsFor } from "./shared";

type Win = { electron?: Record<string, unknown> };

afterEach(() => {
  delete (window as unknown as Win).electron;
});

function dotCount(container: HTMLElement): number {
  return container.querySelectorAll("div.rounded-full").length;
}

describe("progressStepsFor", () => {
  it("keeps every step on desktop", () => {
    expect(progressStepsFor({ tools: true, voice: true })).toEqual(PROGRESS_STEPS);
  });

  it("drops the tools and voice steps where they're hidden", () => {
    const steps = progressStepsFor({ tools: false, voice: false });
    expect(steps).not.toContain("tools");
    expect(steps).not.toContain("voice");
    expect(steps).toHaveLength(PROGRESS_STEPS.length - 2);
    expect(progressStepsFor({ tools: true, voice: false })).toContain("tools");
  });
});

describe("Shell progress dots", () => {
  it("shows a dot per step on desktop", () => {
    (window as unknown as Win).electron = { tools: {}, voice: {} };
    const { container } = render(<Shell step="ai"><p>step</p></Shell>);
    expect(dotCount(container)).toBe(PROGRESS_STEPS.length);
  });

  it("leaves out the tools and voice dots on the web build", () => {
    const { container } = render(<Shell step="panels"><p>step</p></Shell>);
    expect(dotCount(container)).toBe(PROGRESS_STEPS.length - 2);
  });
});
