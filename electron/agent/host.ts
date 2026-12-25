/**
 * AgentHost: the one place sessions live. Owns per-session state (history,
 * rules, abort), runs turns through `runTurn`, appends every event to the
 * session log before forwarding it, and exposes the operations the IPC layer
 * needs (prompt / abort / answer an approval / recover pending asks / replay).
 *
 * No Electron imports: the transport is injected as `send`, so the host is
 * testable with a faux model. See docs/plans/agent-engine-design.md.
 */
import type { AssistantMessage, Message } from "@earendil-works/pi-ai";
import type { LoadSessionMessagesResult } from "../../shared/agent/session-wire";
import { makeSessionProjection, type SessionProjection } from "../../shared/agent/session-projection";
import type { SessionEventEnvelope } from "../../shared/agent/session-event";
import { copyOutputs, saveOutput } from "./tool-output";
import { applyCompaction, buildContextView, canCompact, PreparedSummary, renderTranscript, compactHistory, compactionThreshold, pruneImages, pruneToolResults } from "./context";
import type { AgentEvent, GoalPhase, GoalState, ScheduleEntry, UserImage } from "./events";
import { Gate, type AskSpec, type HumanDecision } from "./gate";
import type { TurnHooks } from "./hooks";
import { runTurn, type Profile, type QueuedInput, type StreamFn } from "./loop";
import type { CapturedRequest } from "./request-capture";
import { createRouteStream, reasoningOption, type ModelRoute, type RoutedStream } from "./provider";
import { createModelReviewer, createReviewerState, type Reviewer, type ReviewerState } from "./reviewer";
import { createRuleStore, type GrantKind, type Rule, type RuleStore } from "./rules";
import { createAdapter, failedTurnEnd } from "./session/adapter";
import { createTraceAdapter } from "./session/trace";
import type { AgentTool } from "./tool-types";
import { deriveTitle, foldGoal, foldSchedules, foldState, titleInputs, userTitle, type TitleInputs } from "./session/history";
import { listSessions, openSession, readSession, sessionDir, type SessionWriter } from "./session/log";
import { replayFromRecords } from "./session/replay";
import type { SessionRecord } from "./session/format";
import { forkSessionLog, type ForkOptions } from "./session/fork";
import { rm } from "node:fs/promises";

/** `/compact` keeps about one exchange verbatim; automatic compaction keeps more. */
const MANUAL_KEEP_RECENT_TOKENS = 4_000;

export type HostChannel = "session:event" | "session:projection";
export type HostSend = (channel: HostChannel, payload: SessionEventEnvelope | SessionProjection) => void;

export interface HostDeps {
  /** Directory holding one folder per session log. */
  root: string;
  send: HostSend;
  /** Rules that apply to every session (presets, user rules). */
  globalRules?: (sessionId: string) => readonly Rule[];
  /** Resolve live permissions without changing the turn's cached prompt or toolset. Children use their parent's settings. */
  resolveProfile?: (sessionId: string, base: Profile) => Profile;
  /** A grant the human scoped to "workspace": persist it beyond this session. */
  onWorkspaceGrant?: (sessionId: string, rule: Rule) => void;
  /** Override the model transport (tests inject a faux one). */
  routeStream?: (route: ModelRoute) => RoutedStream;
  /**
   * Runs before any request leaves for `route`; throws to stop it (the per-host
   * ask in `electron/lib/ai-consent.ts`). `unattended` is true for an
   * automation run, which may have nobody to ask.
   */
  consent?: (route: ModelRoute, opts: { unattended: boolean }) => Promise<void>;
  reviewer?: Reviewer;
  askTtlMs?: number;
  /** Runs before a session is first opened in memory (e.g. import a retired log). */
  beforeOpen?: (id: string) => Promise<void>;
  /** Reads a note's current content, so note writes can refresh a live plan view. */
  readNote?: (noteId: string) => string | undefined;
  /** Whether this route may write a summary in the background. Off by default: a local server would slow the reply down. */
  backgroundSummaries?: (route: ModelRoute) => boolean;
  /** Called for each `approval/asked`, e.g. to raise a desktop notification. */
  onAsk?: (ask: AskSpec) => void;
  /** Each settled assistant message (e.g. to record token usage). */
  onAssistantMessage?: (sessionId: string, message: AssistantMessage) => void;
  /** Each request as it goes to the provider (the request capture, see request-capture.ts). */
  onRequest?: (sessionId: string, request: CapturedRequest) => void;
}

