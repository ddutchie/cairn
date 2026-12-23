"use client";

/**
 * Agent transcript actions: messages, streaming tokens, tool-call chips,
 * inline subagent blocks and token usage.
 *
 * Split out of the terminal-sessions slice (they all only need `set`); the
 * parent slice spreads `createTranscriptActions` and extends
 * `TerminalSessionsSlice` with `TranscriptActions`.
 */

import { id } from "../../../lib/utils";
import type { SliceSet } from "./types";
import type {
  TokenBreakdown,
  AgentMessage,
  AgentSubagentMessage,
} from "../../../types";

// ── Per-session token buffer (perf) ──────────────────────────────────────────
//
// Coalesces rapid SSE token deltas so appendAgentToken doesn't fire a Zustand
// set() (and therefore Virtuoso list re-diff) on every network chunk. Main
// already batches to ~20 events/sec via createDeltaBatcher; this second
// stage collapses same-tick deltas into one set() at the end of the current
// microtask, so a long transcript pays at most one full-list re-diff per
// tick even during a burst. The `run` callback is closed over `set` in
// appendAgentToken itself; the buffer just owns the tick timing.
const agentTokenBuffer = (() => {
  const pending = new Map<string, { delta: string; run: (batched: string) => void }>();
  let scheduled = false;
  const flush = () => {
    scheduled = false;
    const entries = Array.from(pending.entries());
    pending.clear();
    for (const [, { delta, run }] of entries) run(delta);
  };
  return {
    push(sessionId: string, delta: string, run: (batched: string) => void) {
      const prev = pending.get(sessionId);
      if (prev) prev.delta += delta;
      else pending.set(sessionId, { delta, run });
      if (!scheduled) {
        scheduled = true;
        // queueMicrotask is available in all Electron/renderer targets;
        // rAF would tie us to a browser tick, but streaming can arrive
        // faster than 60Hz on local models — microtask still collapses
        // multi-chunk bursts within the same JS turn.
        queueMicrotask(flush);
      }
    },
  };
})();


/**
 * Append a streaming delta to the live message of the matching subagent,
 * creating the streaming message when the last one already settled.
 * `field` selects the token stream ("content") or the thinking stream ("reasoning").
 * Returns the input array unchanged when no subagent matches (keeps row identity stable).
 */
function appendSubagentDelta(
  subagents: AgentSubagentMessage[] | undefined,
  childSessionId: string,
  field: "content" | "reasoning",
  delta: string,
): AgentSubagentMessage[] | undefined {
  const subIdx = (subagents ?? []).findIndex((sa) => sa.childSessionId === childSessionId);
  if (subIdx === -1 || !subagents) return subagents;
  const sub = subagents[subIdx];
  const subMsgs = sub.messages;
  const lastSub = subMsgs[subMsgs.length - 1];
  let newSubMsgs: AgentMessage[];
  if (lastSub?.isStreaming) {
    newSubMsgs = field === "content"
      ? [...subMsgs.slice(0, -1), { ...lastSub, content: lastSub.content + delta }]
      : [...subMsgs.slice(0, -1), { ...lastSub, reasoning: (lastSub.reasoning ?? "") + delta }];
  } else {
    newSubMsgs = [...subMsgs, {
      id: `sub-stream-${id()}`,
      role: "assistant" as const,
      content: field === "content" ? delta : "",
      ...(field === "reasoning" ? { reasoning: delta } : {}),
      isStreaming: true,
      timestamp: new Date().toISOString(),
    }];
  }
  const next = [...subagents];
  next[subIdx] = { ...sub, messages: newSubMsgs };
  return next;
}

