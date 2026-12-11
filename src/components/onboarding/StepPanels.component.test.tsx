/**
 * Onboarding "Choose your views" step: the switches write the same hidden-views
 * setting as Settings → Sidebar & views.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useCairnStore } from "@/store";
import { FIRST_RUN_HIDDEN_VIEWS, type ToggleableView } from "@/store/slices/ui";
import { VIEW_OPTIONS } from "@/components/settings/ViewVisibilitySettings";
import { StepPanels } from "./StepPanels";

beforeEach(() => {
  useCairnStore.setState({ hiddenViews: new Set<ToggleableView>(FIRST_RUN_HIDDEN_VIEWS) });
});

describe("StepPanels", () => {
  it("lists every view that can be hidden", () => {
    render(<StepPanels onNext={vi.fn()} />);
    for (const { label } of VIEW_OPTIONS) {
      expect(screen.getByRole("switch", { name: `Show ${label}` })).toBeInTheDocument();
    }
  });

  it("hides a view when its switch is turned off, and shows it again", () => {
    render(<StepPanels onNext={vi.fn()} />);
    const board = screen.getByRole("switch", { name: "Show Board" });
    expect(board).toHaveAttribute("aria-checked", "true");

    fireEvent.click(board);
    expect(useCairnStore.getState().hiddenViews.has("board")).toBe(true);
    expect(screen.getByRole("switch", { name: "Show Board" })).toHaveAttribute("aria-checked", "false");

    fireEvent.click(screen.getByRole("switch", { name: "Show Board" }));
    expect(useCairnStore.getState().hiddenViews.has("board")).toBe(false);
  });

  it("moves on with Continue", () => {
    const onNext = vi.fn();
    const onBack = vi.fn();
    render(<StepPanels onNext={onNext} onBack={onBack} />);
    fireEvent.click(screen.getByRole("button", { name: /Continue/ }));
    fireEvent.click(screen.getByRole("button", { name: /Back/ }));
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
