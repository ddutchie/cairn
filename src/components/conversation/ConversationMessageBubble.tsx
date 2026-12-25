"use client";

import React from "react";
import { ReportIssueControl } from "@/components/conversation/ReportIssueControl";
import { Check, Copy, FileCode, FileText, Link2, FolderOpen, Info, Kanban, RotateCcw, Search, Square, Volume2 } from "lucide-react";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";
import { MarkdownContent } from "@/components/conversation/MarkdownContent";
import { ThinkingPanel } from "@/components/conversation/ThinkingPanel";
import { MessageAvatar, StreamingCursor } from "@/components/conversation/message-ui";
import { streamingPhase } from "@/lib/conversation/work-phase";
import type { LinkedContextReference } from "@/types";
import { toConversationSubagent } from "@/lib/conversation/message";
import type { ConversationMessage } from "@/lib/conversation/message";
import { useLiveStream } from "@/lib/conversation/live-stream-store";
import { ConversationToolCall } from "./ConversationToolCall";
import { CompactionLine } from "./CompactionLine";
import { COMPACTION_ENTRY } from "../../../shared/agent/compaction";
import { ConversationSubagentBlock } from "./ConversationSubagentBlock";
import { messageStatsSegments } from "../../../shared/chat/message-stats";
import type { ConnectorMeta } from "@/components/shared/ConnectorToolCard";
import { IconButton } from "@/components/ui/icon-button";
import { useCairnStore } from "@/store";
import { pointsToAISettings } from "../../../shared/agent/turn-end-reason";
import { useVoiceSettings } from "@/lib/voice/settings";
import { readAloud, stopReadingAloud, useReadingAloud } from "@/lib/voice/read-aloud";
import type { ConversationToolCall as ConversationToolCallRecord } from "@/lib/conversation/message";

/** A finished reply that made no tool calls: its citations are judged against nothing read. */
const NO_TOOL_CALLS: readonly ConversationToolCallRecord[] = [];

interface ConversationMessageBubbleProps {
  message: ConversationMessage;
  sessionId?: string;
  onRetry?: (content: string) => void;
  connectors?: Record<string, ConnectorMeta>;
  /** Extra controls at the end of this message's action row (Copy, Report, …). */
  extraActions?: React.ReactNode;
}

function ContextRefChip({ ref_ }: { ref_: LinkedContextReference }) {
  const icons = { note: <FileText size={9} />, task: <Kanban size={9} />, project: <FolderOpen size={9} />, search_result: <Search size={9} /> };
  return (
    <span className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--surface-3)] border border-[var(--border)] text-xs text-[var(--text-tertiary)]">
      {icons[ref_.type]}{ref_.title}
    </span>
  );
}

