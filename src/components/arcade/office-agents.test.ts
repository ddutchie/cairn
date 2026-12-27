import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ipc/session", () => ({ sessionClient: {} }));

import type { SessionEventEnvelope } from "@cairn/shared/agent/session-event";
import { makeSessionProjection } from "@cairn/shared/agent/session-projection";
import type { OfficeData, OfficeProject } from "@cairn/shared/arcade/workspace/data";
import { OfficeSim } from "@cairn/shared/arcade/workspace/sim";
import type { useCairnStore } from "@/store";
import { createOfficeAgents } from "./office-agents";

type Store = ReturnType<typeof useCairnStore.getState>;

const project = (id: string): OfficeProject => ({
  id, name: id.toUpperCase(), accent: "#2ec4b6", columns: [], notes: [{ id: `note-${id}`, title: "N", pinned: false }], doneThisWeek: 0, doneTotal: 0,
  cards: [{ id: `task-${id}`, title: "T", columnId: "c", priority: "medium", zone: "doing", assignee: null, overdue: false, dueToday: false, dueKey: null }],
});
const office: OfficeData = { workspace: "W", projects: [project("p1"), project("p2")], demo: false };

const store = {
  activeWorkspaceId: "w1",
  projects: [{ id: "p1", workspaceId: "w1" }, { id: "p2", workspaceId: "w1" }, { id: "other", workspaceId: "w2" }],
  chatThreads: [{ id: "t1", workspaceId: "w1", projectId: "p2", title: "Plan" }, { id: "t2", workspaceId: "w2" }],
  projectedTitles: {},
  terminalSessions: [{ sessionId: "code", sessionType: "coding", projectId: "p1", taskTitle: "Fix sync", messages: [] }],
  codingSessionHistory: [{ id: "elsewhere", projectId: "other", taskTitle: "X" }],
} as unknown as Store;

function setup() {
  const sim = new OfficeSim({ width: 480, height: 320, inputMode: "pointer", office, clock: () => new Date(2026, 10, 25, 11, 30), seed: 3 });
  const agents = createOfficeAgents(sim, () => store);
  const send = (sessionId: string, type: string, data: unknown = {}) =>
    agents.onEvent({ sessionId, event: { type, seq: 1, time: 0, data } } as SessionEventEnvelope);
  return { sim, agents, send };
}

describe("the office's agents", () => {
  it("sends a robot to the session's project, then to whatever a call's arguments name", () => {
    const { sim, send } = setup();
    send("code", "turn/start");
    expect(sim.robot).toMatchObject({ session: "code", desk: 0, active: true });
    // The engine's tool/call carries the arguments and a risk, never the touched item.
    send("code", "tool/call", { callId: "c1", name: "update_tasks", args: { updates: [{ id: "task-p2" }] }, meta: { risk: "WRITE_CAIRN" } });
    expect(sim.robot.desk).toBe(1);
    send("code", "tool/result", { callId: "c1", name: "update_tasks", meta: { cairnRef: { type: "task", id: "task-new", title: "T" } } });
    expect(sim.intents.has("task-new")).toBe(true);
  });

  it("ends only the session whose turn ended", () => {
    const { sim, send } = setup();
    send("code", "turn/start");
    send("chat-t1", "turn/start");
    send("code", "turn/end", { reason: { kind: "stop" } });
    expect([...sim.agents.keys()]).toEqual(["chat-t1"]);
    expect(sim.poseOf(sim.robot)).toBe("done");
    send("chat-t1", "turn/end", { reason: { kind: "error" } });
    expect(sim.poseOf(sim.helpers[0])).toBe("stopped");
  });

  it("ignores other workspaces and sessions it can't place", () => {
    const { sim, agents, send } = setup();
    for (const id of ["chat-t2", "elsewhere", "background"]) send(id, "turn/start");
    agents.sync(["chat-t2", "elsewhere", "background"]);
    expect(sim.agents.size).toBe(0);
  });

  it("raises a hand for an approval or a question until it is settled", () => {
    const { sim, agents, send } = setup();
    // Opened mid-turn: the ask is the first it hears of this session.
    agents.onProjection(makeSessionProjection("code", "approval", { callId: "c1", status: "required" }));
    expect(sim.poseOf(sim.robot)).toBe("ask");
    agents.onProjection(makeSessionProjection("code", "approval", { callId: "c1", status: "resolved" }));
    expect(sim.asking).toHaveLength(0);
    agents.onProjection(makeSessionProjection("code", "question", { callId: "q1", questions: [] }));
    expect(sim.asking).toHaveLength(1);
    send("code", "tool/result", { callId: "q1", name: "ask_questions" });
    expect(sim.asking).toHaveLength(0);
  });

  it("picks up sessions already running, and lets go of ones missing from two checks", () => {
    const { sim, agents } = setup();
    agents.sync(["code"]);
    expect(sim.agents.has("code")).toBe(true);
    agents.sync([]);
    expect(sim.agents.has("code")).toBe(true);
    agents.sync([]);
    expect(sim.agents.has("code")).toBe(false);
  });
});
