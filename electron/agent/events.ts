/**
 * AgentEvent — the only thing the loop emits. The session log is an append of
 * these events and every projection (live UI, replay, stats) is a fold over
 * them. See docs/plans/agent-engine-design.md §1.
 */
import type { CairnRef } from "../../shared/agent/cairn-ref";
import type { RetryReason } from "../../shared/agent/retry";
import type { AssistantMessage, JsonObject } from "@earendil-works/pi-ai";
import type { AskSpec } from "./gate";
import type { SessionUsageBreakdown } from "../../shared/agent/session-wire";
import type { GrantKind, RiskClass, Rule } from "./rules";

export type DecisionSource = "profile" | "plan" | "rule" | "doom" | "protected" | "default" | "mode" | "human" | "reviewer" | "timeout" | "abort" | "headless" | "hook";

export type TurnEndReason = "stop" | "aborted" | "error" | "max-steps" | "overflow";

/** An image the user attached; `data` is base64. */
export interface UserImage { mediaType: string; data: string; name?: string }

export type GoalPhase = "active" | "paused" | "blocked" | "complete";

/** A session's standing objective; the host keeps working on it until it is done or blocked. */
export interface GoalState {
  id: string;
  revision: number;
  objective: string;
  phase: GoalPhase;
  blockedReason?: string;
  roundsStarted: number;
  maxGoalRounds: number;
  createdAt: number;
  updatedAt: number;
}

/** A reminder: when it falls due the session is prompted with `prompt`. */
export interface ScheduleEntry {
  id: string;
  prompt: string;
  /** ISO time the reminder falls due. */
  at: string;
  kind: "after" | "at";
}

export type AgentEvent =
  | { type: "turn/start"; sessionId: string; profile: string }
  /** `blocked`: a hook refused this prompt. It stays in the user's transcript but must never reach a model, directly or through session search. */
  /** `context`: text only the model sees, appended to the prompt (hook output, mode reminders). Logged so replay rebuilds the same message. */
  /** `synthetic`: the engine wrote this prompt, not the user (a Stop hook asking for more work). The model sees it; the transcript and session search don't. */
  /** `agentAuthored`: the engine or the agent wrote this prompt (a goal round, a reminder, a subagent's task). Shown like any prompt, but never counted as something the user asked for. */
  | { type: "user/message"; content: string; images?: UserImage[]; blocked?: true; context?: string; synthetic?: true; agentAuthored?: true; /** Sent while the turn was running and taken in at a step: the id the sender queued it under. */ queuedId?: string }
  | { type: "assistant/delta"; text: string }
  | { type: "assistant/thinking"; text: string }
  /** `request`: what the request that produced this reply was made of (estimated tokens per part; see request-measure.ts). */
  | { type: "assistant/message"; message: AssistantMessage; request?: SessionUsageBreakdown }
  | { type: "tool/call"; callId: string; name: string; args: JsonObject; risk: RiskClass }
  | { type: "approval/asked"; ask: AskSpec }
  | { type: "approval/decided"; callId: string; approved: boolean; by: DecisionSource; reason?: string; ruleId?: string; grant?: GrantKind }
  /** `callId`: the approved call this grant came from. */
  | { type: "rule/added"; rule: Rule; callId?: string }
  /** `ref`: the note or task the result is about, when `text` was cut and no longer says. */
  | { type: "tool/result"; callId: string; name: string; text: string; isError: boolean; ref?: CairnRef }
  | { type: "auto/paused"; reason: string }
  /** Waiting before a failed request is sent again. No `maxAttempts` while offline, which is limited by time. */
  | { type: "retry"; reason: RetryReason; attempt: number; maxAttempts?: number; delayMs: number; error: string }
  | { type: "context/overflow" }
  /** A summary is being written; followed by `compaction`, or `compaction/failed` when none came of it. Display only. */
  | { type: "compaction/start"; tokensBefore: number }
  | { type: "compaction/failed" }
  | { type: "compaction"; summary: string; /** Model-only context kept beside the summary: facts and plans the fold took away. */ context?: string; keepCount: number; tokensBefore: number; trigger: "threshold" | "overflow" | "manual" }
  /** `auto`: named by the model after the first reply; never replaces a `user` title. Absent = user (older logs). */
  | { type: "session/title"; title: string; source?: "auto" | "user" }
  | { type: "goal/changed"; operation: "create" | "update" | "round" | "clear"; goal: GoalState | null }
  | { type: "schedule/changed"; operation: "add" | "fire" | "cancel"; schedule: ScheduleEntry }
  | { type: "error"; message: string }
  | { type: "turn/end"; reason: TurnEndReason };