/** Something true now that can change during a session (the date, the open project). */
export interface ContextFact { label: string; value: string }

export interface PromptRequest {
  sessionId: string;
  prompt: string;
  /** Text only the model sees, sent with this prompt (see `TurnOptions.context`). */
  context?: string;
  /**
   * Context the model should always be able to see (an approved plan). Each entry is sent with
   * the prompt only while the model's view of the conversation doesn't already hold it: once at
   * first, and again after a compaction folds it away.
   */
  standingContext?: readonly string[];
  /**
   * Facts sent when they differ from what the conversation last said, so an unchanged one costs
   * nothing and a changed one is appended without touching what the provider has cached. Read at
   * each turn: goal rounds and reminders reuse a request that may be days old.
   */
  currentFacts?: () => readonly ContextFact[];
  images?: readonly UserImage[];
  cwd: string;
  profile: Profile;
  route: ModelRoute;
  systemPrompt: string;
  tools: readonly AgentTool[];
  reasoningEffort?: string;
  temperature?: number;
  maxSteps?: number;
  /** Fixed title to record (e.g. a coding-session task title). */
  title?: string;
  /** Set for a subagent: its events are shown as traces under this session, and it asks through it. */
  parentSession?: string;
  hooks?: TurnHooks;
  /** Aborts this turn (a subagent stops when its parent does). */
  signal?: AbortSignal;
  /** The engine or the agent wrote this prompt (a goal round, a reminder); it is not a user request. */
  agentAuthored?: boolean;
}

export interface PromptOutcome {
  /** The last assistant text of the turn. */
  text: string;
  reason: string;
}

/** Continuation rounds a goal gets unless the model asks for another number. */
const DEFAULT_GOAL_ROUNDS = 10;
const GOAL_CONTINUE = (objective: string) =>
  `Continue working toward the goal: ${objective}\nWhen it is met call update_goal with phase "complete"; if you cannot proceed call it with phase "blocked" and a blockedReason.`;
/** How long a reminder waits when its session is mid-turn before trying again. */
const REMINDER_RETRY_MS = 1_000;

export interface ChildInfo { id: string; label: string; running: boolean }

/** The history as each request sends it: old bulky tool output and images stubbed. */
const requestView = (messages: Message[]): Message[] => pruneImages(pruneToolResults(messages));

const factStart = (label: string) => `<session_context>\n${label}: `;
const renderFact = (f: ContextFact) => `${factStart(f.label)}${f.value}\n</session_context>`;

/** Whether the newest thing the conversation says about this fact is its current value. */
function isLatestFact(history: readonly Message[], fact: ContextFact): boolean {
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (m.role !== "user") continue;
    const text = typeof m.content === "string" ? m.content : m.content.map((b) => (b.type === "text" ? b.text : "")).join("\n");
    const at = text.lastIndexOf(factStart(fact.label));
    if (at >= 0) return text.startsWith(renderFact(fact), at);
  }
  return false;
}

/** This turn's context: changed facts and standing entries the model can't currently see, then the per-turn text. */
export function turnContext(history: readonly Message[], req: Pick<PromptRequest, "context" | "standingContext" | "currentFacts">): string | undefined {
  const visible = (text: string) => history.some((m) => m.role === "user"
    && (typeof m.content === "string" ? m.content.includes(text) : m.content.some((b) => b.type === "text" && b.text.includes(text))));
  const facts = (req.currentFacts?.() ?? []).filter((f) => !isLatestFact(history, f)).map(renderFact);
  const parts = [...facts, ...(req.standingContext ?? []).filter((text) => text && !visible(text)), req.context ?? ""].filter(Boolean);
  return parts.join("\n\n") || undefined;
}

