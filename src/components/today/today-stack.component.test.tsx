/**
 * The Today stack and its icon-size mark are drawn as isometric slabs
 * (IsoStack): lanes bottom-up with focus on top, clickable when the header
 * picks a lane, a dot for an unseen brief.
 */
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CairnStack, MiniStack } from "./today-stack";

const slabs = (container: HTMLElement) =>
  [...container.querySelectorAll("[data-slab]")].map((el) => el.getAttribute("data-slab"));

describe("CairnStack", () => {
  it("stacks the lanes bottom-up with focus on top", () => {
    const { container } = render(<CairnStack counts={{ need: 1, prep: 2, fyi: 3 }} />);
    expect(slabs(container)).toEqual(["fyi", "prep", "need", "focus"]);
    expect(container.querySelector(".cairn-slab.is-top")?.getAttribute("data-slab")).toBe("focus");
  });

  it("makes a lane's slab thicker the more items it has", () => {
    const height = (fyi: number) => Number(render(<CairnStack counts={{ need: 0, prep: 0, fyi }} />).container.querySelector("svg")?.getAttribute("height"));
    expect(height(5)).toBeGreaterThan(height(0));
  });

  it("picks the lane whose slab is clicked", () => {
    const onPick = vi.fn();
    const { container } = render(<CairnStack counts={{ need: 1, prep: 1, fyi: 1 }} onPick={onPick} />);
    fireEvent.click(container.querySelector("[data-slab=prep]")!);
    expect(onPick).toHaveBeenCalledWith("prep");
  });

  it("carries the busy and drop motion classes", () => {
    const { container } = render(<CairnStack counts={{ need: 0, prep: 0, fyi: 0 }} busy drop />);
    expect(container.querySelector("svg")?.getAttribute("class")).toMatch(/cairn-stack.*is-busy.*is-drop/);
  });
});

describe("MiniStack", () => {
  it("draws three slabs at about the asked size", () => {
    const { container } = render(<MiniStack size={16} />);
    expect(slabs(container)).toEqual(["fyi", "prep", "focus"]);
    const svg = container.querySelector("svg")!;
    expect(Number(svg.getAttribute("width"))).toBeCloseTo(16, 0);
    expect(Number(svg.getAttribute("height"))).toBeLessThanOrEqual(18);
  });

  it("is decorative unless labelled", () => {
    const { container, unmount } = render(<MiniStack />);
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    unmount();
    render(<MiniStack label="Today, built-in" />);
    expect(screen.getByRole("img", { name: "Today, built-in" })).toBeTruthy();
  });

  it("shows a dot for an unseen brief", () => {
    expect(render(<MiniStack dot />).container.querySelector("circle")).toBeTruthy();
    expect(render(<MiniStack />).container.querySelector("circle")).toBeNull();
  });
});
