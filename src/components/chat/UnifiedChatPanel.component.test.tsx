/**
 * The pixel chat theme is one attribute on the panel: set while The Workspace
 * is open, absent otherwise. The look itself is CSS (`[data-pixel]`).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render } from "@testing-library/react";
import { useCairnStore } from "@/store";
import { UnifiedChatPanel } from "./UnifiedChatPanel";

vi.mock("@/components/agent/SessionPane", () => ({ SessionPane: () => null }));
vi.mock("@/components/agent/AgentSessionHost", () => ({ AgentSessionHost: () => <textarea data-testid="agent-draft" /> }));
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

describe("global conversation rail", () => {
  afterEach(() => act(() => useCairnStore.setState({ activeView: "overview", railOpen: false, railSide: "chat", sessionPresentation: "drawer" })));

  it("uses one divider and keeps the agent draft mounted across sides and views", () => {
    act(() => useCairnStore.getState().showRail("agent"));
    const { container, getByTestId } = render(<UnifiedChatPanel />);
    const panel = container.querySelector("aside")!;
    const draft = getByTestId("agent-draft");
    fireEvent.change(draft, { target: { value: "draft" } });
    for (const view of ["board", "notes", "agent"] as const) {
      act(() => useCairnStore.getState().setView(view));
      expect(panel).toHaveAttribute("data-rail-side", "agent");
      expect(panel.querySelectorAll(".cursor-col-resize")).toHaveLength(1);
    }
    act(() => useCairnStore.getState().toggleChat());
    expect(panel).toHaveAttribute("data-rail-side", "chat");
    act(() => useCairnStore.getState().showRail("agent"));
    expect(getByTestId("agent-draft")).toHaveValue("draft");
    act(() => useCairnStore.getState().toggleRail());
    expect(panel).toHaveAttribute("inert");
    // The closing drawer keeps showing Agent while it slides out.
    expect(panel).toHaveAttribute("data-rail-side", "agent");
  });

  it("stays an ordinary drawer on other views", () => {
    act(() => useCairnStore.setState({ activeView: "board", railOpen: true, railSide: "chat", sessionPresentation: "drawer" }));
    const { container } = render(<UnifiedChatPanel />);
    const panel = container.querySelector("aside")!;
    expect(panel).toHaveAttribute("data-rail-side", "chat");
    fireEvent.keyDown(panel, { key: "Escape" });
    expect(useCairnStore.getState().railOpen).toBe(true);
  });
});
