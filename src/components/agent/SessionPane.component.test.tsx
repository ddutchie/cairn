import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useCairnStore } from "@/store";
import { SessionPane } from "./SessionPane";

/** The chat drawer shows chat only; coding sessions live in the Agent view. */

vi.mock("./AgentChatPane", () => ({ AgentChatPane: () => <div data-testid="coding-pane" /> }));
vi.mock("./SessionBrowser", () => ({ SessionBrowser: () => null }));
vi.mock("@/components/chat/chat-panel", () => ({ ChatPanel: () => <div data-testid="chat-panel" /> }));
vi.mock("./useAgentSessionActions", () => ({ useAgentSessionActions: () => ({ handleNewSession: vi.fn() }) }));
vi.mock("@/lib/ipc/chat", () => ({
  chatClient: {
    popOut: vi.fn(async () => ({ ok: false, reason: "test" })),
    requestPopIn: vi.fn(async () => undefined),
    onChatPoppedIn: () => () => {},
    onChatPoppedOutClosed: () => () => {},
  },
}));
vi.mock("@/lib/ipc/client", () => ({ hasElectron: () => false }));

beforeEach(() => {
  act(() => {
    useCairnStore.setState({
      projects: [],
      activeWorkspaceId: null,
      activeProjectId: null,
      terminalSessions: [{ sessionId: "sess-a", sessionType: "coding", projectId: "p1" } as never],
      activeSessionId: "sess-a",
      activeCodingSessionId: "sess-a",
      chatPoppedOut: false,
      poppedOutSessionId: null,
    });
  });
});

describe("SessionPane (chat drawer)", () => {
  it("shows the chat panel and no coding pane, whatever session is selected", () => {
    render(<TooltipProvider><SessionPane isRightPanel /></TooltipProvider>);
    expect(screen.getByTestId("chat-panel")).toBeInTheDocument();
    expect(screen.queryByTestId("coding-pane")).toBeNull();
  });

  it("keeps the chat panel mounted (hidden) behind the pop-out placeholder", () => {
    act(() => { useCairnStore.setState({ chatPoppedOut: true, poppedOutSessionId: "chat-t1" }); });
    render(<TooltipProvider><SessionPane isRightPanel /></TooltipProvider>);
    expect(screen.getByText("Session is in a pop-out window")).toBeInTheDocument();
    const panel = screen.getByTestId("chat-panel");
    expect(panel.parentElement).toHaveClass("hidden");
    expect(panel.parentElement).toHaveAttribute("inert");
  });

  it("does not hide chat when a coding session is popped out", () => {
    act(() => { useCairnStore.setState({ chatPoppedOut: true, poppedOutSessionId: "sess-a" }); });
    render(<TooltipProvider><SessionPane isRightPanel /></TooltipProvider>);
    expect(screen.queryByText("Session is in a pop-out window")).toBeNull();
    expect(screen.getByTestId("chat-panel").parentElement).not.toHaveClass("hidden");
  });
});