interface Session {
  id: string;
  history: Message[];
  rules: RuleStore;
  doomAcked: Set<string>;
  reviewerState: ReviewerState;
  writer: SessionWriter;
  adapt: (event: AgentEvent) => ReturnType<ReturnType<typeof createAdapter>>;
  parent?: string;
  records: SessionRecord[];
  controller?: AbortController;
  /** Serializes turns of one session. */
  running: boolean;
  /** The last request, so a reminder can prompt the session the same way. */
  lastReq?: PromptRequest;
  timers: Map<string, ReturnType<typeof setTimeout>>;
  /** A summary being written ahead of the next compaction. */
  prepared: PreparedSummary;
  /** Things that happened while the model wasn't looking (finished jobs); shown at the next turn. */
  notices: string[];
}

/** Another turn is live on this session. It sends its own turn/end. */
export class SessionBusyError extends Error {
  constructor() { super("Session is busy — already running."); }
}

export class AgentHost {
  readonly gate = new Gate();
  private readonly sessions = new Map<string, Session>();
  private readonly opening = new Map<string, Promise<Session>>();
  /** Messages the user has queued per session, for the running turn to take (see `setInbox`). */
  private readonly inboxes = new Map<string, readonly QueuedInput[]>();
  /**
   * Asks whose grant the human scoped to the workspace, awaiting the resulting rule. Keyed by the
   * session the ask was shown under (a subagent asks through its parent) and the call.
   */
  private readonly workspaceGrantCalls = new Set<string>();

  constructor(private readonly deps: HostDeps) {
    if (deps.onAsk) this.gate.onAsk(deps.onAsk);
  }

  // ── lifecycle ─────────────────────────────────────────────────────────

  private open(id: string, cwd: string, parent?: string): Promise<Session> {
    const existing = this.sessions.get(id);
    if (existing) return Promise.resolve(existing);
    let pending = this.opening.get(id);
    if (!pending) {
      pending = (async () => {
        await this.deps.beforeOpen?.(id);
        const { writer, existing: log } = await openSession(this.deps.root, { id, cwd, parentId: parent });
        const records = log?.records ?? [];
        const state = foldState(records);
        const session: Session = {
          id,
          history: buildContextView(records),
          // Grants persist in the log, so "always allow" survives restarts.
          rules: createRuleStore(state.rules),
          doomAcked: new Set(),
          reviewerState: createReviewerState(),
          writer,
          adapt: (log?.header.parentId ?? parent) ? createTraceAdapter(log?.header.parentId ?? parent!, id) : createAdapter(id, Date.now, this.deps.readNote),
          parent: log?.header.parentId ?? parent,
          records: [...records],
          running: false,
          timers: new Map(),
          notices: [],
          prepared: new PreparedSummary(),
        };
        this.sessions.set(id, session);
        for (const entry of foldSchedules(records)) this.arm(session, entry);
        return session;
      })().finally(() => this.opening.delete(id));
      this.opening.set(id, pending);
    }
    return pending;
  }

  /**
   * Start `to` as a copy of `from`'s conversation. Refused mid-turn, when a copy could end on a
   * tool call with no result.
   */
  async fork(opts: ForkOptions): Promise<number> {
    if (this.isRunning(opts.from)) throw new Error("The session is still working. Fork it when the turn has finished.");
    if (this.sessions.has(opts.to) || this.opening.has(opts.to)) throw new Error(`Session ${opts.to} already exists.`);
    const copied = await forkSessionLog(this.deps.root, opts);
    await copyOutputs(this.deps.root, opts.from, opts.to);
    return copied;
  }

