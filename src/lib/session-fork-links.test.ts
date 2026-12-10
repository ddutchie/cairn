import { describe, expect, it } from "vitest";
import type { ChatThread, CodingSessionSummary } from "@/types";
import { agentForksOfChat, forkOriginOf } from "./session-fork-links";

const coding = (id: string, patch: Partial<CodingSessionSummary> = {}): CodingSessionSummary => ({
  id, projectId: "p1", taskTitle: `Session ${id}`, taskId: null, cwd: "/repo", mode: "execute",
  planNoteId: null, planContent: null, status: "exited", spawnedAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", ...patch,
});
const thread = (id: string, title: string) => ({ id, title, workspaceId: "w1", projectId: "p1" }) as ChatThread;

describe("agentForksOfChat", () => {
  it("lists the agent sessions forked from a chat, newest first", () => {
    const history = [
      coding("a", { forkedFrom: "chat-t1", updatedAt: "2026-12-01T00:00:00Z" }),
      coding("b", { forkedFrom: "chat-t1", updatedAt: "2026-12-03T00:00:00Z" }),
      coding("c", { forkedFrom: "chat-t2" }),
      coding("d"),
    ];
    expect(agentForksOfChat("t1", history).map((s) => s.id)).toEqual(["b", "a"]);
    expect(agentForksOfChat("t3", history)).toEqual([]);
  });
});

describe("forkOriginOf", () => {
  const threads = [thread("t1", "Routing ideas")];
  const history = [coding("src", { taskTitle: "Original" })];

  it("resolves a chat origin", () => {
    expect(forkOriginOf(coding("x", { forkedFrom: "chat-t1" }), threads, history)).toEqual({ kind: "chat", threadId: "t1", title: "Routing ideas" });
  });

  it("resolves a coding origin", () => {
    expect(forkOriginOf(coding("x", { forkedFrom: "src" }), threads, history)).toEqual({ kind: "coding", sessionId: "src", title: "Original" });
  });

  it("is null when not a fork, or when the source is gone", () => {
    expect(forkOriginOf(coding("x"), threads, history)).toBeNull();
    expect(forkOriginOf(undefined, threads, history)).toBeNull();
    expect(forkOriginOf(coding("x", { forkedFrom: "chat-deleted" }), threads, history)).toBeNull();
    expect(forkOriginOf(coding("x", { forkedFrom: "gone" }), threads, history)).toBeNull();
  });
});
