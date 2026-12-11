import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useCairnStore } from "@/store";
import type { CodingSessionSummary } from "@/types";
import { AgentBackLink, AgentForkOrigin, ChatForkLink } from "./SessionLinks";

const openCodingSession = vi.fn(async () => true);
vi.mock("@/store/coding-sessions", () => ({ openCodingSession: (...args: unknown[]) => openCodingSession(...(args as [])) }));

const coding = (id: string, patch: Partial<CodingSessionSummary> = {}): CodingSessionSummary => ({
  id, projectId: "p1", taskTitle: `Session ${id}`, taskId: null, cwd: "/repo", mode: "execute",
  planNoteId: null, planContent: null, status: "exited", spawnedAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", ...patch,
});

beforeEach(() => {
  openCodingSession.mockClear();
  act(() => {
    useCairnStore.setState({
      chatThreads: [{ id: "t1", title: "Routing ideas", workspaceId: "w1", projectId: "p1" } as never],
      codingSessionHistory: [coding("fork", { forkedFrom: "chat-t1", taskTitle: "Build routing" }), coding("plain")],
      chatOpen: false,
      activeChatThreadId: null,
      agentReturnView: null,
    });
  });
});

describe("fork links", () => {
  it("a chat links to the agent session that continued it", () => {
    render(<ChatForkLink threadId="t1" />);
    fireEvent.click(screen.getByRole("button", { name: /Build routing/ }));
    expect(openCodingSession).toHaveBeenCalledWith("fork", expect.objectContaining({ summary: expect.objectContaining({ id: "fork" }) }));
  });

  it("a chat with no fork shows nothing", () => {
    const { container } = render(<ChatForkLink threadId="t2" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("the agent session links back to its chat, which opens in the drawer", () => {
    render(<AgentForkOrigin sessionId="fork" />);
    expect(screen.getByText("Started from chat:")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Routing ideas" }));
    expect(useCairnStore.getState().activeChatThreadId).toBe("t1");
    expect(useCairnStore.getState().chatOpen).toBe(true);
  });

  it("a session that is not a fork shows nothing", () => {
    const { container } = render(<AgentForkOrigin sessionId="plain" />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("AgentBackLink", () => {
  it("returns to the view the jump came from", () => {
    act(() => { useCairnStore.getState().setView("board"); useCairnStore.getState().jumpToAgentView(); });
    render(<AgentBackLink />);
    fireEvent.click(screen.getByRole("button", { name: "Back to Board" }));
    expect(useCairnStore.getState().activeView).toBe("board");
    expect(screen.queryByRole("button", { name: /Back to/ })).not.toBeInTheDocument();
  });

  it("shows nothing without a jump", () => {
    const { container } = render(<AgentBackLink />);
    expect(container).toBeEmptyDOMElement();
  });
});