  isRunning(id: string): boolean { return this.sessions.get(id)?.running === true; }
  runningIds(): string[] { return [...this.sessions.values()].filter((s) => s.running).map((s) => s.id); }

  /**
   * What the user has queued for a session, replacing what was queued before. A turn takes these at
   * its next step; those it doesn't get to are dropped when it ends, because the window that queued
   * them still holds them and sends them as prompts.
   */
  setInbox(id: string, messages: readonly QueuedInput[]): void {
    if (messages.length) this.inboxes.set(id, messages); else this.inboxes.delete(id);
  }

  private takeInbox(id: string): readonly QueuedInput[] {
    const messages = this.inboxes.get(id) ?? [];
    this.inboxes.delete(id);
    return messages;
  }

  abort(id: string): void {
    this.sessions.get(id)?.controller?.abort();
    this.gate.cancelSession(id);
  }

  /** Forget in-memory state and cancel anything pending; the log stays. */
  release(id: string): void {
    this.abort(id);
    this.sessions.get(id)?.prepared.drop();
    for (const t of this.sessions.get(id)?.timers.values() ?? []) clearTimeout(t);
    this.sessions.delete(id);
    this.inboxes.delete(id);
  }

  /** Delete the session's log as well, and its subagents'. */
  async destroy(id: string): Promise<void> {
    for (const child of await this.listChildren(id)) {
      this.release(child.id);
      await rm(sessionDir(this.deps.root, child.id), { recursive: true, force: true });
    }
    this.release(id);
    await rm(sessionDir(this.deps.root, id), { recursive: true, force: true });
  }

  // ── approvals ─────────────────────────────────────────────────────────

  respondTool(sessionId: string, callId: string, nonce: string | undefined, decision: { approved: boolean; grant?: "session" | "command" | "workspace" }): boolean {
    if (!nonce) return false;
    const grant: GrantKind | undefined = decision.grant === "command" ? "command" : decision.grant ? "tool" : undefined;
    const human: HumanDecision = { approved: decision.approved, ...(grant ? { grant } : {}) };
    // Marked before the gate resolves: the turn can log the resulting rule in the same tick.
    const key = `${sessionId}::${callId}`;
    const workspace = decision.approved && decision.grant === "workspace";
    if (workspace) this.workspaceGrantCalls.add(key);
    const resolved = this.gate.resolve(sessionId, callId, nonce, human);
    if (!resolved && workspace) this.workspaceGrantCalls.delete(key);
    return resolved;
  }

  /** Asks still waiting, so a reloaded renderer can redraw its cards. */
  pendingAsks(sessionId: string): AskSpec[] { return this.gate.pending(sessionId); }

  // ── turns ─────────────────────────────────────────────────────────────

  async prompt(req: PromptRequest): Promise<PromptOutcome> {
    const session = await this.open(req.sessionId, req.cwd, req.parentSession);
    if (session.running) throw new SessionBusyError();
    session.running = true;
    session.lastReq = req;
    // Notices travel as model-only context, so the logged prompt stays what was actually asked.
    const notices = session.notices.splice(0).map((n) => `<notice>${n}</notice>`).join("\n");
    try {
      let outcome = await this.runTurnOnce(session, notices ? { ...req, context: [notices, req.context ?? ""].filter(Boolean).join("\n\n") } : req);
      // A standing goal keeps the session going until it is met, blocked or out of rounds.
      while (!session.parent && outcome.reason === "stop" && !req.signal?.aborted) {
        const goal = foldGoal(session.records);
        if (!goal || goal.phase !== "active" || goal.roundsStarted >= goal.maxGoalRounds) break;
        await this.record(session, { type: "goal/changed", operation: "round", goal: { ...goal, roundsStarted: goal.roundsStarted + 1, revision: goal.revision + 1, updatedAt: Date.now() } });
        outcome = await this.runTurnOnce(session, { ...req, prompt: GOAL_CONTINUE(goal.objective), agentAuthored: true });
      }
      return outcome;
    } finally {
      session.running = false;
      this.inboxes.delete(session.id);
      this.rearmReminders(session);
    }
  }

