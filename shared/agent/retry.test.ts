import { isRetryableAssistantError, retryDelayMs as piRetryDelayMs } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import { abortableSleep, createRetryPlan, DEFAULT_RETRY, isRetryableErrorMessage, requestedDelayMs, retryDelayMs, retryNoticeText, unreachableKind, withJitter, type RetryFailure } from "./retry";

const CORPUS = [
  "503 Service Unavailable", "429 Too Many Requests", "rate_limit_exceeded", "Overloaded", "fetch failed",
  "getaddrinfo ENOTFOUND api.example.com", "socket hang up", "request timed out", "stream ended before message_stop",
  "Provider returned error", "ResourceExhausted: try later", "You can retry your request",
  "insufficient_quota", "Monthly usage limit reached", "billing hard limit reached 429", "quota exceeded (503)",
  "401 invalid api key", "400 bad request: unknown parameter", "context length exceeded", "model not found", "",
];

describe("retry classification", () => {
  it("agrees with pi-ai on a corpus (drift check when pi-ai is upgraded)", () => {
    for (const errorMessage of CORPUS) {
      const pi = isRetryableAssistantError({ stopReason: "error", errorMessage } as never);
      expect([errorMessage, isRetryableErrorMessage(errorMessage)]).toEqual([errorMessage, pi]);
    }
  });

  it("never retries quota or billing exhaustion, even alongside a transient-looking code", () => {
    expect(isRetryableErrorMessage("429 insufficient_quota")).toBe(false);
  });

  it("treats a missing message as not retryable", () => {
    expect(isRetryableErrorMessage(undefined)).toBe(false);
  });
});

describe("backoff", () => {
  it("doubles from the base and caps at the ceiling, like pi-ai", () => {
    expect([1, 2, 3, 4, 5, 6].map((n) => retryDelayMs(DEFAULT_RETRY, n))).toEqual([500, 1000, 2000, 4000, 8000, 10_000]);
    for (const n of [1, 3, 9]) expect(retryDelayMs(DEFAULT_RETRY, n)).toBe(piRetryDelayMs(DEFAULT_RETRY, n));
  });

  it("jitters within ±10%", () => {
    expect(withJitter(1000, () => 0)).toBe(900);
    expect(withJitter(1000, () => 1)).toBe(1100);
    expect(withJitter(1000, () => 0.5)).toBe(1000);
  });

  it("a sleep ends early on abort", async () => {
    const ac = new AbortController();
    const started = Date.now();
    const p = abortableSleep(5000, ac.signal);
    ac.abort();
    await p;
    expect(Date.now() - started).toBeLessThan(1000);
    await abortableSleep(5000, ac.signal);
  });
});

describe("what the provider asked for", () => {
  it("reads headers: milliseconds first, then seconds or a date", () => {
    expect(requestedDelayMs({ "retry-after-ms": "250", "retry-after": "9" }, "")).toBe(250);
    expect(requestedDelayMs({ "retry-after": "7" }, "")).toBe(7000);
    expect(requestedDelayMs({ "retry-after": "Fri, 25 Dec 2026 10:00:30 GMT" }, "", Date.parse("2026-12-25T10:00:00Z"))).toBe(30_000);
    expect(requestedDelayMs({ "retry-after": "Fri, 25 Dec 2026 09:00:00 GMT" }, "", Date.parse("2026-12-25T10:00:00Z"))).toBe(0);
    expect(requestedDelayMs({ "retry-after": "soon" }, "")).toBeUndefined();
  });

  it("reads the error body when there is no header", () => {
    expect(requestedDelayMs(undefined, '{"error":{"details":[{"retryDelay": "34.5s"}]}}')).toBe(34_500);
    expect(requestedDelayMs(undefined, '{"error":{"message":"{\\n \\"retryDelay\\": \\"8s\\"}"}}')).toBe(8000);
    expect(requestedDelayMs({}, "Rate limit reached. Please try again in 7m12.5s. Visit ...")).toBe(432_500);
    expect(requestedDelayMs({}, "Please try again in 350ms.")).toBe(350);
    expect(requestedDelayMs({}, "Overloaded, try again in a moment")).toBeUndefined();
  });
});

