import { describe, expect, it } from "vitest";

import type { UIMessage } from "@/chat/providers/types";

import {
  CHECKPOINT_MAX_AGE_MS,
  FILE_LEFT_OUT,
  callsAfterCheckpoint,
  checkpointFits,
  makeCheckpoint,
  parseCheckpoint,
  parseLedger,
  resumeConversation,
  withRanNote,
} from "./checkpoint";

const earlier: UIMessage[] = [
  {
    id: "u0",
    role: "user",
    parts: [
      { type: "text", text: "What's in this photo?" },
      { type: "file", mediaType: "image/jpeg", url: "data:image/jpeg;base64,BBBB" },
    ],
  },
  { id: "a0", role: "assistant", parts: [{ type: "text", text: "A receipt." }] },
] as UIMessage[];

const request: UIMessage = {
  id: "u",
  role: "user",
  parts: [
    { type: "text", text: "File this receipt" },
    { type: "text", text: "<session_context>\nvoice\n</session_context>" },
  ],
} as UIMessage;

const step: UIMessage = {
  id: "a",
  role: "assistant",
  parts: [
    { type: "tool-search", toolCallId: "c1", toolName: "search", state: "output-available", input: { q: "receipts" }, output: { type: "text", value: "[]" } },
    { type: "file", mediaType: "image/png", url: "data:image/png;base64,CCCC" },
  ],
} as UIMessage;

const running: UIMessage[] = [{ id: "s", role: "system", parts: [{ type: "text", text: "system" }] } as UIMessage, ...earlier, request, step];

const make = (savedAt = 1000) =>
  makeCheckpoint({
    savedAt,
    steps: 1,
    stepLine: "Searched notes for receipts",
    ask: "File this receipt",
    conversation: running,
    tools: [{ tool: "search", ok: true, id: "c1", running: true }],
  });

describe("parseCheckpoint entries", () => {
  it("rejects a record whose steps or tool trail can't be used", () => {
    const broken = [
      { ...make(), tail: [{ role: "assistant" }] },
      { ...make(), tail: [{ id: "a", role: "assistant", parts: [null] }] },
      { ...make(), tools: [null] },
    ];
    for (const cp of broken) expect(parseCheckpoint(JSON.stringify(cp), 1000)).toBeNull();
  });
});

describe("makeCheckpoint", () => {
  it("saves only this turn's steps after the request", () => {
    const cp = make();
    expect(cp.tail).toHaveLength(1);
    expect(cp.tail[0]!.id).toBe("a");
  });

  it("leaves files inside the turn out and copies the rest", () => {
    const cp = make();
    expect(cp.tail[0]!.parts[1]).toEqual({ type: "text", text: FILE_LEFT_OUT });
    expect(step.parts[1]!.type).toBe("file");
    (step.parts[0] as { state: string }).state = "changed";
    expect((cp.tail[0]!.parts[0] as { state: string }).state).toBe("output-available");
    (step.parts[0] as { state: string }).state = "output-available";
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

  it("drops one that's too old, unreadable, empty or from the older format", () => {
    expect(parseCheckpoint(JSON.stringify(make(0)), CHECKPOINT_MAX_AGE_MS + 1)).toBeNull();
    expect(parseCheckpoint("{not json", 0)).toBeNull();
    expect(parseCheckpoint("", 0)).toBeNull();
    expect(parseCheckpoint(JSON.stringify({ ...make(), v: 1, conversation: running }), 2000)).toBeNull();
  });

  it("drops one that doesn't end on a step", () => {
    expect(parseCheckpoint(JSON.stringify({ ...make(), tail: [] }), 2000)).toBeNull();
    expect(parseCheckpoint(JSON.stringify({ ...make(), tail: [request, step] }), 2000)).toBeNull();
  });
});

describe("resuming", () => {
  // After a relaunch the chat comes back from its history: earlier turns with their pictures, then the request.
  const reopened: UIMessage[] = [...earlier, { id: "u1", role: "user", parts: [{ type: "text", text: "File this receipt" }] } as UIMessage];

  it("puts the saved steps back after the request and keeps earlier pictures", () => {
    const conv = resumeConversation(make(), reopened)!;
    expect(conv.map((m) => m.id)).toEqual(["u0", "a0", "u1", "a"]);
    expect(conv[0]!.parts[1]!.type).toBe("file");
  });

  it("doesn't fit once the chat has moved on", () => {
    const movedOn = [...reopened, { id: "a1", role: "assistant", parts: [{ type: "text", text: "Done" }] } as UIMessage];
    expect(checkpointFits(make(), movedOn)).toBe(false);
    expect(resumeConversation(make(), movedOn)).toBeNull();
    const otherRequest = [...earlier, { id: "u2", role: "user", parts: [{ type: "text", text: "Something else" }] } as UIMessage];
    expect(resumeConversation(make(), otherRequest)).toBeNull();
    expect(resumeConversation(make(), [])).toBeNull();
  });
});

describe("calls started after the last saved step", () => {
  const cp = makeCheckpoint({
    savedAt: 1,
    steps: 1,
    stepLine: null,
    ask: "File this receipt",
    conversation: [request, step],
    tools: [{ tool: "search", ok: true, id: "c1" }],
  });

  it("are the recorded calls the checkpoint doesn't hold", () => {
    const ledger = parseLedger(JSON.stringify({ ask: "File this receipt", calls: [{ id: "c1", line: "Searching" }, { id: "c2", line: "Creating the task Receipt" }] }));
    expect(callsAfterCheckpoint(cp, ledger)).toEqual([{ id: "c2", line: "Creating the task Receipt" }]);
  });

  it("are none for another request or an unreadable record", () => {
    expect(callsAfterCheckpoint(cp, { ask: "Something else", calls: [{ id: "c2", line: "x" }] })).toEqual([]);
    expect(parseLedger("not json")).toBeNull();
    expect(callsAfterCheckpoint(cp, null)).toEqual([]);
  });

  it("go to the model as a note on the request, with the saved steps still after it", () => {
    const resumed = resumeConversation(cp, [...earlier, request])!;
    const noted = withRanNote(resumed, [{ id: "c2", line: "Creating the task Receipt" }]);
    const req = noted[earlier.length]!;
    expect(req.parts.at(-1)).toMatchObject({ type: "text" });
    expect(JSON.stringify(req.parts.at(-1))).toContain("Creating the task Receipt");
    expect(noted.slice(earlier.length + 1)).toEqual(resumed.slice(earlier.length + 1));
    // The request still reads the same, so a later checkpoint fits.
    expect(checkpointFits(cp, noted.slice(0, earlier.length + 1))).toBe(true);
    expect(withRanNote(resumed, [])).toBe(resumed);
  });
});
