import { describe, expect, it } from "vitest";
import type { AgentMessage } from "@/types";
import { collectTouched, resolveToolPath, touchedFilePaths } from "./session-touched";

type Call = NonNullable<AgentMessage["toolCalls"]>[number];
const call = (name: string, patch: Partial<Call> = {}): Call => ({ callId: `${name}-${Math.random()}`, name, label: name, running: false, ok: true, ...patch });
const msg = (toolCalls: Call[], subagents?: AgentMessage["subagents"]): AgentMessage => ({ id: "m", role: "assistant", content: "", timestamp: "", toolCalls, subagents });

describe("collectTouched", () => {
  it("lists written files, and created or updated notes and tasks, once each", () => {
    const items = collectTouched([
      msg([
        call("read", { args: { path: "src/a.ts" } }),
        call("edit", { args: { file_path: "src/a.ts" } }),
        call("write", { args: { file_path: "/repo/b.md" } }),
        call("edit", { args: { file_path: "./src/a.ts" } }),
        call("get_note", { output: JSON.stringify({ id: "n0", title: "Only read" }) }),
        call("create_note", { output: JSON.stringify({ id: "n1", title: "Plan" }) }),
        call("update_task", { cairnRef: { type: "task", id: "t1", title: "Badge" } }),
        call("update_task_status", { cairnRef: { type: "task", id: "t1", title: "Badge (done)" } }),
      ]),
    ], "/repo");
    expect(items.map((i) => [i.key, i.actions, i.count])).toEqual([
      ["file:/repo/src/a.ts", ["Edited"], 2],
      ["file:/repo/b.md", ["Wrote"], 1],
      ["note:n1", ["Created note"], 1],
      ["task:t1", ["Updated task", "Moved task"], 2],
    ]);
    expect(items[3].title).toBe("Badge (done)");
    expect(touchedFilePaths(items)).toEqual(["/repo/src/a.ts", "/repo/b.md"]);
  });

  it("skips failed and running calls, and includes subagents' changes", () => {
    const items = collectTouched([
      msg([call("edit", { ok: false, args: { file_path: "/x.ts" } }), call("write", { running: true, args: { file_path: "/y.ts" } })], [
        { childSessionId: "c1", messages: [msg([call("write", { args: { file_path: "/repo/sub.ts" } })])], running: false } as never,
      ]),
    ], "/repo");
    expect(items.map((i) => i.key)).toEqual(["file:/repo/sub.ts"]);
  });
});

describe("resolveToolPath", () => {
  it("resolves relative paths against the session's folder", () => {
    expect(resolveToolPath("src/a.ts", "/repo/")).toBe("/repo/src/a.ts");
    expect(resolveToolPath("/abs/a.ts", "/repo")).toBe("/abs/a.ts");
    expect(resolveToolPath("C:\\w\\a.ts", "/repo")).toBe("C:/w/a.ts");
  });
});
