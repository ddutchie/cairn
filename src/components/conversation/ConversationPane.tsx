"use client";

import React, { useCallback, useEffect } from "react";
import { ConversationComposer, type ConversationComposerProps } from "./ConversationComposer";
import { ConversationEmptyState } from "./ConversationEmptyState";
import { ConversationHeader } from "./ConversationHeader";
import { ConversationMessageBubble } from "./ConversationMessageBubble";
import { ConversationTranscript } from "./ConversationTranscript";
import type { ConversationMessage } from "@/lib/conversation/message";
import type { PendingQuestion } from "@/lib/conversation/message";
import { QuestionForm } from "@/components/conversation/QuestionForm";
import { ConversationSessionStatus } from "./ConversationSessionStatus";
import type { ConnectorMeta } from "@/components/shared/ConnectorToolCard";
import type { VirtuosoHandle } from "react-virtuoso";
import type { ConversationUsage } from "./ConversationHeader";
import { cn } from "@/lib/utils";
import { useSessionOnScreen } from "@/hooks/useSessionOnScreen";
import { WorkLoader } from "@/components/ui/work-loader";

export interface ConversationProjectionState {
  pendingQuestions?: PendingQuestion[] | null;
  questionCallId?: string | null;
}

export interface ConversationPaneProps {
  sessionId: string;
  profile: string;
  messages: ConversationMessage[];
  input: string;
  onInputChange: (value: string) => void;
  onPrompt: ConversationComposerProps["onSubmit"];
  onAbort: () => void;
  isLoading: boolean;
  /** The pane requests history; profile-specific callers decide how to load it. */
  historyLoader?: () => Promise<ConversationMessage[]>;
  onHistoryLoaded?: (messages: ConversationMessage[]) => void;
  projection?: ConversationProjectionState;
  onAnswerQuestions?: (answers: string) => void;
  title?: React.ReactNode;
  usage?: ConversationUsage;
  contextLimit?: number;
  actions?: React.ReactNode;
  connectors?: Record<string, ConnectorMeta>;
  onRetry?: (content: string) => void;
  centered?: boolean;
  placeholder?: string;
  emptyState?: React.ReactNode;
  transcriptRef?: React.RefObject<VirtuosoHandle | null>;
  /** Receives the transcript's follower controls (see `ConversationTranscript`). */
  onFollower?: (follower: { pause: () => void } | null) => void;
  /** A message to flag with a ring (e.g. the one a search result points at). */
  highlightMessageId?: string | null;
  transcriptFooter?: React.ComponentType<{ context: unknown }>;
  /** Added to the action row of the last message once a turn has finished with a reply (e.g. Fork). Never on an empty or working session. */
  lastReplyActions?: React.ReactNode;
  composerRef?: React.Ref<HTMLTextAreaElement>;
  composerBefore?: React.ReactNode;
  /** Hide the text box while something in `composerBefore` stands in for it (voice). */
  hideComposer?: boolean;
  composerProps?: Partial<Omit<ConversationComposerProps, "value" | "onChange" | "onSubmit" | "onStop" | "isLoading" | "placeholder">>;
  className?: string;
  /**
   * Opt-in jobs dock + goal chip above the composer (chat-pane parity with the
   * coding pane's composerBefore docks). Off by default so the coding pane —
   * which renders its own docks — is unaffected.
   */
  showSessionStatus?: boolean;
}

