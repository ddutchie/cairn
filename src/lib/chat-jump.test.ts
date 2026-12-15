import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { clearChatJump, findJumpMessageId, peekChatJump, requestChatJump } from "./chat-jump";

const msgs = [
  { id: "m1", role: "user", content: "What export format do we use?" },
  { id: "m2", role: "assistant", content: "We decided on CSV\nexport for the   report." },
  { id: "m3", role: "user", content: "Great, csv export it is" },
];

describe("findJumpMessageId", () => {
  it("matches across whitespace and case, ignoring the excerpt's ellipses", () => {
    expect(findJumpMessageId(msgs, { role: "assistant", text: "…decided on csv export for the report." })).toBe("m2");
  });
  it("prefers the same role, then falls back to any", () => {
    expect(findJumpMessageId(msgs, { role: "user", text: "csv export" })).toBe("m3");
    expect(findJumpMessageId(msgs, { role: "user", text: "decided on CSV" })).toBe("m2");
  });
  it("is null when nothing holds the excerpt or the excerpt is empty", () => {
    expect(findJumpMessageId(msgs, { role: "user", text: "kubernetes" })).toBeNull();
    expect(findJumpMessageId(msgs, { role: "user", text: "…" })).toBeNull();
  });
});

describe("parked request", () => {
  beforeEach(() => clearChatJump());
  afterEach(() => vi.useRealTimers());

  it("is only visible to its own thread and can be cleared", () => {
    requestChatJump({ threadId: "t1", role: "user", text: "x" });
    expect(peekChatJump("t2")).toBeNull();
    expect(peekChatJump("t1")?.text).toBe("x");
    clearChatJump();
    expect(peekChatJump("t1")).toBeNull();
  });

  it("goes stale", () => {
    vi.useFakeTimers();
    requestChatJump({ threadId: "t1", role: "user", text: "x" });
    vi.advanceTimersByTime(16_000);
    expect(peekChatJump("t1")).toBeNull();
  });
});
