import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ipc/session", () => ({
  sessionClient: {
    onEvent: () => () => {},
    onProjection: () => () => {},
    getSessionMessages: vi.fn(async () => []),
  },
}));

import { useCairnStore } from "@/store";
import { makeCodingTerminalSession } from "@/test-utils/agent-session-fixtures";
import { createCodingSessionSync } from "./coding-session-sync";
import type { SessionProjection } from "../../../shared/agent/session-projection";

const SID = "coding-1";
const flush = () => new Promise<void>((resolve) => queueMicrotask(resolve));
const session = () => useCairnStore.getState().terminalSessions.find((t) => t.sessionId === SID)!;

function event(type: string, data?: unknown, sessionId = SID) {
  return { sessionId, event: { type, data } } as never;
}
function projection(kind: string, data: Record<string, unknown>, sessionId = SID): SessionProjection {
  return { sessionId, kind, data } as unknown as SessionProjection;
}

describe("coding-session-sync", () => {
  beforeEach(() => {
    useCairnStore.setState({
      terminalSessions: [makeCodingTerminalSession({ sessionId: SID, status: "running" })],
      codingLive: {},
      sessionTodos: {},
      sessionJobs: {},
    });
  });

  it("writes a whole turn to the store with no pane mounted", async () => {
    const sync = createCodingSessionSync();
    sync.onEvent(event("turn/start"));
    expect(useCairnStore.getState().codingLive[SID]?.running).toBe(true);
    useCairnStore.getState().addAgentMessage(SID, { id: "a", role: "assistant", content: "", isStreaming: true, timestamp: "" });
    sync.onEvent(event("assistant/chunk", { chunk: { type: "text-delta", text: "Reading " } }));
    sync.onEvent(event("assistant/chunk", { chunk: { type: "text-delta", text: "the code" } }));
    sync.onEvent(event("tool/call", { callId: "c1", name: "read", args: { path: "a.ts" } }));
    sync.onEvent(event("tool/result", { callId: "c1", name: "read", ok: true, output: "x" }));
    await flush();
    sync.onEvent(event("turn/end", { reason: { kind: "completed" } }));

    const last = session().messages!.at(-1)!;
    expect(last.content).toBe("Reading the code");
    expect(last.isStreaming).toBe(false);
    expect(last.toolCalls?.map((t) => [t.callId, t.running, t.ok])).toEqual([["c1", false, true]]);
    expect(useCairnStore.getState().codingLive[SID]).toEqual({ running: false, retry: null, compacting: false });
  });

  it("puts a message taken in mid-turn between the reply before it and after it", async () => {
    const sync = createCodingSessionSync();
    sync.onEvent(event("turn/start"));
    sync.onEvent(event("tool/call", { callId: "c1", name: "read", args: {} }));
    sync.onEvent(event("tool/result", { callId: "c1", name: "read", ok: true, output: "x" }));
    sync.onEvent(event("user/message", { id: "q1", text: "use blue" }));
    sync.onEvent(event("assistant/chunk", { chunk: { type: "text-delta", text: "Blue" } }));
    await flush();
    sync.onEvent(event("turn/end", { reason: { kind: "stop" } }));
    expect(session().messages!.map((m) => [m.role, m.content, m.isStreaming ?? false])).toEqual([["assistant", "", false], ["user", "use blue", false], ["assistant", "Blue", false]]);
  });

  it("adds an error message when a turn fails", () => {
    const sync = createCodingSessionSync();
    sync.onEvent(event("turn/start"));
    sync.onEvent(event("turn/end", { reason: { kind: "error", error: { message: "Provider refused the key" } } }));
    const last = session().messages!.at(-1)!;
    expect(last.role).toBe("error");
    expect(last.content).toContain("Provider refused the key");
  });

  it("ignores sessions the store does not know as coding sessions", () => {
    const sync = createCodingSessionSync();
    sync.onEvent(event("turn/start", undefined, "chat-thread-1"));
    sync.onProjection(projection("todos", { todos: [{ content: "x" }] }, "chat-thread-1"));
    expect(useCairnStore.getState().codingLive["chat-thread-1"]).toBeUndefined();
    expect(useCairnStore.getState().sessionTodos["chat-thread-1"]).toBeUndefined();
  });

  it("keeps approvals, todos, jobs, mode and compaction in the store", () => {
    const sync = createCodingSessionSync();
    sync.onEvent(event("turn/start"));
    sync.onEvent(event("tool/call", { callId: "c2", name: "bash", args: { command: "ls" } }));
    sync.onProjection(projection("approval", { callId: "c2", status: "required", nonce: "n1", reason: "Runs a command" }));
    const call = session().messages!.at(-1)!.toolCalls!.find((t) => t.callId === "c2")!;
    expect(call.confirmRequired).toBe(true);

    sync.onProjection(projection("todos", { todos: [{ content: "Write tests", status: "pending" }] }));
    expect(useCairnStore.getState().sessionTodos[SID]).toHaveLength(1);

    sync.onProjection(projection("jobs", { jobs: [{ id: "j1", ownerSession: SID }, { id: "j2", ownerSession: "other" }, { id: "j3" }] }));
    expect(useCairnStore.getState().sessionJobs[SID].map((j) => j.id)).toEqual(["j1", "j3"]);

    sync.onProjection(projection("mode-change", { mode: "plan", planNoteId: "note-1" }));
    expect(session().mode).toBe("plan");

    sync.onProjection(projection("compact", { status: "start" }));
    expect(useCairnStore.getState().codingLive[SID]?.compacting).toBe(true);
    sync.onProjection(projection("compact", { status: "end" }));
    expect(useCairnStore.getState().codingLive[SID]?.compacting).toBe(false);
    sync.onProjection(projection("compact-result", { message: "Nothing to summarise yet." }));
    expect(session().messages!.at(-1)!.content).toBe("Nothing to summarise yet.");
  });

  it("keeps a whole summary, however long, in the reply it was written during", () => {
    const sync = createCodingSessionSync();
    const summary = "s".repeat(12_000);
    sync.onEvent(event("turn/start"));
    sync.onEvent(event("tool/call", { callId: "k", name: "compaction", args: { tokensBefore: 96_000 } }));
    sync.onEvent(event("tool/result", { callId: "k", name: "compaction", output: summary }));
    expect(session().messages!.at(-1)!.toolCalls).toEqual([expect.objectContaining({ name: "compaction", ok: true, running: false, output: summary, args: { tokensBefore: 96_000 } })]);
  });

  it("clears the retry notice once its back-off has passed", () => {
    vi.useFakeTimers();
    try {
      const sync = createCodingSessionSync();
      sync.onProjection(projection("retry", { reason: "error", attempt: 1, maxRetries: 3, delayMs: 1000, resumeAt: 5 }));
      expect(useCairnStore.getState().codingLive[SID]?.retry).toMatchObject({ reason: "error", attempt: 1, delayMs: 1000 });
      vi.advanceTimersByTime(1600);
      expect(useCairnStore.getState().codingLive[SID]?.retry).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("builds a subagent block even when it joins mid-run", () => {
    const sync = createCodingSessionSync();
    sync.onEvent(event("turn/start"));
    useCairnStore.getState().addAgentMessage(SID, { id: "a", role: "assistant", content: "", isStreaming: true, timestamp: "" });
    sync.onProjection(projection("subagent-trace", { parentSession: SID, childId: "child-1", trace: "tool-call", tool: "grep", label: "grep", callId: "s1" }));
    const subagents = session().messages!.at(-1)!.subagents ?? [];
    expect(subagents.map((s) => s.childSessionId ?? (s as { childId?: string }).childId)).toContain("child-1");
  });
});
