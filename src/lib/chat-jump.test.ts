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

  describe("with the match's message position", () => {
    // The first message is a prefix of the second: the same 160-character excerpt fits both.
    const twins = [
      { id: "a", role: "user", content: "alpha xxxxxxxx" },
      { id: "tool-only", role: "assistant", content: "" },
      { id: "b", role: "user", content: "alpha xxxxxxxx beta" },
    ];
    it("picks the message the search found, not the first one holding the excerpt", () => {
      expect(findJumpMessageId(twins, { role: "user", text: "alpha xxxxxxxx", index: 2 })).toBe("b");
      expect(findJumpMessageId(twins, { role: "user", text: "alpha xxxxxxxx" })).toBe("a");
    });
    it("falls back to the text when the position is not the right message, and to the position when the text is nowhere", () => {
      expect(findJumpMessageId(twins, { role: "user", text: "alpha xxxxxxxx", index: 5 })).toBe("a");
      expect(findJumpMessageId(twins, { role: "assistant", text: "alpha xxxxxxxx", index: 0 })).toBe("a");
      const expanded = [{ id: "m1", role: "user", content: "Summarize [[Alpha]]" }, { id: "m2", role: "assistant", content: "ok" }];
      expect(findJumpMessageId(expanded, { role: "user", text: "text only inside Alpha", index: 0 })).toBe("m1");
      expect(findJumpMessageId(expanded, { role: "assistant", text: "text only inside Alpha", index: 0 })).toBeNull();
    });
    it("lands on a later step of a multi-step turn, which shares one bubble", () => {
      const turn = [
        { id: "u1", role: "user", content: "alpha" },
        { id: "a2", role: "assistant", content: "alpha xxxxxxxx step one\n\nlater: alpha xxxxxxxx beta" },
        { id: "u3", role: "user", content: "alpha xxxxxxxx" },
      ];
      expect(findJumpMessageId(turn, { role: "assistant", text: "alpha xxxxxxxx beta", index: 1 })).toBe("a2");
    });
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
