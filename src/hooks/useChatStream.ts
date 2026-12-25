"use client";

import { COMPACTION_ENTRY } from "../../shared/agent/compaction";
import { useLayoutEffect, useRef } from "react";
import { useCairnStore } from "@/store";
import type { SuggestedAction, ChatHistoryEntry } from "@/types";
import { claimTakenMessage } from "./useChatMessageQueue";
import { useSessionConversation, type SessionConversationSnapshot } from "./useSessionConversation";
import { BLOCKED_MESSAGE_NOTICE, isBenignTurnEnd } from "../../shared/agent/turn-end-reason";
import { isCairnReadTool } from "../../shared/agent/tool-names";
import { sessionClient } from "@/lib/ipc/session";
import type { ConversationLiveToolCall, PendingQuestion as ConversationPendingQuestion, PendingQuestionOption as ConversationPendingQuestionOption } from "@/lib/conversation/message";

// These now live in the shared conversation layer so the profile-neutral
// components no longer import from the chat hook. Re-exported here because
// chat call sites (and tests) refer to them by these names.
export type ChatToolCall = ConversationLiveToolCall;
export type PendingQuestionOption = ConversationPendingQuestionOption;
export type PendingQuestion = ConversationPendingQuestion;

export interface ChatStreamRequest {
  message: string;
  threadId: string;
  projectId: string | null | undefined;
  workspaceId: string | null | undefined;
  history: ChatHistoryEntry[];
  config: {
    provider?: string; baseUrl?: string; model?: string; apiKey?: string; maxSteps?: number; temperature?: number;
    maxTokens?: number; isReasoningModel?: boolean; reasoningEffort?: "off" | "low" | "medium" | "high"; apiMode?: "responses" | "completions" | "anthropic-messages"; contextLimit?: number; contextWindow?: number;
  };
  systemPrompt?: string;
  personality?: { name: string; prompt: string };
  approvalPolicy?: import("../../shared/agent/chat-approval").ChatApprovalPolicy;
  images?: Array<{ name: string; dataUrl: string; kind?: "image" | "pdf" }>;
  useSubagents?: boolean;
  /** Text only the model sees with this message; the transcript keeps just `message`. */
  context?: string;
}

export interface UseChatStreamResult {
  isLoading: boolean;
  toolCalls: ChatToolCall[];
  /** Streaming text lives in a store; subscribe with `useLiveStream` (or render via the live bubble). */
  streamStore: import("@/lib/conversation/live-stream-store").LiveStreamStore;
  subagents: import("@/types").ChatSubagent[];
  /** The model request is waiting to be sent again (offline, a busy provider). */
  retry: import("../../shared/agent/retry").RetryNotice | null;
  pendingQuestions: PendingQuestion[] | null;
  pendingQuestionCallId: string | undefined;
  sendStream: (req: ChatStreamRequest) => void;
  stopStream: () => void;
  clearQuestions: () => void;
  answerQuestions: (answers: string) => boolean;
  /** Set the active thread's running state from the main process (never from a guess). */
  syncRunning: (running: boolean) => void;
}

