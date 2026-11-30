import { describe, expect, it } from "vitest";
import type { AgentMessage } from "@/types";
import { collectPendingApprovals, suppressInlineApprovals } from "./docked-approvals";

/**
 * Pending approvals are docked above the composer (#346). These tests pin the
 * two halves of that contract: the dock sees every ask (including a subagent's,
 * whose block is collapsed by default) and the transcript stops offering its
 * own buttons for them.
 */

type ToolCall = NonNullable<AgentMessage["toolCalls"]>[number];

function call(over: Partial<ToolCall>): ToolCall {
  return { callId: "call-1", name: "bash", label: "bash", running: false, ok: true, ...over };
}

function message(over: Partial<AgentMessage> = {}): AgentMessage {
  return {
    id: "m1",
    role: "assistant",
    content: "",
    timestamp: "2026-11-30T00:00:00.000Z",
    ...over,
  };
}

describe("collectPendingApprovals", () => {
  it("returns top-level asks and ignores settled calls", () => {
    const pending = call({ callId: "ask", confirmRequired: true, approvalNonce: "n1" });
    const settled = call({ callId: "done", running: false });
    expect(collectPendingApprovals([message({ toolCalls: [pending, settled] })])).toEqual([
      { call: pending },
    ]);
  });

  it("names the subagent that raised the ask", () => {
    const subAsk = call({ callId: "sub-ask", confirmRequired: true, approvalNonce: "n2" });
    const parent = message({
      subagents: [{
        childSessionId: "child-1234abcd",
        running: true,
        messages: [message({ id: "child-1", toolCalls: [subAsk] })],
      }],
    });
    expect(collectPendingApprovals([parent])).toEqual([
      { call: subAsk, subagentId: "child-1234abcd" },
    ]);
  });

  it("keeps two subagents' asks distinguishable", () => {
    const askA = call({ callId: "a", confirmRequired: true, approvalNonce: "na" });
    const askB = call({ callId: "b", confirmRequired: true, approvalNonce: "nb" });
    const parent = message({
      subagents: [
        { childSessionId: "child-a", running: true, messages: [message({ id: "a1", toolCalls: [askA] })] },
        { childSessionId: "child-b", running: true, messages: [message({ id: "b1", toolCalls: [askB] })] },
      ],
    });
    expect(collectPendingApprovals([parent]).map((p) => p.subagentId)).toEqual(["child-a", "child-b"]);
  });

  it("returns nothing when the turn has no ask", () => {
    expect(collectPendingApprovals([message({ toolCalls: [call({})] })])).toEqual([]);
  });
});

describe("suppressInlineApprovals", () => {
  it("turns a pending ask into a running chip without mutating the source", () => {
    const pending = call({ callId: "ask", confirmRequired: true, approvalNonce: "n1", approvalReason: "because" });
    const original = message({ toolCalls: [pending] });

    const [next] = suppressInlineApprovals([original]);

    expect(next).not.toBe(original);
    expect(next.toolCalls?.[0]).toMatchObject({ callId: "ask", running: true, confirmRequired: false });
    expect(next.toolCalls?.[0].approvalNonce).toBe("n1");
    // The source stays actionable for the dock.
    expect(original.toolCalls?.[0].confirmRequired).toBe(true);
  });

  it("leaves a settled call untouched", () => {
    const settled = call({ callId: "done", running: false, ok: true });
    const original = message({ toolCalls: [settled] });
    const [next] = suppressInlineApprovals([original]);
    expect(next).toBe(original);
  });

  it("suppresses an ask nested in a subagent transcript", () => {
    const subAsk = call({ callId: "sub-ask", confirmRequired: true, approvalNonce: "n2" });
    const original = message({
      subagents: [{
        childSessionId: "child",
        running: true,
        messages: [message({ id: "child-1", toolCalls: [subAsk] })],
      }],
    });

    const [next] = suppressInlineApprovals([original]);

    expect(next).not.toBe(original);
    expect(next.subagents?.[0].messages[0].toolCalls?.[0]).toMatchObject({ confirmRequired: false, running: true });
    expect(original.subagents?.[0].messages[0].toolCalls?.[0].confirmRequired).toBe(true);
  });

  it("keeps message identity when no approval is pending", () => {
    const original = message({ toolCalls: [call({})] });
    expect(suppressInlineApprovals([original])[0]).toBe(original);
  });
});
