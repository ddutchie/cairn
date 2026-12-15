import { describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { openSession } from "../session/log";
import { findSessions, highlightRanges, sessionTools, turnsOf } from "./sessions";

const ctx = { signal: undefined } as never;

async function seed(root: string, id: string, turns: Array<[string, string]>, parentId?: string) {
  const { writer } = await openSession(root, { id, cwd: "/w", parentId });
  await writer.append({ type: "user/message", content: turns[0][0] });
  for (const [, reply] of turns) {
    await writer.append({ type: "assistant/message", message: { role: "assistant", content: [{ type: "text", text: reply }] } as never });
  }
}

describe("session search tools", () => {
  it("finds workspace sessions by all words, hides other workspaces, the current session and subagent children", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "sess-"));
    try {
      await seed(root, "chat-a", [["What export format do we use?", "We decided on CSV export for the report."]]);
      await seed(root, "chat-other", [["export format?", "CSV in another workspace."]]);
      await seed(root, "chat-now", [["export format", "current"]]);
      await seed(root, "child-1", [["export format", "CSV child"]], "chat-a");
      const [search, read] = sessionTools({ root, currentSession: "chat-now", workspaceSessionIds: () => new Set(["chat-a", "chat-now", "child-1"]) });
      const out = await search.execute({ query: "csv export" }, ctx);
      expect(out.content).toContain("chat-a");
      expect(out.content).not.toContain("chat-other");
      expect(out.content).not.toContain("chat-now");
      expect(out.content).not.toContain("child-1");
      expect((await search.execute({ query: "kubernetes" }, ctx)).content).toMatch(/No earlier session/);

      const full = await read.execute({ id: "chat-a" }, ctx);
      expect(full.content).toContain("What export format do we use?");
      expect(full.content).toContain("CSV export");
      expect((await read.execute({ id: "chat-other" }, ctx)).isError).toBe(true);
      expect((await read.execute({ id: "../etc" }, ctx)).isError).toBe(true);
      expect((await read.execute({ id: "chat-now" }, ctx)).isError).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("findSessions returns structured matches with highlight ranges, newest first, and merges meaning hits per session", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "sess-"));
    try {
      await seed(root, "chat-a", [["What export format do we use?", "We decided on CSV export for the report."]]);
      await seed(root, "coding-b", [["Add csv export", "Added the CSV export button."]]);
      const base = { root, workspaceSessionIds: () => new Set(["chat-a", "coding-b"]) };
      const { matches, semantic, remaining } = await findSessions(base, "CSV export");
      expect(semantic).toBe(false);
      expect(remaining).toBe(0);
      expect(matches.map((m) => m.id).sort()).toEqual(["chat-a", "coding-b"]);
      const chat = matches.find((m) => m.id === "chat-a")!;
      expect(chat.kind).toBe("chat");
      expect(matches.find((m) => m.id === "coding-b")!.kind).toBe("coding");
      const hit = chat.hits[0];
      expect(hit.ranges.map(([a, b]) => hit.text.slice(a, b))).toEqual(["CSV", "export"]);
      expect(chat.similarity).toBeUndefined();

      // Two meaning hits in one session collapse into one match that keeps the best score.
      const withMeaning = await findSessions({
        ...base,
        semantic: async () => ({ hits: [{ sessionId: "chat-a", idx: 0, score: 0.4 }, { sessionId: "chat-a", idx: 0, score: 0.7 }], remaining: 3 }),
      }, "spreadsheet output");
      expect(withMeaning.semantic).toBe(true);
      expect(withMeaning.remaining).toBe(3);
      expect(withMeaning.matches).toHaveLength(1);
      expect(withMeaning.matches[0].similarity).toBe(0.7);
      expect(withMeaning.matches[0].hits.map((h) => h.index)).toEqual([0, 1]);

      // Meaning search that found nothing is not a meaning result.
      const empty = await findSessions({ ...base, semantic: async () => ({ hits: [], remaining: 0 }) }, "csv export");
      expect(empty.semantic).toBe(false);
      expect(empty.matches.length).toBeGreaterThan(0);

      expect((await findSessions(base, "   ")).matches).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("highlightRanges merges overlapping and adjacent terms", () => {
    expect(highlightRanges("export the csv export", ["export", "csv"])).toEqual([[0, 6], [11, 14], [15, 21]]);
    expect(highlightRanges("csvexport", ["export", "csv"])).toEqual([[0, 9]]);
    expect(highlightRanges("abcabc", ["abc", "bca"])).toEqual([[0, 6]]);
    expect(highlightRanges("nothing", ["zzz"])).toEqual([]);
    // Offsets stay in the original text even when lowercasing a character changes its length.
    const dotted = "İ export";
    expect(highlightRanges(dotted, ["export"]).map(([a, b]) => dotted.slice(a, b))).toEqual(["export"]);
  });

  it("turnsOf keeps only user and assistant text", () => {
    expect(turnsOf([
      { seq: 0, time: 1, event: { type: "user/message", content: "hi" } },
      { seq: 1, time: 2, event: { type: "tool/result", callId: "c", name: "x", text: "noise", isError: false } },
    ])).toEqual([{ index: 0, message: 0, role: "user", text: "hi", time: 1 }]);
  });

  it("turnsOf numbers messages like the transcript replay: one bubble per assistant turn, tool-only bubbles counted", async () => {
    const { replayFromRecords } = await import("../session/replay");
    const asst = (text: string) => ({ type: "assistant/message", message: { role: "assistant", content: text ? [{ type: "text", text }] : [] } as never }) as const;
    const records = [
      { seq: 0, time: 1, event: { type: "user/message", content: "first" } },
      { seq: 1, time: 2, event: { type: "turn/start" } },
      { seq: 2, time: 3, event: asst("step one") },
      { seq: 3, time: 4, event: { type: "tool/call", callId: "c", name: "read", args: {} } },
      { seq: 4, time: 5, event: { type: "tool/result", callId: "c", name: "read", text: "x", isError: false } },
      { seq: 5, time: 6, event: asst("step two") },
      { seq: 6, time: 7, event: { type: "user/message", content: "second" } },
      { seq: 7, time: 8, event: { type: "tool/call", callId: "d", name: "read", args: {} } },
      { seq: 8, time: 9, event: asst("done") },
    ] as never as Parameters<typeof turnsOf>[0];
    const turns = turnsOf(records);
    expect(turns.map((t) => [t.role, t.message])).toEqual([["user", 0], ["assistant", 1], ["assistant", 1], ["user", 2], ["assistant", 3]]);
    // Same positions as the replay.
    const replayed = replayFromRecords(records as never).messages;
    for (const t of turns) expect(replayed[t.message].role).toBe(t.role);
    expect(replayed[1].content).toContain("step two");
  });
});