export interface TranscriptActions {
  /** Add a message to a coding session's message list */
  addAgentMessage: (sessionId: string, msg: AgentMessage) => void;
  /** Append a token delta to the last streaming assistant message */
  appendAgentToken: (sessionId: string, delta: string) => void;
  /** Append a reasoning/thinking delta to the last streaming assistant message */
  appendAgentThought: (sessionId: string, delta: string) => void;
  /** Finalise the streaming assistant message (isStreaming → false) */
  finaliseAgentMessage: (sessionId: string) => void;
  /** Ensure a streaming assistant message exists — creates one if the last message is not streaming */
  ensureAgentStreamingMessage: (sessionId: string) => void;
  /** Append a tool call record to the last assistant message */
  addAgentToolCall: (sessionId: string, toolCall: { callId: string; name: string; label: string; viewTitle?: string; resultView?: { card?: string; title?: string; output?: string; exitCode?: number; signal?: string; content?: unknown }; args?: Record<string, unknown>; running: boolean; ok: boolean; output?: string; cairnRef?: { type: "note" | "task"; id: string; title: string } }) => void;
  /** Update an existing tool call chip in-place (start → done) */
  updateAgentToolCall: (sessionId: string, callId: string, patch: { label?: string; resultView?: { card?: string; title?: string; output?: string; error?: string; exitCode?: number; signal?: string; content?: unknown }; args?: Record<string, unknown>; running: boolean; ok: boolean; output?: string; error?: string; resultTokens?: number; cairnRef?: { type: "note" | "task"; id: string; title: string } }) => void;
  /** Set confirmation requirement state for a tool chip */
  setAgentToolConfirmRequired: (sessionId: string, callId: string, confirmRequired: boolean, approvalNonce?: string, approvalReason?: string) => void;
  /** Clear message history for a coding session */
  clearAgentMessages: (sessionId: string) => void;
  /** Update token usage for a session after a step completes */
  updateAgentUsage: (sessionId: string, promptTokens: number, completionTokens: number, reasoningTokens: number, breakdown?: TokenBreakdown, cacheReadTokens?: number, cacheCreationTokens?: number) => void;
  /** Append a token to a subagent's last streaming message */
  appendAgentSubagentToken: (sessionId: string, childSessionId: string, delta: string) => void;
  /** Append a reasoning/thought delta to a subagent's last streaming message */
  appendAgentSubagentThought: (sessionId: string, childSessionId: string, delta: string) => void;
  /** Add a tool call to a subagent's last streaming message */
  addAgentSubagentToolCall: (sessionId: string, childSessionId: string, toolCall: { callId: string; name: string; label: string; args?: Record<string, unknown>; running: boolean; ok: boolean; output?: string; cairnRef?: { type: "note" | "task"; id: string; title: string } }) => void;
  /** Update an existing tool call chip on a subagent message in-place */
  updateAgentSubagentToolCall: (sessionId: string, childSessionId: string, callId: string, patch: { label?: string; args?: Record<string, unknown>; running: boolean; ok: boolean; output?: string; error?: string; resultTokens?: number; cairnRef?: { type: "note" | "task"; id: string; title: string } }) => void;
  /** Update token usage on an inline subagent block */
  updateAgentSubagentUsage: (sessionId: string, childSessionId: string, promptTokens: number, completionTokens: number, reasoningTokens: number, breakdown?: TokenBreakdown, cacheReadTokens?: number, cacheCreationTokens?: number) => void;
  /** Attach an inline subagent block to the current assistant message (idempotent; re-marks a finished child as running) */
  ensureAgentSubagent: (sessionId: string, childSessionId: string) => void;
  /** Mark an inline subagent block as finished */
  endAgentSubagent: (sessionId: string, childSessionId: string, result?: string) => void;
  /** Set the mode for a coding session and optionally record the plan note ID */
  setAgentMode: (sessionId: string, mode: "plan" | "execute", planNoteId?: string) => void;
  /** Record the explicit auto-approval choice for the session lifetime. */
  setAgentAutoApprove: (sessionId: string, autoApprove: boolean) => void;
}

