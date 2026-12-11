import { describe, expect, it } from "vitest";
import type { AgentMessage, TerminalSession } from "@/types";
import { askAnnouncement, collectNeedsYou } from "./needs-you";

type Call = NonNullable<AgentMessage["toolCalls"]>[number];
const call = (name: string, patch: Partial<Call> = {}): Call => ({ callId: name, name, label: name, running: false, ok: true, ...patch });
const session = (sessionId: string, toolCalls: Call[], patch: Partial<TerminalSession> = {}): TerminalSession => ({
  sessionId, sessionType: "coding", projectId: "p1", taskId: sessionId, taskTitle: "Routing", agentId: "a", agentName: "A",
  status: "running", exitCode: null, spawnedAt: "", messages: [{ id: "m", role: "assistant", content: "", timestamp: "", toolCalls }], ...patch,
});

describe("collectNeedsYou", () => {
  it("lists approvals and unanswered questions", () => {
    const asks = collectNeedsYou([
      session("s1", [call("bash", { confirmRequired: true, viewTitle: "npm test", approvalNonce: "n" })]),
      session("s2", [call("ask_questions", { running: true, args: { questions: [{ question: "Which branch?" }] } })]),
      session("s3", [call("bash", { confirmRequired: false })]),
    ]);
    expect(asks.map((a) => [a.sessionId, a.kind, a.label, a.simple])).toEqual([
      ["s1", "approval", "Allow: npm test?", true],
      ["s2", "question", "Answer: Which branch?", false],
    ]);
    expect(askAnnouncement(asks[0])).toBe("Routing needs your approval");
  });

  it("leaves out answered questions, automation sessions and external agents", () => {
    expect(collectNeedsYou([
      session("s1", [call("ask_questions", { running: false })]),
      session("s2", [call("bash", { confirmRequired: true })], { role: "automation-dev" }),
      session("s3", [call("bash", { confirmRequired: true })], { sessionType: "pty" }),
    ])).toEqual([]);
  });

  it("sends a subagent's or a sandbox escalation's ask to the session", () => {
    const asks = collectNeedsYou([
      session("s1", [call("bash", { confirmRequired: true, approvalReason: "escalate sandbox to danger-full-access: needs network" })]),
    ]);
    expect(asks[0].simple).toBe(false);
  });
});
