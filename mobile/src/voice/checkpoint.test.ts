import { describe, expect, it } from "vitest";

import type { UIMessage } from "@/chat/providers/types";

import { CHECKPOINT_MAX_AGE_MS, FILE_LEFT_OUT, makeCheckpoint, parseCheckpoint } from "./checkpoint";

const conversation: UIMessage[] = [
  { id: "s", role: "system", parts: [{ type: "text", text: "system" }] },
  {
    id: "u",
    role: "user",
    parts: [
      { type: "text", text: "File this receipt" },
      { type: "file", mediaType: "image/jpeg", url: "data:image/jpeg;base64,AAAA" },
    ],
  },
  {
    id: "a",
    role: "assistant",
    parts: [{ type: "tool-search", toolCallId: "c1", toolName: "search", state: "output-available", input: { q: "receipts" }, output: { type: "text", value: "[]" } }],
  },
] as UIMessage[];

const make = (savedAt = 1000) =>
  makeCheckpoint({
    savedAt,
    steps: 1,
    stepLine: "Searched notes for receipts",
    ask: "File this receipt",
    conversation,
    tools: [{ tool: "search", ok: true, id: "c1", running: true }],
  });

describe("makeCheckpoint", () => {
  it("leaves attached files out and copies the rest", () => {
    const cp = make();
    expect(cp.conversation[1]!.parts[1]).toEqual({ type: "text", text: FILE_LEFT_OUT });
    expect(conversation[1]!.parts[1]!.type).toBe("file");
    (conversation[2]!.parts[0] as { state: string }).state = "changed";
    expect((cp.conversation[2]!.parts[0] as { state: string }).state).toBe("output-available");
    (conversation[2]!.parts[0] as { state: string }).state = "output-available";
  });

  it("marks no tool as still running", () => {
    expect(make().tools[0]!.running).toBe(false);
  });
});

describe("parseCheckpoint", () => {
  it("round-trips", () => {
    const cp = make();
    expect(parseCheckpoint(JSON.stringify(cp), 2000)).toEqual(cp);
  });

  it("drops one that's too old, unreadable or empty", () => {
    expect(parseCheckpoint(JSON.stringify(make(0)), CHECKPOINT_MAX_AGE_MS + 1)).toBeNull();
    expect(parseCheckpoint("{not json", 0)).toBeNull();
    expect(parseCheckpoint("", 0)).toBeNull();
    expect(parseCheckpoint(JSON.stringify({ v: 2 }), 0)).toBeNull();
  });

  it("drops one that doesn't end on a step", () => {
    const cp = { ...make(), conversation: conversation.slice(0, 2) };
    expect(parseCheckpoint(JSON.stringify(cp), 2000)).toBeNull();
  });
});
