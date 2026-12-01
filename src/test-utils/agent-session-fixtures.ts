import type { AgentSessionMessage } from "../../shared/agent/session-wire";
import type { CodingSessionSummary, TerminalSession } from "@/types";

/** Coding-history IPC fixture: children are flat replay traces, not live messages. */
export function makeAgentSessionMessage(overrides: Partial<AgentSessionMessage> = {}): AgentSessionMessage {
  return {
    id: "parent-message",
    role: "assistant",
    content: "Parent reply",
    reasoning: "Parent reasoning",
    timestamp: "",
    stats: { ttftMs: 12, tokensPerSecond: 24, outputTokens: 48 },
    toolCalls: [{ callId: "parent-call", name: "bash", label: "Run command", args: '{"command":"pwd"}', output: "/repo", ok: true, running: false }],
    subagents: [{
      childId: "child-session",
      role: "research",
      instruction: "Inspect the project",
      content: "Child findings",
      reasoning: "Child reasoning",
      running: false,
      result: "Child result",
      toolCalls: [{
        callId: "child-call",
        tool: "write",
        label: "Write findings",
        args: '{"path":"findings.md","content":"Findings"}',
        output: "Written",
        ok: true,
        cairnRef: { type: "note", id: "note-1", title: "Findings" },
        meta: { title: "Findings" },
      }],
    }],
    ...overrides,
  };
}

export function makeCodingSessionSummary(overrides: Partial<CodingSessionSummary> = {}): CodingSessionSummary {
  return {
    id: "coding-session",
    projectId: "project",
    taskTitle: "Inspect project",
    taskId: null,
    cwd: "/repo",
    mode: "execute",
    planNoteId: null,
    planContent: null,
    status: "exited",
    spawnedAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

export function makeCodingTerminalSession(overrides: Partial<TerminalSession> = {}): TerminalSession {
  const summary = makeCodingSessionSummary();
  return {
    sessionId: summary.id,
    projectId: summary.projectId,
    taskId: summary.id,
    taskTitle: summary.taskTitle,
    cwd: summary.cwd,
    status: summary.status,
    spawnedAt: summary.spawnedAt,
    mode: summary.mode,
    agentId: "cairn-agent",
    agentName: "Cairn Agent",
    sessionType: "coding",
    exitCode: null,
    messages: [],
    ...overrides,
  };
}
