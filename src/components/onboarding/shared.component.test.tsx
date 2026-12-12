/**
 * The onboarding progress cairn has a slab per step this build shows: the web
 * build has no tools or voice step, so its cairn has no slabs for them.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { PROGRESS_STEPS, Shell, progressStepsFor } from "./shared";
import { CairnDropContext, landingStep } from "./OnboardingCairn";

type Win = { electron?: Record<string, unknown> };

afterEach(() => {
  delete (window as unknown as Win).electron;
});

const slabsOn = (container: HTMLElement) =>
  [...container.querySelectorAll("[data-slab]")].map((el) => el.getAttribute("data-slab"));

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

describe("Shell progress cairn", () => {
  it("stacks a slab for each step reached, with the current one on top", () => {
    (window as unknown as Win).electron = { tools: {}, voice: {} };
    const { container } = render(<Shell step="ai"><p>step</p></Shell>);
    expect(slabsOn(container)).toEqual(["appearance", "workspace-details", "create-project", "ai"]);
    expect(container.querySelector(".cairn-slab.is-top")?.getAttribute("data-slab")).toBe("ai");
    expect(screen.getByRole("img", { name: `Setup progress: step 4 of ${PROGRESS_STEPS.length}` })).toBeTruthy();
  });

  it("finishes with a full cairn, one slab per step on desktop", () => {
    (window as unknown as Win).electron = { tools: {}, voice: {} };
    const { container } = render(<Shell step="done"><p>step</p></Shell>);
    expect(slabsOn(container)).toEqual(PROGRESS_STEPS);
  });

  it("leaves out the tools and voice slabs on the web build", () => {
    const { container } = render(<Shell step="done"><p>step</p></Shell>);
    expect(slabsOn(container)).toHaveLength(PROGRESS_STEPS.length - 2);
    expect(slabsOn(container)).not.toContain("tools");
    expect(screen.getByRole("img", { name: `Setup progress: step ${PROGRESS_STEPS.length - 2} of ${PROGRESS_STEPS.length - 2}` })).toBeTruthy();
  });

  it("keeps the same size from the first slab to the last, so the page never shifts", () => {
    (window as unknown as Win).electron = { tools: {}, voice: {} };
    const size = (step: "appearance" | "done") => {
      const { container, unmount } = render(<Shell step={step}><p>step</p></Shell>);
      const svg = container.querySelector("[data-testid=onboarding-cairn]");
      const result = [svg?.getAttribute("width"), svg?.getAttribute("height")];
      unmount();
      return result;
    };
    expect(size("appearance")).toEqual(size("done"));
  });

  it("drops the slab in only for the step the wizard says just arrived", () => {
    const landing = (step: "ai", drop: "ai" | "tools" | null) => {
      const { container, unmount } = render(
        <CairnDropContext.Provider value={drop}><Shell step={step}><p>step</p></Shell></CairnDropContext.Provider>,
      );
      const result = container.querySelector(".is-landing")?.getAttribute("data-slab") ?? null;
      unmount();
      return result;
    };
    expect(landing("ai", "ai")).toBe("ai");
    expect(landing("ai", null)).toBeNull();
    expect(landing("ai", "tools")).toBeNull();
  });

  it("shows no cairn on a step without one", () => {
    const { container } = render(<Shell step="welcome"><p>step</p></Shell>);
    expect(container.querySelector("[data-testid=onboarding-cairn]")).toBeNull();
  });
});

describe("landingStep", () => {
  it("drops a slab when the wizard moves forward, even past a step without one", () => {
    expect(landingStep("welcome", "appearance")).toBe("appearance");
    expect(landingStep("choose-folder", "workspace-details")).toBe("workspace-details");
    expect(landingStep("ai", "panels")).toBe("panels");
  });

  it("drops nothing on the way back", () => {
    expect(landingStep("tools", "ai")).toBeNull();
    expect(landingStep("create-project", "choose-folder")).toBeNull();
  });
});