describe("retry plan", () => {
  const steps = (failure: RetryFailure, policy = DEFAULT_RETRY) => {
    const plan = createRetryPlan(policy, () => 0.5);
    const out = [];
    for (let s = plan.next(failure); s; s = plan.next(failure)) out.push(s);
    return out;
  };
  const total = (failure: RetryFailure) => steps(failure).reduce((n, s) => n + s.delayMs, 0);

  it("gives a passing error 5 tries and a busy provider 10", () => {
    expect(steps({ message: "fetch failed" })).toHaveLength(5);
    expect(steps({ message: "503 overloaded" })).toHaveLength(10);
    expect(total({ message: "503 overloaded" })).toBeGreaterThan(60_000);
    expect(steps({ message: "401 invalid api key" })).toEqual([]);
    expect(steps({ message: "fetch failed", offline: true }, { ...DEFAULT_RETRY, enabled: false })).toEqual([]);
  });

  it("never comes back earlier than asked", () => {
    for (const r of [0, 0.5, 1]) {
      expect(createRetryPlan(DEFAULT_RETRY, () => r).next({ message: "429", requestedMs: 40_000 })?.delayMs).toBeGreaterThanOrEqual(40_000);
    }
  });

  it("gives up at once when asked to wait longer than 15 minutes, and after an hour in all", () => {
    expect(steps({ message: "429", requestedMs: 3 * 3_600_000 })).toEqual([]);
    expect(steps({ message: "429", requestedMs: 14 * 60_000 })).toHaveLength(4);
  });

  it("waits about an hour while offline, at most 30s at a time, with no count", () => {
    const offline = steps({ message: "getaddrinfo ENOTFOUND api.example.com", offline: true });
    expect(offline.slice(0, 6).map((s) => s.delayMs)).toEqual([2000, 4000, 8000, 16_000, 30_000, 30_000]);
    expect(offline.every((s) => s.maxAttempts === undefined && s.reason === "offline")).toBe(true);
    expect(total({ message: "ENETDOWN", offline: true })).toBeGreaterThan(59 * 60_000);
  });

  it("counts each reason on its own", () => {
    const plan = createRetryPlan(DEFAULT_RETRY);
    for (let i = 0; i < 20; i++) plan.next({ message: "ENETDOWN", offline: true });
    expect(plan.next({ message: "fetch failed" })).toMatchObject({ reason: "error", attempt: 1, maxAttempts: 5 });
  });

  it("waits out Gemini's per-minute limit, which it words as a billing problem, but not a daily one", () => {
    const message = (quota: string) => `{"error":{"message":"You exceeded your current quota, please check your plan and billing details.","details":[{"quotaId":"${quota}"},{"retryDelay":"20s"}]}}`;
    const next = (quota: string) => createRetryPlan(DEFAULT_RETRY).next({ message: message(quota), requestedMs: 20_000 });
    expect(next("GenerateRequestsPerMinutePerProject")).toMatchObject({ reason: "busy" });
    expect(next("GenerateRequestsPerDayPerProject")).toBeNull();
    expect(createRetryPlan(DEFAULT_RETRY).next({ message: "429 insufficient_quota", requestedMs: 1000 })).toBeNull();
  });

  it("tells a dead network from an unknown host", () => {
    expect(unreachableKind("Connection error.: connect ENETUNREACH 1.1.1.1:443")).toBe("certain");
    expect(unreachableKind("Connection error.: getaddrinfo ENOTFOUND api.example.com")).toBe("unknown-host");
    expect(unreachableKind("Connection error.: connect ECONNREFUSED 127.0.0.1:8000")).toBeUndefined();
  });

  it("says why it waits and until when", () => {
    const resumeAt = new Date(2026, 11, 25, 10, 42).getTime();
    expect(retryNoticeText({ reason: "offline", attempt: 5, delayMs: 30_200, resumeAt })).toBe("Can't reach the model. Trying again in 30s.");
    expect(retryNoticeText({ reason: "busy", attempt: 1, delayMs: 600_000, resumeAt })).toMatch(/^The model is busy\. Trying again at .*10[:.]42/);
    expect(retryNoticeText({ reason: "error", attempt: 1, delayMs: 200, resumeAt }, false)).toBe("The request failed, waiting to try again");
  });
});
