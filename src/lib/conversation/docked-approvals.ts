import type { AgentMessage } from "@/types";

/**
 * Approvals belong in the dock above the composer, not inline in the
 * transcript (#346). A coding turn is one long assistant message with its tool
 * chips at the top, so an inline approval card can scroll out of sight — and a
 * subagent's block is collapsed by default, hiding its card entirely.
 *
 * The dock reads the real pending asks from the session; the transcript gets a
 * copy where those asks are marked as running so it never offers a second,
 * possibly invisible, set of buttons.
 */

export type AgentToolCallRecord = NonNullable<AgentMessage["toolCalls"]>[number];

export interface PendingApproval {
  call: AgentToolCallRecord;
  /**
   * Child session that raised the ask. A subagent block is collapsed by
   * default, so the dock is the only place the user sees its card; naming the
   * child keeps two subagents' asks distinguishable.
   */
  subagentId?: string;
}

/** Every approval the user still has to answer, including subagent asks. */
export function collectPendingApprovals(messages: readonly AgentMessage[]): PendingApproval[] {
  const pending: PendingApproval[] = [];
  for (const message of messages) {
    for (const call of message.toolCalls ?? []) {
      if (call.confirmRequired) pending.push({ call });
    }
    for (const subagent of message.subagents ?? []) {
      for (const child of subagent.messages) {
        for (const call of child.toolCalls ?? []) {
          if (call.confirmRequired) pending.push({ call, subagentId: subagent.childSessionId });
        }
      }
    }
  }
  return pending;
}

function withoutInlineApproval(call: AgentToolCallRecord): AgentToolCallRecord {
  return call.confirmRequired ? { ...call, confirmRequired: false, running: true } : call;
}

/** Map approvals to running chips, returning the same array when nothing asks. */
function mapApprovals(calls: AgentToolCallRecord[] | undefined): AgentToolCallRecord[] | undefined {
  if (!calls?.some((call) => call.confirmRequired)) return calls;
  return calls.map(withoutInlineApproval);
}

/**
 * Return copies of the messages whose pending approvals render as running
 * chips instead of approval cards. Unchanged messages keep their identity so
 * the memoised transcript bubbles do not re-render.
 */
export function suppressInlineApprovals(messages: readonly AgentMessage[]): AgentMessage[] {
  return messages.map((message) => {
    const toolCalls = mapApprovals(message.toolCalls);
    const subagents = message.subagents?.map((sub) => {
      const childMessages = sub.messages.map((child) => {
        const childToolCalls = mapApprovals(child.toolCalls);
        return childToolCalls === child.toolCalls ? child : { ...child, toolCalls: childToolCalls };
      });
      return childMessages.every((child, index) => child === sub.messages[index])
        ? sub
        : { ...sub, messages: childMessages };
    });
    const changed = toolCalls !== message.toolCalls
      || (subagents != null && subagents.some((sub, index) => sub !== message.subagents![index]));
    return changed ? { ...message, toolCalls, subagents } : message;
  });
}