  private async runTurnOnce(session: Session, req: PromptRequest): Promise<PromptOutcome> {
    const controller = new AbortController();
    session.controller = controller;
    const outcome: PromptOutcome = { text: "", reason: "error" };
    const link = () => controller.abort();
    if (req.signal?.aborted) controller.abort(); else req.signal?.addEventListener("abort", link, { once: true });
    try {
      await this.deps.consent?.(req.route, { unattended: req.profile?.id === "automation" });
      const { model, streamFn } = (this.deps.routeStream ?? createRouteStream)(req.route);
      const reasoning = reasoningOption(model, req.reasoningEffort);
      const threshold = compactionThreshold(model.contextWindow, model.maxTokens);
      const streamOptions = { ...(reasoning ? { reasoning } : {}), ...(req.temperature !== undefined ? { temperature: req.temperature } : {}) };
      const resolveProfile = this.deps.resolveProfile;
      const events = runTurn({
        sessionId: req.sessionId,
        model,
        streamFn,
        systemPrompt: req.systemPrompt,
        history: session.history,
        input: req.prompt,
        // A subagent's task comes from its parent agent.
        inputAgentAuthored: req.agentAuthored || Boolean(session.parent),
        context: turnContext(session.history, req),
        images: req.images,
        takeMessages: session.parent ? undefined : () => this.takeInbox(session.id),
        tools: req.tools,
        hooks: req.hooks,
        saveOutput: (text) => saveOutput(this.deps.root, session.id, text),
        get profile() { return resolveProfile?.(session.parent ?? session.id, req.profile) ?? req.profile; },
        rules: this.ruleView(session),
        gate: this.gate,
        workspaceRoot: req.cwd,
        askSessionId: session.parent,
        signal: controller.signal,
        maxSteps: req.maxSteps,
        askTtlMs: this.deps.askTtlMs,
        // Constructing the callback makes no model call; it must be ready if Auto is selected mid-turn.
        reviewer: this.deps.reviewer ?? createModelReviewer({ model, streamFn: streamFn as StreamFn, cwd: req.cwd, userRequests: () => this.humanRequests(session) }),
        reviewerState: session.reviewerState,
        doomAcked: session.doomAcked,
        streamOptions,
        transformContext: requestView,
        onRequest: this.deps.onRequest ? (r) => this.deps.onRequest?.(req.sessionId, r) : undefined,
        compaction: {
          threshold,
          // Nobody waits for an unattended run, so a summary it may not need isn't worth paying for.
          prepare: threshold && req.profile.interactive && this.deps.backgroundSummaries?.(req.route)
            ? (history, tokens) => session.prepared.prepare(history, tokens, threshold, { model, streamFn: streamFn as StreamFn })
            : undefined,
          canCompact: (history) => canCompact(history, model),
          compact: async (history, trigger) => {
            const result = (threshold && await session.prepared.take(history, trigger, threshold, controller.signal)) || await compactHistory(history, trigger, { model, streamFn: streamFn as StreamFn, signal: controller.signal });
            // The turn goes on after this, so what the fold took away and the model still needs goes back in.
            const context = result && turnContext(result.history, { standingContext: req.standingContext, currentFacts: req.currentFacts });
            if (!result || !context) return result;
            const event = { ...result.event, context };
            return { event, history: applyCompaction(history, event) };
          },
        },
      });
      for await (const event of events) {
        await this.record(session, event);
        if (event.type === "assistant/message") outcome.text = event.message.content.filter((b) => b.type === "text").map((b) => b.text).join("");
        else if (event.type === "turn/end") outcome.reason = event.reason;
      }
    } catch (err) {
      // runTurn reports its own failures as events; this is a host-level fault (e.g. the log write).
      const message = err instanceof Error ? err.message : String(err);
      this.deps.send("session:projection", makeSessionProjection(req.sessionId, "error", { message }));
      this.deps.send("session:event", { sessionId: req.sessionId, event: failedTurnEnd(message) });
    } finally {
      req.signal?.removeEventListener("abort", link);
      if (controller.signal.aborted) session.prepared.drop();
      session.controller = undefined;
    }
    return outcome;
  }