export const createTranscriptActions = (set: SliceSet): TranscriptActions => ({
  addAgentMessage(sessionId, msg) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) =>
        t.sessionId === sessionId
          ? { ...t, messages: [...(t.messages ?? []), msg] }
          : t
      ),
    }));
  },

  appendAgentToken(sessionId, delta) {
    // Coalesce rapid token deltas so we don't fire a Zustand set() (and
    // therefore a Virtuoso list re-diff) once per SSE chunk. The main-
    // process already batches deltas at ~20 events/sec (createDeltaBatcher
    // in electron/ipc/session-runtime-handlers.ts), but on a long transcript even 20
    // renders/sec of the whole message array is expensive. Buffer per
    // session across microtasks and flush at the end of the current tick
    // — user-perceived latency stays under one frame, but multiple deltas
    // in the same tick collapse to a single set().
    agentTokenBuffer.push(sessionId, delta, (batched) => {
      set((s) => ({
        terminalSessions: s.terminalSessions.map((t) => {
          if (t.sessionId !== sessionId) return t;
          const msgs = t.messages ?? [];
          const last = msgs[msgs.length - 1];
          if (last?.isStreaming) {
            return {
              ...t,
              messages: [
                ...msgs.slice(0, -1),
                { ...last, content: last.content + batched },
              ],
            };
          }
          // No streaming message yet — create one. Use id() (nanoid) not
          // stream-${Date.now()} to avoid same-ms collisions between the
          // token appender and appendAgentThought / ensureAgentStreamingMessage.
          return {
            ...t,
            messages: [
              ...msgs,
              {
                id: `stream-${id()}`,
                role: "assistant" as const,
                content: batched,
                isStreaming: true,
                timestamp: new Date().toISOString(),
              },
            ],
          };
        }),
      }));
    });
  },

  appendAgentThought(sessionId, delta) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        const msgs = t.messages ?? [];
        const last = msgs[msgs.length - 1];
        if (last?.isStreaming) {
          return {
            ...t,
            messages: [
              ...msgs.slice(0, -1),
              { ...last, reasoning: (last.reasoning ?? "") + delta },
            ],
          };
        }
        return {
          ...t,
          messages: [
            ...msgs,
            {
              id: `stream-${id()}`,
              role: "assistant" as const,
              content: "",
              reasoning: delta,
              isStreaming: true,
              timestamp: new Date().toISOString(),
            },
          ],
        };
      }),
    }));
  },

  finaliseAgentMessage(sessionId) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        const msgs = t.messages ?? [];
        const last = msgs[msgs.length - 1];
        if (!last?.isStreaming) return t;
        // Drop empty tool-free messages entirely rather than leaving blank bubbles.
        // This happens when a loop step does only tool calls with no surrounding text.
        // Preserve messages that have reasoning text (reasoning-only turns).
        if (!last.content && !last.reasoning && !(last.toolCalls?.length) && !(last.subagents?.length)) {
          return { ...t, messages: msgs.slice(0, -1) };
        }
        // Force any still-running tool chips to done so they never stay as spinners
        // after the step boundary (onStep / onDone fires before onTool end in some cases).
        const finalisedToolCalls = last.toolCalls?.map((tc) =>
          tc.running ? { ...tc, running: false } : tc
        );
        return {
          ...t,
          messages: [
            ...msgs.slice(0, -1),
            { ...last, isStreaming: false, toolCalls: finalisedToolCalls },
          ],
        };
      }),
    }));
  },

  ensureAgentStreamingMessage(sessionId) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        const msgs = t.messages ?? [];
        const last = msgs[msgs.length - 1];
        if (last?.isStreaming) return t; // already have one
        return {
          ...t,
          messages: [
            ...msgs,
            {
              id: `stream-${id()}`,
              role: "assistant" as const,
              content: "",
              isStreaming: true,
              timestamp: new Date().toISOString(),
            },
          ],
        };
      }),
    }));
  },

  addAgentToolCall(sessionId, toolCall: { callId: string; name: string; label: string; viewTitle?: string; resultView?: { card?: string; title?: string; output?: string; exitCode?: number; signal?: string; content?: unknown }; args?: Record<string, unknown>; running: boolean; ok: boolean; output?: string; cairnRef?: { type: "note" | "task"; id: string; title: string } }) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        const msgs = t.messages ?? [];
        const last = msgs[msgs.length - 1];
        if (last?.isStreaming) {
          // If a chip with this callId already exists (created by onToolPending),
          // update it in-place rather than appending a duplicate.
          const existing = (last.toolCalls ?? []).findIndex((tc) => tc.callId === toolCall.callId);
          if (existing !== -1) {
            const updated = [...last.toolCalls!];
            updated[existing] = { ...updated[existing], ...toolCall };
            return { ...t, messages: [...msgs.slice(0, -1), { ...last, toolCalls: updated }] };
          }
          // Happy path: new chip
          return {
            ...t,
            messages: [
              ...msgs.slice(0, -1),
              { ...last, toolCalls: [...(last.toolCalls ?? []), toolCall] },
            ],
          };
        }
        // Race condition fallback: create streaming message and attach chip atomically.
        const newMsg = {
          id: `stream-${id()}`,
          role: "assistant" as const,
          content: "",
          isStreaming: true,
          timestamp: new Date().toISOString(),
          toolCalls: [toolCall],
        };
        return { ...t, messages: [...msgs, newMsg] };
      }),
    }));
  },

  updateAgentToolCall(sessionId, callId, patch) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        return {
          ...t,
          messages: (t.messages ?? []).map((msg) => {
            if (!msg.toolCalls) return msg;
            const idx = msg.toolCalls.findIndex((tc) => tc.callId === callId);
            if (idx === -1) return msg;
            const updated = [...msg.toolCalls];
            updated[idx] = { ...updated[idx], ...patch, confirmRequired: false };
            return { ...msg, toolCalls: updated };
          }),
        };
      }),
    }));
  },

  setAgentToolConfirmRequired(sessionId, callId, confirmRequired, approvalNonce, approvalReason) {
    // Approval-card patch: attach both the confirm flag and (when supplied)
    // the main-side per-ask nonce so session:respond-tool can verify the
    // click's provenance. On clear (confirmRequired=false), drop the nonce
    // too — it's a one-shot secret.
    // Reason: an explicit arg wins; otherwise keep the stored one only when the
    // same nonce is being restored (a different ask must not inherit it).
    const buildPatch = (prev: { approvalNonce?: string; approvalReason?: string }) =>
      confirmRequired
        ? {
            confirmRequired: true,
            ...(approvalNonce ? { approvalNonce } : {}),
            approvalReason: approvalReason ?? (approvalNonce && prev.approvalNonce === approvalNonce ? prev.approvalReason : undefined),
          }
        : { confirmRequired: false, approvalNonce: undefined, approvalReason: undefined };
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        return {
          ...t,
          messages: (t.messages ?? []).map((msg) => {
            // Top-level chips…
            if (msg.toolCalls) {
              const idx = msg.toolCalls.findIndex((tc) => tc.callId === callId);
              if (idx !== -1) {
                const updated = [...msg.toolCalls];
                updated[idx] = { ...updated[idx], ...buildPatch(updated[idx]) };
                return { ...msg, toolCalls: updated };
              }
            }
            // …and chips nested inside subagent blocks (audit G12): a confirm
            // whose callId lives in a child transcript must still surface and
            // retire its card.
            if (!msg.subagents?.length) return msg;
            let changed = false;
            const newSubagents = msg.subagents.map((sa) => ({
              ...sa,
              messages: sa.messages.map((m) => {
                if (!m.toolCalls) return m;
                const idx = m.toolCalls.findIndex((tc) => tc.callId === callId);
                if (idx === -1) return m;
                changed = true;
                const updated = [...m.toolCalls];
                updated[idx] = { ...updated[idx], ...buildPatch(updated[idx]) };
                return { ...m, toolCalls: updated };
              }),
            }));
            return changed ? { ...msg, subagents: newSubagents } : msg;
          }),
        };
      }),
    }));
  },

  clearAgentMessages(sessionId) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) =>
        t.sessionId === sessionId ? { ...t, messages: [], lastUsage: undefined } : t
      ),
    }));
  },

  updateAgentUsage(sessionId, promptTokens, completionTokens, reasoningTokens, breakdown, cacheReadTokens, cacheCreationTokens) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) =>
        t.sessionId === sessionId
          ? { ...t, lastUsage: { promptTokens, completionTokens, reasoningTokens, breakdown, cacheReadTokens, cacheCreationTokens } }
          : t
      ),
    }));
  },

  // ── Subagent helpers ──────────────────────────────────────────────────────

  appendAgentSubagentToken(sessionId, childSessionId, delta) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        return {
          ...t,
          messages: (t.messages ?? []).map((msg) => {
            const newSubagents = appendSubagentDelta(msg.subagents, childSessionId, "content", delta);
            return newSubagents === msg.subagents ? msg : { ...msg, subagents: newSubagents };
          }),
        };
      }),
    }));
  },

  appendAgentSubagentThought(sessionId, childSessionId, delta) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        return {
          ...t,
          messages: (t.messages ?? []).map((msg) => {
            const newSubagents = appendSubagentDelta(msg.subagents, childSessionId, "reasoning", delta);
            return newSubagents === msg.subagents ? msg : { ...msg, subagents: newSubagents };
          }),
        };
      }),
    }));
  },

  addAgentSubagentToolCall(sessionId, childSessionId, toolCall) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        return {
          ...t,
          messages: (t.messages ?? []).map((msg) => {
            const subIdx = (msg.subagents ?? []).findIndex((sa) => sa.childSessionId === childSessionId);
            if (subIdx === -1) return msg;
            const sub = msg.subagents![subIdx];
            const subMsgs = sub.messages;
            const last = subMsgs[subMsgs.length - 1];
            const newSubagents = [...msg.subagents!];
            if (last?.isStreaming) {
              // Same dedupe as the parent's addAgentToolCall: onToolPending (streaming),
              // onToolStart (execution) and bash onUpdate label updates all fire with
              // the SAME callId. Update the existing chip in place — appending
              // duplicates leaves extra chips permanently "running", because
              // updateAgentSubagentToolCall only resolves the first match.
              const existing = (last.toolCalls ?? []).findIndex((tc) => tc.callId === toolCall.callId);
              if (existing !== -1) {
                const updated = [...(last.toolCalls ?? [])];
                updated[existing] = { ...updated[existing], ...toolCall };
                newSubagents[subIdx] = {
                  ...sub,
                  messages: [...subMsgs.slice(0, -1), { ...last, toolCalls: updated }],
                };
              } else {
                newSubagents[subIdx] = {
                  ...sub,
                  messages: [
                    ...subMsgs.slice(0, -1),
                    { ...last, toolCalls: [...(last.toolCalls ?? []), toolCall] },
                  ],
                };
              }
            } else {
              // Same race as parent: create streaming message and attach chip atomically
              const newMsg = {
                id: `stream-${id()}`,
                role: "assistant" as const,
                content: "",
                isStreaming: true,
                timestamp: new Date().toISOString(),
                toolCalls: [toolCall],
              };
              newSubagents[subIdx] = { ...sub, messages: [...subMsgs, newMsg] };
            }
            return { ...msg, subagents: newSubagents };
          }),
        };
      }),
    }));
  },

  updateAgentSubagentToolCall(sessionId, childSessionId, callId, patch) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        return {
          ...t,
          messages: (t.messages ?? []).map((msg) => {
            const subIdx = (msg.subagents ?? []).findIndex((sa) => sa.childSessionId === childSessionId);
            if (subIdx === -1) return msg;
            const sub = msg.subagents![subIdx];
            const newSubagents = [...msg.subagents!];
            newSubagents[subIdx] = {
              ...sub,
              messages: sub.messages.map((m) => {
                if (!m.toolCalls) return m;
                const idx = m.toolCalls.findIndex((tc) => tc.callId === callId);
                if (idx === -1) return m;
                const updated = [...m.toolCalls];
                // Hard-reset confirmRequired like the top-level updateAgentToolCall:
                // a tool-end patch retires any open approval card on this chip.
                updated[idx] = { ...updated[idx], ...patch, confirmRequired: false };
                return { ...m, toolCalls: updated };
              }),
            };
            return { ...msg, subagents: newSubagents };
          }),
        };
      }),
    }));
  },

  updateAgentSubagentUsage(sessionId, childSessionId, promptTokens, completionTokens, reasoningTokens, breakdown, cacheReadTokens, cacheCreationTokens) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        return {
          ...t,
          messages: (t.messages ?? []).map((msg) => {
            const subIdx = (msg.subagents ?? []).findIndex((sa) => sa.childSessionId === childSessionId);
            if (subIdx === -1) return msg;
            const newSubagents = [...msg.subagents!];
            newSubagents[subIdx] = { ...newSubagents[subIdx], lastUsage: { promptTokens, completionTokens, reasoningTokens, breakdown, cacheReadTokens, cacheCreationTokens } };
            return { ...msg, subagents: newSubagents };
          }),
        };
      }),
    }));
  },

  ensureAgentSubagent(sessionId, childSessionId) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        const msgs = t.messages ?? [];
        const ownerIdx = msgs.findIndex((msg) => (msg.subagents ?? []).some((sa) => sa.childSessionId === childSessionId));
        if (ownerIdx !== -1) {
          const owner = msgs[ownerIdx];
          if (owner.subagents!.every((sa) => sa.childSessionId !== childSessionId || sa.running)) return t;
          const next = [...msgs];
          next[ownerIdx] = { ...owner, subagents: owner.subagents!.map((sa) => sa.childSessionId === childSessionId ? { ...sa, running: true, result: undefined } : sa) };
          return { ...t, messages: next };
        }
        // Every other subagent helper resolves the child by findIndex and is a
        // no-op until this entry exists — attach it to the parent's streaming
        // assistant message (creating one if the parent hasn't streamed yet).
        const block = { childSessionId, messages: [], running: true };
        const last = msgs[msgs.length - 1];
        if (last?.isStreaming) {
          return { ...t, messages: [...msgs.slice(0, -1), { ...last, subagents: [...(last.subagents ?? []), block] }] };
        }
        return {
          ...t,
          messages: [...msgs, {
            id: `stream-${id()}`,
            role: "assistant" as const,
            content: "",
            isStreaming: true,
            timestamp: new Date().toISOString(),
            subagents: [block],
          }],
        };
      }),
    }));
  },

  endAgentSubagent(sessionId, childSessionId, result) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        return {
          ...t,
          messages: (t.messages ?? []).map((msg) => {
            if (!(msg.subagents ?? []).some((sa) => sa.childSessionId === childSessionId)) return msg;
            return {
              ...msg,
              subagents: msg.subagents!.map((sa) => {
                if (sa.childSessionId !== childSessionId) return sa;
                const last = sa.messages[sa.messages.length - 1];
                const messages = last?.isStreaming ? [...sa.messages.slice(0, -1), { ...last, isStreaming: false, toolCalls: last.toolCalls?.map((tc) => tc.running ? { ...tc, running: false } : tc) }] : sa.messages;
                return { ...sa, messages, running: false, result: result || sa.result };
              }),
            };
          }),
        };
      }),
    }));
  },

  setAgentMode(sessionId, mode, planNoteId) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) =>
        t.sessionId === sessionId
          ? { ...t, mode, ...(planNoteId !== undefined ? { planNoteId } : {}) }
          : t
      ),
    }));
  },

  setAgentAutoApprove(sessionId, autoApprove) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) =>
        t.sessionId === sessionId ? { ...t, autoApprove } : t
      ),
    }));
  },
});
