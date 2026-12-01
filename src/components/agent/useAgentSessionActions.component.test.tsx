import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useCairnStore } from "@/store";
import { sessionClient } from "@/lib/ipc/session";
import { collectPendingApprovals, suppressInlineApprovals } from "@/lib/conversation/docked-approvals";
import { makeAgentSessionMessage, makeCodingSessionSummary } from "@/test-utils/agent-session-fixtures";
import { useAgentSessionActions } from "./useAgentSessionActions";

vi.mock("@/lib/ipc/session", () => ({
  sessionClient: {
    getSessionMessages: vi.fn(),
    restoreContext: vi.fn(async () => undefined),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  useCairnStore.setState({
    terminalSessions: [],
    activeSessionId: null,
    activeCodingSessionId: null,
    sessionTodos: {},
  });
});

describe("manual coding session resume", () => {
  it("loads flat replay children as coding messages without crashing the approval dock", async () => {
    const source = makeAgentSessionMessage();
    const usage = { promptTokens: 100, completionTokens: 20 };
    const todos = [{ id: "1", title: "Inspect", status: "completed" as const }];
    vi.mocked(sessionClient.getSessionMessages).mockResolvedValue({ messages: [source], usage, todos });
    const { result } = renderHook(() => useAgentSessionActions());

    await act(async () => { await result.current.handleResumeSession(makeCodingSessionSummary()); });

    const state = useCairnStore.getState();
    const session = state.terminalSessions[0];
    expect(session.messages![0].subagents![0]).toMatchObject({ childSessionId: "child-session", messages: [{ content: "Child findings" }] });
    expect(collectPendingApprovals(session.messages!)).toEqual([]);
    expect(() => suppressInlineApprovals(session.messages!)).not.toThrow();
    expect(session.lastUsage).toEqual(usage);
    expect(state.sessionTodos[session.sessionId]).toEqual([{ content: "Inspect", status: "completed", priority: "medium" }]);
    expect(state.activeCodingSessionId).toBe(session.sessionId);
    expect(sessionClient.restoreContext).toHaveBeenCalledWith(session.sessionId);

    act(() => state.setAgentToolConfirmRequired(session.sessionId, "child-call", true, "nonce"));
    expect(collectPendingApprovals(useCairnStore.getState().terminalSessions[0].messages!)).toMatchObject([
      { subagentId: "child-session", call: { callId: "child-call", approvalNonce: "nonce" } },
    ]);
  });

  it("does not replace a loaded live transcript when the same session is resumed again", async () => {
    vi.mocked(sessionClient.getSessionMessages).mockResolvedValue({ messages: [makeAgentSessionMessage()] });
    const { result } = renderHook(() => useAgentSessionActions());
    const summary = makeCodingSessionSummary();
    await act(async () => { await result.current.handleResumeSession(summary); });
    const loaded = useCairnStore.getState().terminalSessions[0];
    await act(async () => { await result.current.handleResumeSession(summary); });
    expect(sessionClient.getSessionMessages).toHaveBeenCalledTimes(1);
    expect(useCairnStore.getState().terminalSessions).toEqual([loaded]);
    expect(useCairnStore.getState().terminalSessions[0]).toBe(loaded);
  });
});