const ConversationMessageBubbleBody = React.memo(function ConversationMessageBubbleBody({
  message,
  sessionId: _sessionId,
  onRetry,
  connectors,
  extraActions,
}: ConversationMessageBubbleProps) {
  const isUser = message.role === "user";
  const isSystem = message.role === "system";
  const isError = message.role === "error";
  const { copied, copy } = useCopyToClipboard();
  const [statsOpen, setStatsOpen] = React.useState(false);
  // Radix menu replaces the app-wide one here, so capture any text selection to offer "Copy selection".
  const [selectedText, setSelectedText] = React.useState("");
  const [linkHref, setLinkHref] = React.useState<string | null>(null);
  // Whitespace-only content still renders as a blank bubble, so treat it as
  // empty. Defensive `?? ""`: persisted transcripts predate the required type.
  const hasContent = (message.content ?? "").trim().length > 0;
  const hasReasoning = Boolean(message.reasoning || message.reasoningSummary);

  if (isSystem) {
    return (
      <div className="flex flex-col items-center gap-1 py-0.5">
        <span className="text-2xs italic text-[var(--text-tertiary)] px-2">{message.content}</span>
        {pointsToAISettings(message.content ?? "") && <OpenAISettingsButton />}
      </div>
    );
  }

  if (isError) {
    return (
      <div className="flex gap-2 items-start">
        <MessageAvatar role="error" size="md" />
        <div className="flex-1 min-w-0">
          <div className="px-3 py-2 rounded-xl rounded-tl-sm text-xs leading-relaxed bg-[color-mix(in_srgb,var(--danger)_8%,transparent)] border border-[var(--danger)]/20 text-[var(--danger)]">
            {message.content}
            {pointsToAISettings(message.content ?? "") && <div className="mt-1"><OpenAISettingsButton /></div>}
          </div>
        </div>
      </div>
    );
  }

  // `/compact` between turns is nobody's message: no avatar, just the line.
  const only = message.toolCalls?.length === 1 ? message.toolCalls[0] : undefined;
  if (only?.name === COMPACTION_ENTRY && !hasContent && !hasReasoning && !message.isStreaming) return <CompactionLine entry={only} />;

  return (
    <div className={cn("group flex gap-2 items-start", isUser && "flex-row-reverse")}>
      <MessageAvatar role={isUser ? "user" : "bot"} size={isUser ? "lg" : "md"} />
      <div className={cn("flex-1 min-w-0 space-y-1.5", isUser && "items-end flex flex-col")}>
        {!isUser && message.subagents && message.subagents.length > 0 && (
          <div className="flex flex-col gap-1 mb-1">
            {message.subagents.map((subagent, index) => <ConversationSubagentBlock key={index} subagent={toConversationSubagent(subagent as never)} sessionId={_sessionId} connectors={connectors} />)}
          </div>
        )}
        {!isUser && message.toolCalls && message.toolCalls.length > 0 && (
          <div className="flex flex-col gap-1 mb-1">
            {message.toolCalls.map((toolCall, index) => <ConversationToolCall key={toolCall.callId ?? `${toolCall.name}-${index}`} toolCall={toolCall} sessionId={_sessionId} connectors={connectors} />)}
          </div>
        )}
        {!isUser && (message.reasoning || message.reasoningSummary) && (
          <ThinkingPanel text={message.reasoning ?? ""} summary={message.reasoningSummary} streaming={message.isStreaming} companionContent={message.content} />
        )}
        {message.images && message.images.length > 0 && (
          <div className={cn("flex flex-wrap gap-2", isUser && "justify-end")}>
            {message.images.map((image, index) => image.kind === "pdf" ? (
              <div key={`${image.name}-${index}`} className="max-w-[200px] rounded-lg border border-[var(--border)] bg-[var(--surface-2)] flex items-center gap-2 px-3 py-2" title={image.name}>
                <FileText size={14} className="text-[var(--danger)] shrink-0" />
                <span className="text-xs text-[var(--text-secondary)] truncate">{image.name}</span>
              </div>
            ) : (
              <img key={`${image.name}-${index}`} src={image.url} alt={image.name} className="max-w-[200px] max-h-[200px] rounded-lg border border-[var(--border)] object-cover" />
            ))}
          </div>
        )}
        {/* The content bubble is padding + background, so rendering it with an
            empty `content` produces a blank second "message". That happens on
            every reasoning-only or tool-only step, where the model streams
            thinking (or calls a tool) before writing any text.

            Chat never showed this because its live turn is drawn by
            ToolCallIndicator, which has always guarded on `hasContent`; Coding
            streams through real AgentMessages and so hit the unguarded shared
            bubble — hence "a thinking block and an empty message below" on the
            coding agent only.

            A live turn is never completely empty: the activity loader below the
            message stands in for the old empty-bubble cursor. */}
        {hasContent && (
          <ContextMenu>
            <ContextMenuTrigger asChild>
              <div
                onContextMenu={(e) => {
                  setSelectedText(window.getSelection()?.toString() ?? "");
                  setLinkHref((e.target as Element).closest<HTMLAnchorElement>("a[href]")?.href ?? null);
                }}
                className={cn("px-3 py-2.5 rounded-xl text-xs leading-relaxed max-w-full", isUser ? "chat-bubble-user rounded-tr-sm" : "chat-bubble-ai rounded-tl-sm")}
              >
                <MarkdownContent content={message.content} isUser={isUser} toolCalls={isUser ? undefined : message.toolCalls ?? NO_TOOL_CALLS} streaming={message.isStreaming} />
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent>
              {linkHref && (
                <ContextMenuItem onSelect={() => void navigator.clipboard.writeText(linkHref)}>
                  <Link2 size={13} /> Copy link address
                </ContextMenuItem>
              )}
              {selectedText && (
                <>
                  <ContextMenuItem onSelect={() => void navigator.clipboard.writeText(selectedText)}>
                    <Copy size={13} /> Copy selection
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                </>
              )}
              <ContextMenuItem onSelect={() => copy(message.content)}>
                <FileCode size={13} /> Copy as markdown
              </ContextMenuItem>
              {isUser && onRetry && (
                <ContextMenuItem onSelect={() => onRetry(message.content)}>
                  <RotateCcw size={13} /> Retry
                </ContextMenuItem>
              )}
            </ContextMenuContent>
          </ContextMenu>
        )}
        {!isUser && message.isStreaming && (
          <div className="flex h-5 items-center pl-1">
            <StreamingCursor size="md" className="ml-0" phase={streamingPhase({ hasContent, hasReasoning, toolRunning: Boolean(message.toolCalls?.some((c) => c.running)) })} />
          </div>
        )}
        {message.extraContent}
        {message.contextRefs && message.contextRefs.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {message.contextRefs.map((ref, index) => <ContextRefChip key={`${ref.id ?? ref.title ?? ""}-${index}`} ref_={ref} />)}
          </div>
        )}
        {/* Copy/Retry both act on `content`, so they are pointless on a
            reasoning-only or tool-only message — and the empty flex row still
            reserved layout under the thinking panel. */}
        {hasContent && (() => {
          // Per-turn throughput/latency sits in the same row as Copy / Report,
          // behind an info button; only when derivable (no zero/NaN lines).
          const statsSegments = !isUser && !message.isStreaming ? messageStatsSegments(message.stats) : [];
          const iconBtn = "size-auto p-0.5 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-3)]";
          return (
            <div className={cn("flex items-center gap-1.5", isUser ? "flex-row-reverse" : "")}>
              <div className={cn(
                "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 flex items-center gap-0.5 transition-opacity",
                statsOpen && statsSegments.length > 0 && "opacity-100",
              )}>
                <IconButton label="Copy" tooltip={copied ? "Copied" : "Copy"} tooltipSide="top" onClick={() => copy(message.content)} className={iconBtn}>
                  {copied ? <Check size={10} className="text-[var(--success)]" /> : <Copy size={10} />}
                </IconButton>
                {!isUser && !message.isStreaming && <ReadAloudButton messageId={message.id} content={message.content} className={iconBtn} />}
                {!isUser && !message.isStreaming && <ReportIssueControl message={message} />}
                {statsSegments.length > 0 && (
                  <IconButton
                    label="Message speed & token stats" tooltip={statsOpen ? "Hide stats" : "Message stats"} tooltipSide="top"
                    onClick={() => setStatsOpen((v) => !v)}
                    aria-expanded={statsOpen}
                    className={cn(iconBtn, statsOpen && "text-[var(--accent)] bg-[var(--accent-dim)]")}
                  >
                    <Info size={10} />
                  </IconButton>
                )}
                {extraActions}
                {isUser && onRetry && (
                  <IconButton label="Retry" tooltipSide="top" onClick={() => onRetry(message.content)} className={iconBtn}><RotateCcw size={10} /></IconButton>
                )}
                {statsOpen && statsSegments.length > 0 && (
                  <div className="ml-1 flex items-center gap-1.5 text-2xs text-[var(--text-tertiary)] font-mono tabular-nums">
                    {statsSegments.map((seg, k) => (
                      <React.Fragment key={seg}>
                        {k > 0 && <span className="opacity-50">·</span>}
                        <span>{seg}</span>
                      </React.Fragment>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
}, (previous, next) => previous.message === next.message && previous.sessionId === next.sessionId && previous.onRetry === next.onRetry);

/** The in-flight turn: subscribes to the stream store so only this bubble re-renders per flush. */
function LiveConversationMessageBubble(props: ConversationMessageBubbleProps) {
  const store = props.message.liveStream!;
  const { content, thought } = useLiveStream(store);
  const { message } = props;
  const live = React.useMemo(
    () => ({ ...message, content, reasoning: thought || message.reasoning }),
    [message, content, thought],
  );
  return <ConversationMessageBubbleBody {...props} message={live} />;
}

/** False in a pop-out, which has no settings view to open; the failure notice still says where to go. */
export const AISettingsLinkContext = React.createContext(true);

/** Shortcut from a provider failure to the settings that fix it. */
function OpenAISettingsButton() {
  const available = React.useContext(AISettingsLinkContext);
  const setView = useCairnStore((s) => s.setView);
  const setSettingsSection = useCairnStore((s) => s.setSettingsSection);
  if (!available) return null;
  return (
    <button
      type="button"
      onClick={() => { setSettingsSection("ai"); setView("settings"); }}
      className="text-2xs text-[var(--accent)] hover:underline"
    >
      Open AI settings
    </button>
  );
}

export const ConversationMessageBubble = React.memo(function ConversationMessageBubble(props: ConversationMessageBubbleProps) {
  return props.message.liveStream
    ? <LiveConversationMessageBubble {...props} />
    : <ConversationMessageBubbleBody {...props} />;
}, (previous, next) => previous.message === next.message && previous.sessionId === next.sessionId && previous.onRetry === next.onRetry && previous.connectors === next.connectors);

/** Reads a reply aloud with the voice from Settings → Voice; shown once voice is turned on. */
function ReadAloudButton({ messageId, content, className }: { messageId: string; content: string; className: string }) {
  const { enabled } = useVoiceSettings();
  const reading = useReadingAloud(messageId);
  if (!enabled) return null;
  return (
    <IconButton
      label={reading ? "Stop reading" : "Read aloud"}
      tooltipSide="top"
      onClick={() => (reading ? stopReadingAloud() : readAloud(messageId, content))}
      className={className}
    >
      {reading ? <Square size={10} /> : <Volume2 size={10} />}
    </IconButton>
  );
}
