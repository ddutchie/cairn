/**
 * The agent sessions at work in the office, as the sim keeps them. Pure: a
 * host turns its session events into `agentWork` / `agentResult` / `agentAsk`
 * / `agentDone` calls, and each running session gets a robot.
 */

import type { OfficeData, OfficeProject } from "./data";
import type { Ref } from "./layout";

/** What an agent is doing, as its robot shows it. */
export type AgentDoing = "think" | "read" | "edit" | "run";
/** The same, plus the states that aren't work: waiting on you, and just finished (or stopped). */
export type RobotPose = AgentDoing | "ask" | "done" | "stopped";

export interface AgentTask {
  id: string;
  /** The session's title, cleaned for the pixel font ("" when unknown). */
  title: string;
  /** The session's own project, and the one its last call touched (null: neither is in the office). */
  home: string | null;
  at: string | null;
  doing: AgentDoing;
  /** Frame of its last tool call or result, and the calls still running. */
  since: number;
  calls: Set<string>;
  /** Approvals and questions waiting on you, by call id. */
  asks: Set<string>;
}

/** A tool call or turn start, as the host reports it. */
export interface AgentStep {
  session: string;
  title?: string;
  /** The session's project. */
  project?: string | null;
  tool?: string;
  call?: string;
  /** The task or note it touches, when known. */
  ref?: Ref | null;
}

const READS = /^(read|glob|grep|lsp|get|search|query|list|web_fetch|job_output|codebase_(map|query)|terminal_(read|list)|schedule_list|calculate|skill)(_|$)/;
const EDITS = /^(edit|write|create|update|ensure|upsert|delete|task_progress|todo_write|codebase_annotate|people)(_|$)/;

/** What a tool call looks like from across the room. Anything unknown (a command, a connector) is something being run. */
export function doingFor(tool: string): AgentDoing {
  if (READS.test(tool)) return "read";
  if (EDITS.test(tool)) return "edit";
  return "run";
}

export const POSE_LABEL: Record<RobotPose, string> = {
  think: "THINKING",
  read: "READING",
  edit: "EDITING",
  run: "RUNNING",
  ask: "NEEDS YOU",
  done: "DONE",
  stopped: "STOPPED",
};

/** The project holding a task or note, if it is in the office. */
export function projectOfRef(data: OfficeData, id: string): OfficeProject | undefined {
  return data.projects.find((p) => p.cards.some((c) => c.id === id) || p.notes.some((n) => n.id === id));
}

/**
 * The first task or note in the office that a tool call's arguments name. A
 * call carries only its arguments (the engine attaches the touched item to the
 * result), so this is what lets a robot set off as the call starts.
 */
export function refInArgs(args: unknown, data: OfficeData): Ref | null {
  const ids: string[] = [];
  const walk = (v: unknown, depth: number) => {
    if (ids.length >= 50) return;
    if (typeof v === "string") {
      if (v && v.length <= 80) ids.push(v);
    } else if (v && typeof v === "object" && depth < 4) for (const x of Object.values(v)) walk(x, depth + 1);
  };
  walk(args, 0);
  for (const id of ids) {
    for (const p of data.projects) {
      if (p.cards.some((c) => c.id === id)) return { type: "task", id };
      if (p.notes.some((n) => n.id === id)) return { type: "note", id };
    }
  }
  return null;
}