/** Shared session-bound transcript, blocking surfaces, and composer. */
export function ConversationPane({
  sessionId, profile, messages, input, onInputChange, onPrompt, onAbort, isLoading,
  historyLoader, onHistoryLoaded, projection, onAnswerQuestions, title, contextLimit,
  usage, actions, connectors, onRetry, centered = false, placeholder, emptyState, transcriptRef, onFollower, highlightMessageId,
  transcriptFooter, lastReplyActions, composerRef, composerBefore, hideComposer, composerProps, className, showSessionStatus = false,
}: ConversationPaneProps) {
  useEffect(() => {
    if (!historyLoader) return;
    let cancelled = false;
    void historyLoader().then((history) => {
      if (!cancelled) onHistoryLoaded?.(history);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [historyLoader, onHistoryLoaded]);

  const pendingQuestions = projection?.pendingQuestions ?? null;
  const submitQuestions = onAnswerQuestions ?? ((answers: string) => onPrompt(answers, []));
  // Virtuoso takes the footer as a component type, so an inline arrow would be a new type on every
  // render and remount it, restarting the loader. Keep it stable between the states it depends on.
  const waitingOnUser = Boolean(pendingQuestions);
  const renderDefaultFooter = useCallback(() => (
    <div aria-live="polite" aria-atomic="true" className="px-3 py-3 text-xs text-[var(--text-tertiary)]">{isLoading && <span className="inline-flex items-center gap-1.5"><WorkLoader phase={waitingOnUser ? "waiting" : "working"} size={18} />Cairn is working…</span>}<span className="sr-only">{isLoading ? "Working" : ""}</span></div>
  ), [isLoading, waitingOnUser]);

  // While this pane is visible, approval notices for its session stay out of the bell.
  const rootRef = useSessionOnScreen(sessionId === "chat-" ? null : sessionId);
  return (
    <div ref={rootRef} className={cn("flex flex-1 min-h-0 flex-col overflow-hidden", className)} data-session-profile={profile}>
      <ConversationHeader title={title ?? profile} usage={usage} contextLimit={contextLimit ?? 128000} actions={actions} schedule={{ sessionId, pollKey: isLoading }} />
      <span aria-live="polite" aria-atomic="true" className="sr-only">{isLoading ? "Working" : ""}</span>
      <ConversationTranscript
        // Remount per session: the start position is mount-only, so without a key
        // switching chats reuses the previous chat's scroll offset and measured
        // row heights, and the new transcript builds from the top.
        key={sessionId}
        transcriptRef={transcriptRef}
        onFollower={onFollower}
        className="flex-1 min-h-0"
        data={messages}
        sentCount={messages.filter((message) => message.role === "user").length}
        emptyPlaceholder={() => <>{emptyState ?? <ConversationEmptyState />}</>}
        footer={transcriptFooter ?? renderDefaultFooter}
        itemContent={(index, message) => (
          <div className={cn("px-3 py-1.5", centered && "max-w-3xl mx-auto w-full")} data-message-id={message.id}>
            <div className={cn("rounded-xl transition-shadow duration-500", highlightMessageId === message.id && "ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--background)]")}>
            <ConversationMessageBubble
              message={message} sessionId={sessionId} onRetry={onRetry} connectors={connectors}
              extraActions={!isLoading && index === messages.length - 1 && message.role === "assistant" && !message.isStreaming ? lastReplyActions : undefined}
            />
            </div>
          </div>
        )}
      />
      {pendingQuestions && (
        <div className="px-3 pt-3">
          <QuestionForm
            questions={pendingQuestions}
            onSubmit={submitQuestions}
            onSubmitStructured={(answers) => { submitQuestions(answers); return true; }}
          />
        </div>
      )}
      {composerBefore}
      {showSessionStatus && (
        <div className={cn("flex-shrink-0", centered && "max-w-3xl mx-auto w-full")}>
          <ConversationSessionStatus sessionId={sessionId} />
        </div>
      )}
      {/* Hidden rather than removed, so a half-written message and its attachments survive. */}
      <div className={hideComposer ? "hidden" : "contents"}>
        <ConversationComposer
          {...composerProps}
          ref={composerRef}
          value={input}
          onChange={onInputChange}
          onSubmit={onPrompt}
          onStop={onAbort}
          isLoading={isLoading}
          placeholder={placeholder ?? `Ask the ${profile}…`}
        />
      </div>
    </div>
  );
}
