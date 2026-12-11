/**
 * runAgent retries transient provider failures (shared retry policy) but only while nothing has
 * streamed, never for non-transient errors, and stops when the caller aborts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  attempts: [] as (() => AsyncGenerator<unknown>)[],
  calls: 0,
  tools: new Map<string, { run: (input: Record<string, unknown>) => Promise<unknown> }>(),
}));

vi.mock("./providers", () => ({
  resolveProvider: async () => ({
    stream: () => {
      const next = h.attempts[Math.min(h.calls++, h.attempts.length - 1)];
      return next();
    },
  }),
}));
vi.mock("./tools", () => ({ toolsForAgent: () => ({}), allToolMap: () => h.tools }));
vi.mock("./token-breakdown", () => ({ computeBreakdown: () => ({}), scaleBreakdown: (b: unknown) => b }));
vi.mock("./ai-config", () => ({ getChatPersonalityId: () => null, getChatMaxSteps: () => 5, getChatTemperature: () => undefined }));
vi.mock("./personalities-registry", () => ({ getCachedPersonalitiesManifest: () => null }));

const { runAgent, userMessage } = await import("./agent");

const fails = (message: string) => async function* () { throw new Error(message); };
const answers = (text: string) => async function* () {
  yield { type: "text-delta", delta: text };
  yield { type: "finish", finishReason: "stop" };
};
const failsAfterOutput = (message: string) => async function* () {
  yield { type: "text-delta", delta: "partial" };
  throw new Error(message);
};

const run = async (signal?: AbortSignal) => {
  const events: { type: string; [k: string]: unknown }[] = [];
  const promise = runAgent([userMessage("hi")], (e) => events.push(e as never), signal);
  await vi.runAllTimersAsync();
  return { text: await promise, events };
};

beforeEach(() => { h.calls = 0; h.attempts = []; h.tools = new Map(); vi.useFakeTimers(); });
afterEach(() => vi.useRealTimers());

describe("runAgent retries", () => {
  it("recovers from a transient failure and reports the retry", async () => {
    h.attempts = [fails("503 Service Unavailable"), fails("fetch failed"), answers("hello")];
    const { text, events } = await run();
    expect(text).toBe("hello");
    expect(h.calls).toBe(3);
    expect(events.filter((e) => e.type === "retry").map((e) => [e.attempt, e.text])).toEqual([[1, "503 Service Unavailable"], [2, "fetch failed"]]);
    expect(events.at(-1)?.type).toBe("final");
  });

  it("does not retry a deterministic failure", async () => {
    h.attempts = [fails("401 invalid api key")];
    const { text, events } = await run();
    expect(h.calls).toBe(1);
    expect(text).toContain("invalid api key");
    expect(events.some((e) => e.type === "retry")).toBe(false);
    expect(events.at(-1)?.type).toBe("error");
  });

  it("does not retry once output has streamed, so nothing is shown twice", async () => {
    h.attempts = [failsAfterOutput("connection lost"), answers("again")];
    const { events } = await run();
    expect(h.calls).toBe(1);
    expect(events.some((e) => e.type === "retry")).toBe(false);
    expect(events.at(-1)?.type).toBe("error");
  });

  it("gives up after the retry budget and shows the connection hint", async () => {
    h.attempts = [fails("fetch failed")];
    const { text, events } = await run();
    expect(h.calls).toBe(6); // first attempt + 5 retries
    expect(events.filter((e) => e.type === "retry")).toHaveLength(5);
    expect(text).toContain("needs a connection");
  });

  it("stops retrying when the caller aborts", async () => {
    const ac = new AbortController();
    h.attempts = [fails("503 Service Unavailable")];
    const promise = runAgent([userMessage("hi")], undefined, ac.signal);
    await vi.advanceTimersByTimeAsync(0);
    ac.abort();
    await vi.runAllTimersAsync();
    expect(await promise).toBe("Stopped.");
    expect(h.calls).toBe(1);
  });
});

const callsTool = async function* () {
  yield { type: "tool-input-available", toolCallId: "c1", toolName: "lookup", input: {} };
  yield { type: "finish", finishReason: "tool-calls" };
};

describe("runAgent steps already done", () => {
  it("counts on from the steps a resumed task already took and keeps the same limit", async () => {
    h.attempts = [callsTool];
    const events: { type: string; [k: string]: unknown }[] = [];
    const promise = runAgent([userMessage("hi")], (e) => events.push(e as never), undefined, 3);
    await vi.runAllTimersAsync();
    const text = await promise;
    // Limit is 5: steps 4 and 5 run here, then the limit note.
    expect(h.calls).toBe(2);
    expect(events.filter((e) => e.type === "step").map((e) => e.step)).toEqual([4, 5]);
    expect(text).toContain("maximum of 5 steps");
  });

  it("stops at once when the steps already done reach the limit", async () => {
    h.attempts = [answers("never")];
    const promise = runAgent([userMessage("hi")], undefined, undefined, 5);
    await vi.runAllTimersAsync();
    expect(await promise).toContain("maximum of 5 steps");
    expect(h.calls).toBe(0);
  });
});

describe("runAgent stop during a round", () => {
  it("doesn't start the round's other tool calls once the task is stopped", async () => {
    const ac = new AbortController();
    const ran: string[] = [];
    h.tools = new Map([
      ["first", { run: async () => { ran.push("first"); ac.abort(); return { ok: true }; } }],
      ["second", { run: async () => { ran.push("second"); return { ok: true }; } }],
    ]);
    h.attempts = [async function* () {
      yield { type: "tool-input-available", toolCallId: "c1", toolName: "first", input: {} };
      yield { type: "tool-input-available", toolCallId: "c2", toolName: "second", input: {} };
      yield { type: "finish", finishReason: "tool-calls" };
    }];
    const events: { type: string; [k: string]: unknown }[] = [];
    const promise = runAgent([userMessage("hi")], (e) => events.push(e as never), ac.signal);
    await vi.runAllTimersAsync();
    await promise;
    expect(ran).toEqual(["first"]);
    expect(h.calls).toBe(1);
    expect(events.filter((e) => e.type === "tool").map((e) => e.tool)).toEqual(["first", "second"]);
    expect(events.at(-1)?.type).toBe("error");
  });
});

describe("runAgent resume points within a round", () => {
  it("offers a resume point after each call, holding the calls still to run", async () => {
    h.tools = new Map([
      ["create", { run: async () => ({ id: "t1" }) }],
      ["confirm", { run: async () => ({ ok: true }) }],
    ]);
    h.attempts = [
      async function* () {
        yield { type: "tool-input-available", toolCallId: "c1", toolName: "create", input: {} };
        yield { type: "tool-input-available", toolCallId: "c2", toolName: "confirm", input: {} };
        yield { type: "finish", finishReason: "tool-calls" };
      },
      answers("done"),
    ];
    const conversation = [userMessage("hi")];
    const seen: { step: unknown; partial: unknown; last: { role: string; parts: { state?: string; toolCallId?: string }[] } }[] = [];
    const promise = runAgent(conversation, (e) => {
      if (e.type === "step") seen.push({ step: e.step, partial: e.partial, last: structuredClone(conversation.at(-1)) as never });
    });
    await vi.runAllTimersAsync();
    expect(await promise).toBe("done");
    expect(seen.map((s) => [s.step, s.partial])).toEqual([[0, true], [1, undefined]]);
    expect(seen[0].last.role).toBe("assistant");
    expect(seen[0].last.parts.map((p) => [p.toolCallId, p.state])).toEqual([["c1", "output-available"], ["c2", "input-available"]]);
    expect(seen[1].last.parts.map((p) => p.toolCallId)).toEqual(["c1", "c2"]);
    // The resume point was only offered, not kept: the conversation has the one finished round.
    expect(conversation.filter((m) => m.role === "assistant")).toHaveLength(2);
  });

  it("resumes the last permitted round by running only the calls left, with no new model call", async () => {
    const ran: string[] = [];
    h.tools = new Map([
      ["create", { run: async () => { ran.push("create"); return { id: "t1" }; } }],
      ["confirm", { run: async () => { ran.push("confirm"); return { ok: true }; } }],
    ]);
    h.attempts = [answers("never")];
    const cutOff = {
      id: "a",
      role: "assistant" as const,
      parts: [
        { type: "tool-create", toolCallId: "c1", toolName: "create", state: "output-available" as const, input: {}, output: { type: "text", value: "{}" } },
        { type: "tool-confirm", toolCallId: "c2", toolName: "confirm", state: "input-available" as const, input: {} },
      ],
    };
    const conversation = [userMessage("hi"), cutOff];
    const events: { type: string; [k: string]: unknown }[] = [];
    // The limit is 5 and four rounds finished: this is the fifth, partly done.
    const promise = runAgent(conversation, (e) => events.push(e as never), undefined, 4);
    await vi.runAllTimersAsync();
    expect(await promise).toContain("maximum of 5 steps");
    expect(ran).toEqual(["confirm"]);
    expect(h.calls).toBe(0);
    expect(events.filter((e) => e.type === "step").map((e) => e.step)).toEqual([5]);
    const parts = conversation.at(-1)!.parts as { state?: string }[];
    expect(parts.map((p) => p.state)).toEqual(["output-available", "output-available"]);
  });

  it("reports a stop that arrives while the resumed calls run, even on the last round", async () => {
    const ac = new AbortController();
    h.tools = new Map([["confirm", { run: async () => { ac.abort(); return { cancelled: true }; } }]]);
    h.attempts = [answers("never")];
    const conversation = [
      userMessage("hi"),
      { id: "a", role: "assistant" as const, parts: [{ type: "tool-confirm", toolCallId: "c1", toolName: "confirm", state: "input-available" as const, input: {} }] },
    ];
    const promise = runAgent(conversation, undefined, ac.signal, 4);
    await vi.runAllTimersAsync();
    expect(await promise).not.toContain("maximum of 5 steps");
    expect((conversation.at(-1)!.parts as { state?: string }[])[0].state).toBe("output-available");
  });
});
