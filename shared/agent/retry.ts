/**
 * Retry policy for a failed model request, shared by the desktop engine loop and the mobile chat loop
 * so both treat the same errors as transient and back off the same way. Pure TypeScript: no Node, no
 * provider SDK, so it runs under Hermes too.
 *
 * Classification is by error text because that is all a provider failure reliably carries across
 * transports. The patterns mirror `@earendil-works/pi-ai`'s `isRetryableAssistantError`
 * (shared/agent/retry.test.ts keeps the two in step).
 */

export interface RetryPolicy {
  enabled: boolean;
  /** Retries after the first attempt. */
  maxRetries: number;
  /** Retries while the provider says it is busy or limiting requests. Default: `maxRetries`. */
  maxBusyRetries?: number;
  baseDelayMs: number;
  /** Ceiling for the doubled delay. */
  maxAgentDelayMs?: number;
}

/** 5 retries, 500 ms doubling, capped at 10 s; 10 (about a minute) while the provider is busy. */
export const DEFAULT_RETRY: RetryPolicy = { enabled: true, maxRetries: 5, maxBusyRetries: 10, baseDelayMs: 500, maxAgentDelayMs: 10_000 };

const DEFAULT_MAX_DELAY_MS = 60_000;

/** Account or billing limits are deterministic: retrying only burns time. */
const NON_RETRYABLE = new RegExp([
  "GoUsageLimitError", "FreeUsageLimitError", "Monthly usage limit reached", "available balance",
  "insufficient_quota", "out of budget", "quota exceeded", "billing",
].join("|"), "i");

const RETRYABLE = new RegExp([
  "overloaded", "currently experiencing high demand", "rate.?limit", "too many requests",
  "429", "500", "502", "503", "504", "520", "524",
  "service.?unavailable", "server.?error", "internal.?error",
  "provider.?returned.?error", "exceeded request buffer limit while retrying upstream",
  "network.?error", "connection.?error", "connection.?refused", "connection.?lost", "other side closed",
  "fetch failed", "getaddrinfo", "ENOTFOUND", "EAI_AGAIN", "upstream.?connect", "reset before headers",
  "socket hang up", "socket connection was closed", "timed? out", "timeout", "terminated",
  "websocket.?closed", "websocket.?error",
  "ended without", "stream ended before message_stop", "stream ended before a terminal response event", "http2 request did not get a response",
  "retry delay", "you can retry your request", "try your request again", "please retry your request",
  "ResourceExhausted",
].join("|"), "i");

/** Whether a failure message looks transient (provider load, rate limit, dropped connection). */
export function isRetryableErrorMessage(message: string | undefined): boolean {
  if (!message) return false;
  return !NON_RETRYABLE.test(message) && RETRYABLE.test(message);
}

/** Delay before retry number `attempt` (1-based): base × 2^(attempt-1), capped. */
export function retryDelayMs(policy: RetryPolicy, attempt: number): number {
  const delay = policy.baseDelayMs * 2 ** Math.max(0, attempt - 1);
  const safe = Number.isSafeInteger(delay) ? delay : Number.MAX_SAFE_INTEGER;
  return Math.min(safe, policy.maxAgentDelayMs ?? DEFAULT_MAX_DELAY_MS);
}

/** ±10% so many clients hitting one overloaded provider do not retry in lockstep. */
export function withJitter(ms: number, random: () => number = Math.random): number {
  return Math.round(ms * (1 + (random() * 2 - 1) * 0.1));
}

/** Resolves after `ms`, or immediately when `signal` aborts. */
export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() { clearTimeout(timer); signal?.removeEventListener("abort", done); resolve(); }
    signal?.addEventListener("abort", done, { once: true });
  });
}

/** The longest wait a provider may ask for. A longer one means "come back later", so the turn ends. */
export const MAX_REQUESTED_DELAY_MS = 15 * 60_000;
/** The most one request waits in total. Counts time spent waiting, so a laptop asleep all night still gets its tries. */
export const MAX_TOTAL_WAIT_MS = 60 * 60_000;
const OFFLINE_BASE_MS = 2_000;
const OFFLINE_MAX_MS = 30_000;

const BUSY = /overloaded|high demand|rate.?limit|too many requests|\b(?:429|503|529)\b|service.?unavailable|ResourceExhausted/i;

/**
 * How long the provider asked to wait, from its response headers or, for providers that only say
 * it in the error body (Gemini's `retryDelay`, "try again in 7m12s"), from the message.
 */
