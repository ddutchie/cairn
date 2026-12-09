import { describe, expect, it } from "vitest";
import {
  appendSessionToolCall,
  matchesSessionConversation,
  resolveSessionToolResult,
} from "./useSessionConversation";

describe("session conversation controller helpers", () => {
  it("filters scoped and legacy unscoped envelopes", () => {
    expect(matchesSessionConversation("chat-a", "chat-a")).toBe(true);
    expect(matchesSessionConversation("chat-a", "chat-b")).toBe(false);
    expect(matchesSessionConversation("chat-a", undefined)).toBe(false);
    expect(matchesSessionConversation("chat-a", undefined, true)).toBe(true);
  });

  it("closes the previous running tool when a new call starts", () => {
    const next = appendSessionToolCall([{ tool: "read", label: "read", status: "running", callId: "one" }], {
      name: "write", args: { apiKey: "private" }, callId: "two",
    });
    expect(next).toEqual([
      { tool: "read", label: "read", status: "done", callId: "one" },
      { tool: "write", label: "write", status: "running", callId: "two", args: '{"apiKey":"[redacted]"}', callTokens: expect.any(Number) },
    ]);
  });

  it("resolves a tool by call id and redacts failures", () => {
    const next = resolveSessionToolResult([{ tool: "bash", label: "bash", status: "running", callId: "one" }], {
      name: "bash", callId: "one", output: "token=secret", error: "token=secret", ok: false,
    });
    expect(next[0]).toMatchObject({ status: "done", ok: false });
    expect(next[0].error).not.toContain("secret");
  });

  it("counts a long result in full while the transcript keeps its capped copy", () => {
    const output = "x".repeat(16_000);
    const next = resolveSessionToolResult([{ tool: "bash", label: "bash", status: "running", callId: "one" }], {
      name: "bash", callId: "one", output, ok: true,
    });
    expect(next[0].output!.length).toBeLessThanOrEqual(8_000);
    expect(next[0].resultTokens).toBe(4_000);
  });
});

describe("session tool call estimate", () => {
  it("counts the arguments the model sent, not the redacted copy", () => {
    const args = { token: "s".repeat(4_000) };
    const [call] = appendSessionToolCall([], { name: "http", args, callId: "c1" });
    expect(call.args).not.toContain("ssss");
    expect(call.callTokens).toBeGreaterThanOrEqual(1_000);
  });
});
