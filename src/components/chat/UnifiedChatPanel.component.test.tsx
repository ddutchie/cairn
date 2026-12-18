/**
 * The pixel chat theme is one attribute on the panel: set while The Workspace
 * is open, absent otherwise. The look itself is CSS (`[data-pixel]`).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render } from "@testing-library/react";
import { useCairnStore } from "@/store";
import { UnifiedChatPanel } from "./UnifiedChatPanel";

vi.mock("@/components/agent/SessionPane", () => ({ SessionPane: () => null }));
vi.mock("./PreviewPane", () => ({ PreviewPane: () => null }));

afterEach(() => act(() => useCairnStore.getState().setOfficeOpen(false)));

describe("UnifiedChatPanel pixel theme", () => {
  it("carries data-pixel only while the office is open", () => {
    const { container } = render(<UnifiedChatPanel />);
    const panel = container.querySelector("aside")!;
    expect(panel).not.toHaveAttribute("data-pixel");
    act(() => useCairnStore.getState().setOfficeOpen(true));
    expect(panel).toHaveAttribute("data-pixel", "office");
    act(() => useCairnStore.getState().setOfficeOpen(false));
    expect(panel).not.toHaveAttribute("data-pixel");
  });
});

describe("UnifiedChatPanel over the Agent view", () => {
  afterEach(() => act(() => useCairnStore.setState({ activeView: "overview", chatOpen: false, sessionPresentation: "drawer" })));

  it("takes the agent column's place as the sidebar's Chat side, with no resize handle of its own", () => {
    act(() => useCairnStore.setState({ activeView: "agent", chatOpen: true, sessionPresentation: "drawer" }));
    const { container } = render(<UnifiedChatPanel />);
    const panel = container.querySelector("aside")!;
    expect(panel).toHaveAttribute("data-over-agent");
    expect(panel.style.left).toContain("--agent-pane-w");
    expect(panel.style.width).toContain("--agent-pane-w");
    // The agent column's divider resizes both sides.
    expect(panel.querySelector(".cursor-col-resize")).toBeNull();
    // A tab, not a modal: Esc leaves the chat open.
    const inside = document.createElement("button");
    panel.appendChild(inside);
    fireEvent.keyDown(inside, { key: "Escape" });
    expect(useCairnStore.getState().chatOpen).toBe(true);
  });

  it("stays an ordinary drawer on other views", () => {
    act(() => useCairnStore.setState({ activeView: "board", chatOpen: true, sessionPresentation: "drawer" }));
    const { container } = render(<UnifiedChatPanel />);
    const panel = container.querySelector("aside")!;
    expect(panel).not.toHaveAttribute("data-over-agent");
    fireEvent.keyDown(panel, { key: "Escape" });
    expect(useCairnStore.getState().chatOpen).toBe(true);
  });
});
