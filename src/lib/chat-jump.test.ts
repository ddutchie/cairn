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
    it("falls back to the text when the position is missing, out of range or another role", () => {
      expect(findJumpMessageId(twins, { role: "user", text: "alpha xxxxxxxx", index: 5 })).toBe("a");
      expect(findJumpMessageId(twins, { role: "assistant", text: "alpha xxxxxxxx", index: 0 })).toBe("a");
      expect(findJumpMessageId(twins, { role: "user", text: "kubernetes", index: 5 })).toBeNull();
    });
    it("skips local notices, which the replay does not have, when counting positions", () => {
      const thread = [
        { id: "u1", role: "user", content: "alpha xxxxxxxx" },
        { id: "n", role: "system", content: "Could not archive this chat" },
        { id: "u3", role: "user", content: "alpha xxxxxxxx beta" },
      ];
      // Position 1 in the replay is the third displayed message; counting the notice would land on it.
      expect(findJumpMessageId(thread, { role: "user", text: "alpha xxxxxxxx", index: 1 })).toBe("u3");
    });
    it("trusts the position when the log's text is not what is displayed, even if an earlier message holds the same words", () => {
      // The log has `[[Alpha]]` expanded, so the excerpt is not in the displayed prompt, but it is in an earlier message.
      const thread = [
        { id: "u1", role: "user", content: "What does the plan say about budget caps?" },
        { id: "a2", role: "assistant", content: "ok" },
        { id: "u3", role: "user", content: "Summarize [[Alpha]]" },
      ];
      expect(findJumpMessageId(thread, { role: "user", text: "What does the plan say about budget caps?", index: 2 })).toBe("u3");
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