/** Chat's public API remains stable; session lifecycle and event folding live in the shared controller. */
export function useChatStream(
  threadId: string | null,
  opts: {
    /** A turn of this thread has ended (any reason), after its reply was stored. May be a thread that is not on screen. */
    onTurnFinished?: (threadId: string) => void;
  } = {},
): UseChatStreamResult {
  const onTurnFinishedRef = useRef(opts.onTurnFinished);
  useLayoutEffect(() => { onTurnFinishedRef.current = opts.onTurnFinished; });
  const addMessage = useCairnStore((state) => state.addMessage);
  const setThreadUsage = useCairnStore((state) => state.setThreadUsage);
  const pendingActionsRef = useRef(new Map<string, SuggestedAction[]>());
  // The suggest_connections call staged per session. The executor validates
  // args and can reject a typeless call — without tracking this, a failed call
  // with no model retry would leave invalid actions persisted in the Apply
  // cards at turn end. Keyed by session so a thread switch can't leak one
  // thread's staged cards into another's turn.
  const pendingActionsCallIdRef = useRef(new Map<string, string | undefined>());
  const stagedActions = (sessionId: string | undefined): SuggestedAction[] =>
    pendingActionsRef.current.get(sessionId ?? "\0unscoped") ?? [];
  const clearStagedActions = (sessionId: string | undefined) => {
    const key = sessionId ?? "\0unscoped";
    pendingActionsRef.current.delete(key);
    pendingActionsCallIdRef.current.delete(key);
  };
  /** Thread a turn belongs to: parsed from its own session id, so a turn that
   *  overlaps a thread switch still lands in its own thread. */
  const threadForTurn = (sessionId: string | undefined): string | null => {
    if (sessionId?.startsWith("chat-")) return sessionId.slice("chat-".length) || null;
    return threadId;
  };
  /** Store what the model has said and done so far as a message. */
  const saveReply = (turnThreadId: string, snapshot: SessionConversationSnapshot, sessionId: string | undefined) => {
    const assistant = snapshot.assistant;
    addMessage(turnThreadId, "assistant", snapshot.text, assistant?.contextRefs as never, snapshot.toolCalls as never, stagedActions(sessionId), snapshot.thought, undefined, snapshot.subagents, undefined, undefined, undefined, undefined, snapshot.stats as never);
    if (assistant?.usage) setThreadUsage(turnThreadId, assistant.usage as never);
    clearStagedActions(sessionId);
    if (snapshot.toolCalls.some((tool) => !["suggest_connections", "ask_questions", COMPACTION_ENTRY].includes(tool.tool) && !isCairnReadTool(tool.tool)) || snapshot.subagents.some((agent) => (agent.toolCalls ?? []).some((tool) => !isCairnReadTool(tool.tool)))) {
      useCairnStore.getState().hydrateFromElectron(true).catch((error) => console.error("[useChatStream] post-write hydrate failed", error));
    }
  };
  const controller = useSessionConversation({
    sessionId: threadId ? `chat-${threadId}` : null,
    // Every engine event names its session. An unscoped one would be taken by
    // every chat surface at once (drawer, Today, PRD modal) and saved by each.
    acceptUnscopedEvents: false,
    adapter: {
      trackToolCall: (call) => call.name !== "ask_questions",
      onToolCall: (call, sessionId) => {
        // The controller handles ask_questions via the typed question projection;
        // here we only capture suggest_connections' inline action payload.
        if (call.name === "suggest_connections") {
          const key = sessionId ?? "\0unscoped";
          pendingActionsRef.current.set(key, (call.args?.actions ?? []) as SuggestedAction[]);
          pendingActionsCallIdRef.current.set(key, call.callId);
        }
      },
      onToolResult: (result, sessionId) => {
        // A rejected suggest_connections call (e.g. missing action `type`)
        // stages nothing usable — drop its payload so only the model's retry
        // (which overwrites via onToolCall) or nothing renders.
        const key = sessionId ?? "\0unscoped";
        if (
          result.callId !== undefined &&
          result.callId === pendingActionsCallIdRef.current.get(key) &&
          (result.error !== undefined || result.ok === false)
        ) {
          clearStagedActions(sessionId);
        }
      },
      onUsage: (usage) => { if (threadId) setThreadUsage(threadId, usage as never); },
      onUserMessage: (message, snapshot, sessionId) => {
        const turnThreadId = threadForTurn(sessionId);
        if (!turnThreadId) return;
        if (snapshot.text.trim() || snapshot.thought?.trim() || snapshot.toolCalls.length || snapshot.subagents.length) saveReply(turnThreadId, snapshot, sessionId);
        const queued = claimTakenMessage(message.id);
        addMessage(turnThreadId, "user", queued?.content ?? message.text, undefined, undefined, undefined, undefined, queued?.attachments?.map((a) => ({ url: a.dataUrl, name: a.name, kind: a.kind })));
        if (message.blocked) addMessage(turnThreadId, "system", BLOCKED_MESSAGE_NOTICE);
      },
      onTurnEnd: (reason, snapshot, detail, sessionId) => {
        const turnThreadId = threadForTurn(sessionId);
        if (!turnThreadId) return;
        // Why a turn ended badly goes in its own notice, after whatever the turn produced.
        // `detail` carries the failure message; `reason` alone only ever said "error".
        const failure = reason && !isBenignTurnEnd(reason) ? detail ?? `Turn ended: ${reason}` : undefined;
        const addFailureNotice = () => {
          if (failure) addMessage(turnThreadId, "system", failure, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined as never);
        };
        // Nothing was produced: only the notice, no empty assistant bubble.
        if (failure && !snapshot.text.trim() && !snapshot.thought?.trim() && !snapshot.toolCalls.length && !snapshot.subagents.length) {
          addFailureNotice();
          clearStagedActions(sessionId);
          onTurnFinishedRef.current?.(turnThreadId);
          return;
        }
        // The late turn/end of a stopped turn (already saved by stop) arrives empty: no blank bubble.
        // Reasoning and usage count as content: a reasoning-only turn is still saved.
        if (!snapshot.text.trim() && !snapshot.thought?.trim() && !snapshot.toolCalls.length && !snapshot.subagents.length && !snapshot.assistant?.usage) {
          clearStagedActions(sessionId);
          addFailureNotice();
          onTurnFinishedRef.current?.(turnThreadId);
          return;
        }
        saveReply(turnThreadId, snapshot, sessionId);
        addFailureNotice();
        onTurnFinishedRef.current?.(turnThreadId);
      },
    },
  });

  function sendStream(req: ChatStreamRequest) {
    controller.startPrompt(() => void sessionClient.prompt({
      sessionId: `chat-${req.threadId}`, profile: "chat", prompt: req.message,
      projectId: req.projectId ?? undefined, workspaceId: req.workspaceId ?? undefined,
      attachments: req.images, history: req.history, systemPrompt: req.systemPrompt,
      personality: req.personality, approvalPolicy: req.approvalPolicy, useSubagents: req.useSubagents, config: req.config,
      ...(req.context ? { context: req.context } : {}),
    }).catch(() => {}), `chat-${req.threadId}`);
    setThreadUsage(req.threadId, undefined);
  }

  function stopStream() { controller.stop(); }
  return { ...controller, toolCalls: controller.toolCalls as ChatToolCall[], pendingQuestions: controller.pendingQuestions as PendingQuestion[] | null, sendStream, stopStream };
}
