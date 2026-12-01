import { describe, expect, it } from "vitest";
import { applyApprovalProjection, normalizeAgentSessionPayload, normalizeSessionMessages, unwrapSessionMessages } from "@/lib/conversation/session";
import { collectPendingApprovals, suppressInlineApprovals } from "./docked-approvals";
import { toConversationMessage, toConversationSubagent } from "./message";
import { makeAgentSessionMessage } from "@/test-utils/agent-session-fixtures";

describe("coding session replay normalization", () => {
  it("converts restored children before approval collection and transcript rendering", () => {
    const source = makeAgentSessionMessage();
    const usage = { promptTokens: 100, completionTokens: 20 };
    const todos = [{ id: "1", title: "Inspect", status: "completed" as const }];
    const payload = normalizeAgentSessionPayload({ messages: [source], usage, todos, title: "Inspection" });
    const [parent] = payload.messages;
    const child = parent.subagents![0];

    expect(payload).toMatchObject({ usage, todos, title: "Inspection" });
    expect(parent).toMatchObject({ content: "Parent reply", reasoning: "Parent reasoning", stats: source.stats, timestamp: "" });
    expect(parent.toolCalls?.[0]).toMatchObject({ callId: "parent-call", name: "bash", args: { command: "pwd" }, running: false });
    expect(child).toMatchObject({ childSessionId: "child-session", label: "Research agent", instruction: "Inspect the project", running: false, result: "Child result" });
    expect(child.messages[0]).toMatchObject({ content: "Child findings", reasoning: "Child reasoning", timestamp: "" });
    expect(child.messages[0].toolCalls?.[0]).toMatchObject({
      callId: "child-call", name: "write", label: "Write findings", args: { path: "findings.md", content: "Findings" },
      running: false, ok: true, output: "Written", cairnRef: { id: "note-1" }, meta: { title: "Findings" },
    });
    expect(collectPendingApprovals(payload.messages)).toEqual([]);
    const transcript = suppressInlineApprovals(payload.messages).map((message) => toConversationMessage(message));
    const view = toConversationSubagent(child);
    expect(transcript[0].subagents).toEqual([child]);
    expect(view).toMatchObject({ id: "child-session", label: "Research agent", instruction: "Inspect the project", messages: [{ content: "Child findings", reasoning: "Child reasoning" }] });
    // Normalization must not alter the source returned by IPC.
    expect(source.subagents![0]).not.toHaveProperty("messages");
    expect(source.toolCalls![0].args).toBe('{"command":"pwd"}');
  });

  it("accepts empty histories, null fields, and children with no assistant output", () => {
    expect(normalizeAgentSessionPayload([]).messages).toEqual([]);
    expect(normalizeAgentSessionPayload({ messages: [] }).messages).toEqual([]);
    const source = makeAgentSessionMessage({ reasoning: null, stats: null, toolCalls: null, subagents: null });
    const [parent] = normalizeAgentSessionPayload([source]).messages;
    expect(parent).toMatchObject({ reasoning: undefined, stats: undefined, toolCalls: undefined, subagents: undefined });
    expect(collectPendingApprovals([parent])).toEqual([]);
    const emptyChild = makeAgentSessionMessage({ subagents: [{ childId: "empty-child", role: "write", instruction: "Write", content: "", running: false }] });
    const [withChild] = normalizeAgentSessionPayload([emptyChild]).messages;
    expect(withChild.subagents![0].messages[0].content).toBe("");
    expect(suppressInlineApprovals([withChild])).toEqual([withChild]);
  });

  it("retains failed calls and uses stable IDs when older replay calls have none", () => {
    const source = makeAgentSessionMessage({
      toolCalls: [{ name: "bash", label: "Failed command", args: "invalid JSON", ok: false, output: "Failed", running: false }],
      subagents: [{ childId: "child", role: "write", instruction: "Write", content: "", running: false,
        toolCalls: [{ tool: "write", label: "Write", args: "[]", ok: false, error: "Permission denied" }] }],
    });
    const first = normalizeAgentSessionPayload([source]).messages;
    const second = normalizeAgentSessionPayload([source]).messages;
    expect(first).toEqual(second);
    expect(first[0].toolCalls?.[0]).toMatchObject({ callId: "parent-message:tool:0", args: undefined, ok: false, output: "Failed" });
    expect(first[0].subagents![0].messages[0].toolCalls?.[0]).toMatchObject({ callId: "child:replay:tool:0", args: undefined, ok: false, error: "Permission denied" });
  });
});

describe("conversation session normalization", () => {
  it("reads a bare array or a { messages } payload, and nothing else", () => {
    const message = { id: "1", threadId: "t", role: "user", content: "hello", createdAt: "now" };
    expect(unwrapSessionMessages([message])).toEqual([message]);
    expect(unwrapSessionMessages({ messages: [message] })).toEqual([message]);
    // preload already strips the IPC envelope; a stray one is not a payload
    expect(unwrapSessionMessages({ data: { messages: [message] } })).toEqual([]);
    expect(unwrapSessionMessages("invalid")).toEqual([]);
  });

  it("normalizes chat records for the shared renderer", () => {
    const [message] = normalizeSessionMessages([{ id: "1", threadId: "t", role: "user", content: "hello", createdAt: "now" }]);
    expect(message).toMatchObject({ id: "1", role: "user", content: "hello", createdAt: "now" });
  });

  it("changes only the projected approval call", () => {
    const messages = normalizeSessionMessages([{
      id: "1", threadId: "t", role: "assistant", content: "", createdAt: "now",
      toolCalls: [{ tool: "write", label: "write", callId: "call-1", args: "{}" }],
    }]);
    const [updated] = applyApprovalProjection(messages, { callId: "call-1", status: "required", nonce: "nonce-1" });
    expect(updated.toolCalls?.[0]).toMatchObject({ confirmRequired: true, approvalNonce: "nonce-1" });
  });
});