  /**
   * Compact on demand. The `compaction` event is logged and projected like an automatic one.
   * Returns false when the history has nothing worth folding.
   */
  async compact(sessionId: string, cwd: string, route: ModelRoute): Promise<boolean> {
    const session = await this.open(sessionId, cwd);
    if (session.running) throw new SessionBusyError();
    session.running = true;
    try {
      await this.deps.consent?.(route, { unattended: false });
      const { model, streamFn } = (this.deps.routeStream ?? createRouteStream)(route);
      session.prepared.drop();
      const result = await compactHistory(session.history, "manual", { model, streamFn: streamFn as StreamFn, keepRecentTokens: MANUAL_KEEP_RECENT_TOKENS });
      if (!result) return false;
      session.history.splice(0, session.history.length, ...result.history);
      await this.record(session, result.event);
      return true;
    } finally {
      session.running = false;
    }
  }

  /**
   * What the human asked for, oldest first, for the auto-mode reviewer. Only prompts a person typed:
   * goal rounds, reminders, hook follow-ups, job notices and compaction summaries are the engine's or
   * the agent's own words and must not vouch for an action. A subagent answers to its parent's user.
   */
  private humanRequests(session: Session): string[] {
    const source = session.parent ? this.sessions.get(session.parent) : session;
    return (source?.records ?? []).flatMap(({ event }) =>
      event.type === "user/message" && !event.blocked && !event.synthetic && !event.agentAuthored ? [event.content] : []);
  }

  /** Global rules first, then the session's grants; `add` always lands in the session store. */
  private ruleView(session: Session): RuleStore {
    const global = this.deps.globalRules;
    return {
      list: () => (global ? [...global(session.id), ...session.rules.list()] : session.rules.list()),
      add: (rule) => session.rules.add(rule),
      remove: (id) => session.rules.remove(id),
    };
  }

  private async record(session: Session, event: AgentEvent): Promise<void> {
    const rec = await session.writer.append(event);
    if (rec) session.records.push(rec);
    // The rule is logged before its `approval/decided`, so it is matched to the ask by call id, not by order.
    const askKey = (callId: string) => `${session.parent ?? session.id}::${callId}`;
    if (event.type === "rule/added" && event.callId && this.workspaceGrantCalls.delete(askKey(event.callId))) {
      try { this.deps.onWorkspaceGrant?.(session.id, event.rule); } catch { /* persistence is best effort; the session grant still applies */ }
    } else if (event.type === "approval/decided") {
      // Approved with a grant the ask did not offer: no rule follows, so nothing is left waiting.
      this.workspaceGrantCalls.delete(askKey(event.callId));
    }
    if (event.type === "assistant/message") {
      try { this.deps.onAssistantMessage?.(session.id, event.message); } catch { /* accounting must never break a turn */ }
    }
    const out = session.adapt(event);
    for (const e of out.events) this.deps.send("session:event", { sessionId: session.id, event: e });
    for (const p of out.projections) this.deps.send("session:projection", p);
    if (event.type === "turn/end" && !session.parent) {
      const title = deriveTitle(session.records);
      if (title) this.deps.send("session:projection", makeSessionProjection(session.id, "title", { title }));
    }
  }

  // ── goal, reminders, notices ──────────────────────────────────────────

  goal(sessionId: string): GoalState | null {
    const live = this.sessions.get(sessionId);
    return live ? foldGoal(live.records) : null;
  }

  async readGoal(sessionId: string): Promise<GoalState | null> {
    const live = this.sessions.get(sessionId);
    if (live) return foldGoal(live.records);
    return foldGoal((await readSession(this.deps.root, sessionId))?.records ?? []);
  }

