import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

type Listener = (e: { sessionId: string; event: { type: string; data?: unknown } }) => void;
const listeners = new Set<Listener>();
const projections = new Set<(p: unknown) => void>();
const abort = vi.fn(async () => ({}));

vi.mock("@/lib/ipc/session", () => ({
  sessionClient: {
    onEvent: (cb: Listener) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    onProjection: (cb: (p: unknown) => void) => { projections.add(cb); return () => { projections.delete(cb); }; },
    abort: (...a: unknown[]) => abort(...(a as [])),
  },
}));

import { useSessionConversation } from "./useSessionConversation";

const emit = (type: string, data?: unknown) => listeners.forEach((l) => l({ sessionId: "chat-1", event: { type, data } }));

describe("useSessionConversation stop", () => {
  it("hands the stopped turn's tool calls and text to the adapter instead of dropping them", () => {
    const onTurnEnd = vi.fn();
    const { result } = renderHook(() => useSessionConversation({ sessionId: "chat-1", adapter: { onTurnEnd } }));
    act(() => {
      emit("turn/start");
      emit("assistant/chunk", { chunk: { type: "text-delta", text: "Looking…" } });
      emit("tool/call", { callId: "c1", name: "search_notes", args: { query: "x" } });
    });
    act(() => { result.current.stop(); });
    expect(abort).toHaveBeenCalledWith("chat-1");
    expect(onTurnEnd).toHaveBeenCalledTimes(1);
    const [reason, snapshot] = onTurnEnd.mock.calls[0];
    expect(reason).toBe("aborted");
    expect(snapshot.text).toBe("Looking…");
    expect(snapshot.toolCalls.map((t: { callId?: string; status: string }) => [t.callId, t.status])).toEqual([["c1", "done"]]);
    // The live view is cleared, and an idle stop persists nothing.
    expect(result.current.toolCalls).toEqual([]);
    act(() => { result.current.stop(); });
    expect(onTurnEnd).toHaveBeenCalledTimes(1);
  });

  it("also saves a stopped turn that only has reasoning so far", () => {
    const onTurnEnd = vi.fn();
    const { result } = renderHook(() => useSessionConversation({ sessionId: "chat-1", adapter: { onTurnEnd } }));
    act(() => {
      emit("turn/start");
      emit("assistant/chunk", { chunk: { type: "reasoning-delta", text: "Thinking it through" } });
    });
    act(() => { result.current.stop(); });
    expect(onTurnEnd).toHaveBeenCalledTimes(1);
    expect(onTurnEnd.mock.calls[0][1].thought).toBe("Thinking it through");
  });
});

describe("a queued message taken in mid-turn", () => {
  it("hands over the reply so far and starts the live reply again below it", () => {
    const onUserMessage = vi.fn(); const onTurnEnd = vi.fn();
    const { result } = renderHook(() => useSessionConversation({ sessionId: "chat-1", adapter: { onUserMessage, onTurnEnd } }));
    act(() => {
      emit("turn/start");
      emit("assistant/chunk", { chunk: { type: "text-delta", text: "Looking" } });
      emit("tool/call", { callId: "c1", name: "search_notes", args: {} });
      emit("tool/result", { callId: "c1", name: "search_notes", output: "x", ok: true });
      emit("user/message", { id: "q1", text: "use blue" });
    });
    const [message, before] = onUserMessage.mock.calls[0];
    expect(message).toEqual({ id: "q1", text: "use blue" });
    expect([before.text, before.toolCalls.length]).toEqual(["Looking", 1]);
    expect([result.current.isLoading, result.current.toolCalls.length]).toEqual([true, 0]);
    act(() => { emit("assistant/chunk", { chunk: { type: "text-delta", text: "Blue it is" } }); emit("turn/end", { reason: { kind: "stop" } }); });
    expect(onTurnEnd.mock.calls[0][1]).toMatchObject({ text: "Blue it is", toolCalls: [] });
  });
});

describe("waiting to send a request again", () => {
  const wait = (delayMs: number) => projections.forEach((l) => l({ sessionId: "chat-1", kind: "retry", data: { reason: "offline", attempt: 1, delayMs, resumeAt: Date.now() + delayMs } }));

  it("shows the wait, drops it once the next try starts, and on stop", () => {
    vi.useFakeTimers();
    try {
      const { result } = renderHook(() => useSessionConversation({ sessionId: "chat-1" }));
      act(() => { emit("turn/start"); wait(2_000); });
      expect(result.current.retry).toMatchObject({ reason: "offline" });
      // A later wait isn't cut short by the first one's timer.
      act(() => { vi.advanceTimersByTime(2_100); wait(30_000); vi.advanceTimersByTime(5_000); });
      expect(result.current.retry).toMatchObject({ delayMs: 30_000 });
      act(() => { vi.advanceTimersByTime(26_000); });
      expect(result.current.retry).toBeNull();
      act(() => { wait(30_000); });
      act(() => { result.current.stop(); });
      expect(result.current.retry).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});
