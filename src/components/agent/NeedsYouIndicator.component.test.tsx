import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useCairnStore } from "@/store";
import { NeedsYouIndicator } from "./NeedsYouIndicator";

const respondTool = vi.fn(async () => undefined);
const openCodingSession = vi.fn(async () => true);
vi.mock("@/lib/ipc/session", () => ({ sessionClient: { respondTool: (...a: unknown[]) => respondTool(...(a as [])) } }));
vi.mock("@/store/coding-sessions", () => ({ openCodingSession: (...a: unknown[]) => openCodingSession(...(a as [])) }));

const coding = (toolCalls: unknown[]) => ({
  sessionId: "s1", sessionType: "coding", projectId: "p1", taskId: "s1", taskTitle: "Routing", agentId: "a", agentName: "A",
  status: "running", exitCode: null, spawnedAt: "", messages: [{ id: "m", role: "assistant", content: "", timestamp: "", toolCalls }],
});
const approval = { callId: "c1", name: "bash", label: "bash", running: true, ok: true, confirmRequired: true, viewTitle: "npm test", approvalNonce: "n1" };

beforeEach(() => {
  respondTool.mockClear();
  openCodingSession.mockClear();
  act(() => { useCairnStore.setState({ projects: [{ id: "p1", name: "Cairn" } as never], terminalSessions: [] }); });
});

describe("NeedsYouIndicator", () => {
  it("is hidden while nothing waits, and announces a new ask", () => {
    render(<NeedsYouIndicator />);
    expect(screen.queryByTestId("needs-you")).not.toBeInTheDocument();
    act(() => { useCairnStore.setState({ terminalSessions: [coding([approval]) as never] }); });
    expect(screen.getByTestId("needs-you")).toHaveAccessibleName("Needs you: Routing needs your approval");
    expect(screen.getByRole("status")).toHaveTextContent("Routing needs your approval");
  });

  it("answers a simple approval in place, or opens the session", () => {
    act(() => { useCairnStore.setState({ terminalSessions: [coding([approval]) as never] }); });
    render(<NeedsYouIndicator />);
    fireEvent.click(screen.getByTestId("needs-you"));
    expect(screen.getByText("Cairn · Routing")).toBeInTheDocument();
    expect(screen.getByText("Allow: npm test?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Allow once" }));
    expect(respondTool).toHaveBeenCalledWith("s1", "c1", true, undefined, undefined, "n1");
    fireEvent.click(screen.getByRole("button", { name: "Open session" }));
    expect(openCodingSession).toHaveBeenCalledWith("s1");
  });
});