  async createGoal(sessionId: string, objective: string, maxRounds?: number): Promise<GoalState> {
    const session = await this.open(sessionId, "");
    const now = Date.now();
    const goal: GoalState = {
      id: `goal-${now.toString(36)}`, revision: 1, objective, phase: "active", roundsStarted: 0,
      maxGoalRounds: Math.max(1, Math.floor(maxRounds ?? DEFAULT_GOAL_ROUNDS)), createdAt: now, updatedAt: now,
    };
    await this.record(session, { type: "goal/changed", operation: "create", goal });
    return goal;
  }

  async updateGoal(sessionId: string, patch: { phase?: GoalPhase; blockedReason?: string }): Promise<GoalState | undefined> {
    const session = await this.open(sessionId, "");
    const current = foldGoal(session.records);
    if (!current) return undefined;
    const phase = patch.phase ?? current.phase;
    const next: GoalState = {
      ...current, phase, revision: current.revision + 1, updatedAt: Date.now(),
      blockedReason: phase === "blocked" ? patch.blockedReason ?? current.blockedReason ?? "No reason given." : undefined,
    };
    await this.record(session, { type: "goal/changed", operation: "update", goal: next });
    return next;
  }

  async clearGoal(sessionId: string): Promise<void> {
    const session = await this.open(sessionId, "");
    if (foldGoal(session.records)) await this.record(session, { type: "goal/changed", operation: "clear", goal: null });
  }

  async readSchedules(sessionId: string): Promise<ScheduleEntry[]> {
    const live = this.sessions.get(sessionId);
    return foldSchedules(live?.records ?? (await readSession(this.deps.root, sessionId))?.records ?? []);
  }

  schedules(sessionId: string): ScheduleEntry[] {
    return foldSchedules(this.sessions.get(sessionId)?.records ?? []);
  }

