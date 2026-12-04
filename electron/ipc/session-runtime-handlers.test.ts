import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentHost } from "../agent/host";

vi.mock("electron", () => ({
  ipcMain: {
    handle: vi.fn(), on: vi.fn(), removeHandler: vi.fn(),
    removeAllListeners: vi.fn(), removeListener: vi.fn(),
  },
  BrowserWindow: { getAllWindows: () => [] },
}));

const engine = vi.hoisted(() => ({ host: undefined as AgentHost | undefined }));
vi.mock("./engine-bridge", async () => {
  const questions = await import("./engine/questions");
  return { ...questions, getEngineHost: () => engine.host };
});

import { AgentHost as Host } from "../agent/host";
import { askSessionQuestion, listPendingQuestions } from "./engine/questions";
import { forgetSessionState } from "./engine/session-state";
import { getIpcHandler } from "./registry";
import type { DbContext } from "./result-helpers";
import { registerSessionRuntimeHandlers } from "./session-runtime-handlers";

const sessionId = "chat-VcA-3b9aJa7w";
const compositeCallId = "call_aTVT7Ncqm72tzqhRzuOAxrYk|fc_0e3565565c03bb3d016b11021f2f248190ba527dcafccbd9a9";
const callIds = ["call_abc123", compositeCallId, `call_${"x".repeat(160)}`];
const questions = [{ header: "Choice", question: "Which option?", options: [] }];
const answers = JSON.stringify({ answers: ["First option"] });
const questionNonce = "question-nonce";
const questionResolved = vi.fn();

function send(channel: string, payload: unknown): void {
  const listener = getIpcHandler(channel);
  expect(listener).toBeDefined();
  listener!({}, payload);
}

beforeEach(() => {
  engine.host = new Host({ root: "/tmp/cairn-response-handler-test", send: vi.fn() });
  registerSessionRuntimeHandlers({} as DbContext);
  questionResolved.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  engine.host?.gate.clear();
  forgetSessionState(sessionId);
  vi.restoreAllMocks();
});

describe("session:respond-questions", () => {
  it.each(callIds)("answers a pending provider call without rewriting its ID: %s", (callId) => {
    askSessionQuestion(sessionId, callId, questionNonce, questions, questionResolved, vi.fn());

    send("session:respond-questions", { sessionId, callId, nonce: questionNonce, answers });

    expect(questionResolved).toHaveBeenCalledExactlyOnceWith(answers);
    expect(listPendingQuestions(sessionId)).toEqual([]);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it.each([
    { nonce: undefined },
    { nonce: "wrong-nonce" },
    { callId: "unknown-call" },
    { sessionId: "chat-other-session" },
    { sessionId: "../escape" },
    { callId: "" },
    { callId: null },
    { callId: 42 },
  ])("keeps the question pending for an invalid or mismatched response: %j", (override) => {
    askSessionQuestion(sessionId, compositeCallId, questionNonce, questions, questionResolved, vi.fn());

    send("session:respond-questions", { sessionId, callId: compositeCallId, nonce: questionNonce, answers, ...override });

    expect(questionResolved).not.toHaveBeenCalled();
    expect(listPendingQuestions(sessionId)).toHaveLength(1);
    expect(console.warn).toHaveBeenCalled();
  });

  it("ignores a duplicate answer after the question has settled", () => {
    askSessionQuestion(sessionId, compositeCallId, questionNonce, questions, questionResolved, vi.fn());
    const response = { sessionId, callId: compositeCallId, nonce: questionNonce, answers };

    send("session:respond-questions", response);
    send("session:respond-questions", response);

    expect(questionResolved).toHaveBeenCalledExactlyOnceWith(answers);
    expect(listPendingQuestions(sessionId)).toEqual([]);
  });
});

describe("session:respond-tool", () => {
  function openAsk(callId: string) {
    return engine.host!.gate.open({
      sessionId, callId, tool: "delete_task", risk: "WRITE_CAIRN",
      title: "Delete task?", preview: "task-1", reason: "Approval required", grants: [],
    });
  }

  it.each(callIds)("resolves a pending approval with its original provider call ID: %s", async (callId) => {
    const { ask, outcome } = openAsk(callId);

    send("session:respond-tool", { sessionId, callId, nonce: ask.nonce, approved: true });

    expect(engine.host!.pendingAsks(sessionId)).toEqual([]);
    await expect(outcome).resolves.toEqual({ approved: true, by: "human", grant: undefined });
    expect(console.warn).not.toHaveBeenCalled();
  });

  it.each([
    { nonce: undefined },
    { nonce: "wrong-nonce" },
    { callId: "unknown-call" },
    { sessionId: "chat-other-session" },
    { sessionId: "../escape" },
    { callId: "" },
    { callId: null },
    { callId: 42 },
  ])("keeps the approval pending for an invalid or mismatched response: %j", (override) => {
    const { ask } = openAsk(compositeCallId);

    send("session:respond-tool", { sessionId, callId: compositeCallId, nonce: ask.nonce, approved: true, ...override });

    expect(engine.host!.pendingAsks(sessionId)).toHaveLength(1);
    expect(console.warn).toHaveBeenCalled();
  });
});