export function requestedDelayMs(headers: Record<string, string> | undefined, message: string | undefined, now = Date.now()): number | undefined {
  const ms = Number.parseFloat(headers?.["retry-after-ms"] ?? "");
  if (ms >= 0) return ms;
  const after = headers?.["retry-after"]?.trim();
  if (after) {
    const delay = /^[\d.]+$/.test(after) ? Number.parseFloat(after) * 1000 : Date.parse(after) - now;
    if (Number.isFinite(delay)) return Math.max(0, delay);
  }
  const google = googleRetryDelayMs(message);
  if (google !== undefined) return google;
  const spoken = /try again in ((?:[\d.]+\s?(?:ms|h|m|s)\s?)+)/i.exec(message ?? "")?.[1];
  if (!spoken) return undefined;
  const unit = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 } as const;
  let total = 0;
  for (const [, n, u] of spoken.matchAll(/([\d.]+)\s?(ms|h|m|s)/gi)) total += Number.parseFloat(n) * unit[u.toLowerCase() as keyof typeof unit];
  return Number.isFinite(total) ? total : undefined;
}

function googleRetryDelayMs(message: string | undefined): number | undefined {
  const seconds = /retryDelay\\*"\s*:\s*\\*"([\d.]+)s/.exec(message ?? "")?.[1];
  return seconds === undefined ? undefined : Number.parseFloat(seconds) * 1000;
}

/** Gemini words a per-minute limit as a quota and billing problem, but says when to retry; a daily one stays final. */
function isGoogleMinuteLimit(message: string | undefined): boolean {
  return googleRetryDelayMs(message) !== undefined && !/PerDay/i.test(message ?? "");
}

/**
 * Whether a failure says there was no way to the provider's host. `certain`: this machine has no
 * route or no DNS. `unknown-host` can as well be a mistyped address or a machine that is switched off.
 */
export function unreachableKind(message: string | undefined): "certain" | "unknown-host" | undefined {
  if (/EAI_AGAIN|ENETUNREACH|ENETDOWN/.test(message ?? "")) return "certain";
  if (/ENOTFOUND|EHOSTUNREACH/.test(message ?? "")) return "unknown-host";
  return undefined;
}

/** Why a request is being tried again: a passing error, a busy provider, or no way to reach it. */
export type RetryReason = "error" | "busy" | "offline";

export interface RetryFailure {
  message: string | undefined;
  /** What the provider asked for (`requestedDelayMs`). */
  requestedMs?: number;
  /** There is no network path to the provider right now. */
  offline?: boolean;
}

export interface RetryStep {
  reason: RetryReason;
  /** Counted per reason. */
  attempt: number;
  /** Absent while offline, which is limited by time instead. */
  maxAttempts?: number;
  delayMs: number;
}

/** The waits for one request. `next` says how long to wait after a failure, or null to give up. */
export function createRetryPlan(policy: RetryPolicy, random: () => number = Math.random): { next(failure: RetryFailure): RetryStep | null } {
  const attempts: Record<RetryReason, number> = { error: 0, busy: 0, offline: 0 };
  let waited = 0;
  return {
    next({ message, requestedMs, offline }) {
      if (!policy.enabled) return null;
      if (!offline && !isRetryableErrorMessage(message) && !isGoogleMinuteLimit(message)) return null;
      const reason: RetryReason = offline ? "offline" : requestedMs !== undefined || BUSY.test(message ?? "") ? "busy" : "error";
      const maxAttempts = reason === "offline" ? undefined : reason === "busy" ? policy.maxBusyRetries ?? policy.maxRetries : policy.maxRetries;
      const attempt = ++attempts[reason];
      if (maxAttempts !== undefined && attempt > maxAttempts) return null;
      if (requestedMs !== undefined && requestedMs > MAX_REQUESTED_DELAY_MS) return null;
      const backoff = reason === "offline"
        ? Math.min(OFFLINE_BASE_MS * 2 ** Math.min(attempt - 1, 10), OFFLINE_MAX_MS)
        : retryDelayMs(policy, attempt);
      // Never earlier than asked.
      const delayMs = Math.max(withJitter(backoff, random), Math.ceil((requestedMs ?? 0) * (1 + random() * 0.1)));
      if (waited + delayMs > MAX_TOTAL_WAIT_MS) return null;
      waited += delayMs;
      return { reason, attempt, ...(maxAttempts !== undefined ? { maxAttempts } : {}), delayMs };
    },
  };
}

/** A wait in progress, as the UI shows it. */
export interface RetryNotice {
  reason: RetryReason;
  attempt: number;
  maxRetries?: number;
  delayMs: number;
  /** When the next try starts (epoch ms). */
  resumeAt: number;
}

const RETRY_CAUSE: Record<RetryReason, string> = {
  offline: "Can't reach the model",
  busy: "The model is busy",
  error: "The request failed",
};

/** "Can't reach the model. Trying again in 30s." Without `when`, for places that aren't updated as time passes. */
export function retryNoticeText(notice: RetryNotice, when = true): string {
  const cause = RETRY_CAUSE[notice.reason];
  if (!when) return `${cause}, waiting to try again`;
  const at = notice.delayMs >= 90_000
    ? `at ${new Date(notice.resumeAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`
    : `in ${Math.max(1, Math.round(notice.delayMs / 1000))}s`;
  return `${cause}. Trying again ${at}.`;
}