  async addSchedule(sessionId: string, prompt: string, at: Date, kind: ScheduleEntry["kind"]): Promise<ScheduleEntry> {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error("Session is not open.");
    const entry: ScheduleEntry = { id: `rem-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, prompt, at: at.toISOString(), kind };
    await this.record(session, { type: "schedule/changed", operation: "add", schedule: entry });
    this.arm(session, entry);
    return entry;
  }

  async cancelSchedule(sessionId: string, id: string): Promise<boolean> {
    const session = this.sessions.get(sessionId);
    const entry = session && foldSchedules(session.records).find((e) => e.id === id);
    if (!session || !entry) return false;
    clearTimeout(session.timers.get(id));
    session.timers.delete(id);
    await this.record(session, { type: "schedule/changed", operation: "cancel", schedule: entry });
    return true;
  }

  private arm(session: Session, entry: ScheduleEntry, delay = Math.max(0, Date.parse(entry.at) - Date.now())): void {
    // setTimeout cannot reach past ~24 days; the 30-day cap is handled by re-arming.
    const wait = Math.min(delay, 2_000_000_000);
    const timer = setTimeout(() => void this.fire(session, entry, delay - wait), wait);
    timer.unref?.();
    session.timers.set(entry.id, timer);
  }

  /**
   * Arm reminders that have no timer. One that fell due while the session had no request to copy
   * (it was reopened after a restart) fires once the session has been prompted again.
   */
  private rearmReminders(session: Session): void {
    if (this.sessions.get(session.id) !== session || !session.lastReq) return;
    for (const entry of foldSchedules(session.records)) if (!session.timers.has(entry.id)) this.arm(session, entry);
  }

  private async fire(session: Session, entry: ScheduleEntry, remaining: number): Promise<void> {
    session.timers.delete(entry.id);
    if (!foldSchedules(session.records).some((e) => e.id === entry.id) || this.sessions.get(session.id) !== session) return;
    if (remaining > 0) return this.arm(session, entry, remaining);
    const req = session.lastReq;
    // Without a request to copy (a session reopened after a restart) the reminder waits, shown as overdue.
    if (!req) return;
    if (session.running) return this.arm(session, entry, REMINDER_RETRY_MS);
    await this.record(session, { type: "schedule/changed", operation: "fire", schedule: entry });
    await this.prompt({ ...req, prompt: `Reminder: ${entry.prompt}`, signal: undefined, agentAuthored: true }).catch(() => undefined);
  }

  /** Leave a note for the model; it is shown at the start of the session's next turn. */
  notify(sessionId: string, text: string): void {
    this.sessions.get(sessionId)?.notices.push(text);
  }

  /** The session's conversation as text, for a child that should see it. */
  transcript(sessionId: string): string {
    const history = this.sessions.get(sessionId)?.history;
    return history ? renderTranscript(history) : "";
  }

  /** The subagents a session has started, from their logs (survives restarts). */
  async listChildren(parentId: string): Promise<ChildInfo[]> {
    const out: ChildInfo[] = [];
    for (const id of await listSessions(this.deps.root)) {
      if (!id.startsWith(`${parentId}.sub-`)) continue;
      const log = this.sessions.get(id) ? undefined : await readSession(this.deps.root, id).catch(() => undefined);
      const header = this.sessions.get(id)?.writer.header ?? log?.header;
      if (header?.parentId !== parentId) continue;
      const records = this.sessions.get(id)?.records ?? log?.records ?? [];
      const first = records.find((r) => r.event.type === "user/message")?.event;
      out.push({ id, label: first && first.type === "user/message" ? first.content.trim().replace(/\s+/g, " ").slice(0, 60) : "subagent", running: this.isRunning(id) });
    }
    return out;
  }

  /** Pin a title (manual rename). */
  async rename(sessionId: string, title: string, cwd = ""): Promise<string> {
    const clean = title.trim();
    if (!clean) throw new Error("title must be non-empty");
    await this.record(await this.open(sessionId, cwd), { type: "session/title", title: clean, source: "user" });
    return clean;
  }

  /** What naming this session needs (see `titleInputs`). */
  async titleInputs(sessionId: string, cwd = ""): Promise<TitleInputs> {
    return titleInputs((await this.open(sessionId, cwd)).records);
  }

  /** Record a title the model picked, unless a person has named the session meanwhile. */
  async autoTitle(sessionId: string, title: string, cwd = ""): Promise<boolean> {
    const clean = title.trim();
    if (!clean) return false;
    const session = await this.open(sessionId, cwd);
    if (userTitle(session.records)) return false;
    await this.record(session, { type: "session/title", title: clean, source: "auto" });
    return true;
  }

  // ── reads ─────────────────────────────────────────────────────────────

  async loadMessages(sessionId: string, contextWindow?: number): Promise<LoadSessionMessagesResult> {
    const live = this.sessions.get(sessionId);
    const log = live ? undefined : await readSession(this.deps.root, sessionId);
    const records = live?.records ?? log?.records ?? [];
    const children: Array<{ id: string; records: readonly SessionRecord[] }> = [];
    if (!live?.parent) {
      for (const child of await this.listChildren(sessionId)) {
        const childRecords = this.sessions.get(child.id)?.records ?? (await readSession(this.deps.root, child.id).catch(() => undefined))?.records;
        if (childRecords) children.push({ id: child.id, records: childRecords });
      }
    }
    children.sort((a, b) => (a.records[0]?.time ?? 0) - (b.records[0]?.time ?? 0));
    return replayFromRecords(records, log?.header.title ?? deriveTitle(records), contextWindow, children);
  }

  async title(sessionId: string): Promise<string | null> {
    const live = this.sessions.get(sessionId);
    if (live) return deriveTitle(live.records) ?? null;
    const log = await readSession(this.deps.root, sessionId);
    return log ? (log.header.title ?? deriveTitle(log.records) ?? null) : null;
  }

}
