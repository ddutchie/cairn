/**
 * Coding sessions that are waiting on the user: a tool approval, or an answer to the agent's
 * questions (an `ask_questions` call still running). Read from the store's transcripts, which
 * coding-session-sync keeps current whether or not a pane is on screen.
 *
 * External CLI agents can't report this: their prompts live inside the terminal.
 */
import type { AgentMessage, TerminalSession } from "@/types";
import { collectPendingApprovals } from "./docked-approvals";
import { humanizeTool } from "@/lib/humanize-tool";
import { cairnNameLookup } from "@/lib/cairn-name-lookup";

type ToolCall = NonNullable<AgentMessage["toolCalls"]>[number];

export interface SessionAsk {
  sessionId: string;
  projectId: string;
  sessionTitle: string;
  kind: "approval" | "question";
  /** "Allow: Update 6 tasks?" or "Answer: Which branch?" */
  label: string;
  /** The tool call waiting for approval (approvals only). */
  call?: ToolCall;
  /** Set when a subagent asked: the popover sends it to the session instead of answering. */
  subagentId?: string;
  /** Approvals that can be answered with one click (not a sandbox escalation, not a subagent's). */
  simple: boolean;
}

function approvalLabel(call: ToolCall): string {
  if (call.viewTitle) return `Allow: ${call.viewTitle}?`;
  const { pre, obj } = humanizeTool(call.name, call.args, cairnNameLookup);
  // An ask is about what will happen: "Delete note", not "Deleted note".
  const verb = pre.replace(/^Deleted\b/, "Delete").replace(/^Removed\b/, "Remove");
  return `Allow: ${verb}${obj ? ` ${obj}` : ""}?`;
}

function firstQuestion(call: ToolCall): string | undefined {
  const questions = call.args?.questions;
  if (!Array.isArray(questions)) return undefined;
  const first = questions[0] as { question?: unknown; text?: unknown } | undefined;
  const text = typeof first?.question === "string" ? first.question : typeof first?.text === "string" ? first.text : undefined;
  return text?.trim() || undefined;
}

export function sessionTitleOf(session: Pick<TerminalSession, "taskTitle">): string {
  return session.taskTitle && session.taskTitle !== "Ad-hoc session" ? session.taskTitle : "Agent session";
}

/** What one coding session is waiting on, oldest first. */
export function sessionAsks(session: TerminalSession): SessionAsk[] {
  if (session.sessionType !== "coding" || session.role === "automation-dev") return [];
  const messages = session.messages ?? [];
  const base = { sessionId: session.sessionId, projectId: session.projectId, sessionTitle: sessionTitleOf(session) };
  const asks: SessionAsk[] = collectPendingApprovals(messages).map(({ call, subagentId }) => ({
    ...base,
    kind: "approval",
    label: approvalLabel(call),
    call,
    subagentId,
    simple: !subagentId && !call.approvalReason?.startsWith("escalate sandbox"),
  }));
  for (const message of messages) {
    for (const call of message.toolCalls ?? []) {
      if (call.name !== "ask_questions" || !call.running) continue;
      const question = firstQuestion(call);
      asks.push({ ...base, kind: "question", label: question ? `Answer: ${question}` : "Answer the agent's questions", simple: false });
    }
  }
  return asks;
}

/** Every coding session's asks. */
export function collectNeedsYou(sessions: readonly TerminalSession[]): SessionAsk[] {
  return sessions.flatMap(sessionAsks);
}

/** "Session routing needs your approval" — for the live region and the OS notification. */
export function askAnnouncement(ask: SessionAsk): string {
  return `${ask.sessionTitle} needs ${ask.kind === "approval" ? "your approval" : "an answer"}`;
}
