import { describe, expect, it } from "vitest";
import type { BrowserWindow } from "electron";
import { makeDb } from "../test-support/db";
import { createCard, createColumn, createNote, createProject, createWorkspace, getCards } from "../db/queries";
import { executeTool } from "../agent/tools/cairn-executor";
import type { LLMConfig } from "../lib/llm";
import type { ChatRequest } from "../lib/chat-prompt";

const llmConfig: LLMConfig = { baseUrl: "http://localhost", model: "test", apiKey: "" };
const chatReq: ChatRequest = { message: "", workspaceId: "ws1", projectId: "proj1", threadId: "t1" };
const win = () => ({}) as BrowserWindow;

function setup() {
  const db = makeDb();
  createWorkspace(db, { id: "ws1", name: "Workspace" });
  createProject(db, { id: "proj1", workspaceId: "ws1", name: "Launch" });
  createProject(db, { id: "bare", workspaceId: "ws1", name: "No board" });
  createColumn(db, { id: "col1", projectId: "proj1", workspaceId: "ws1", name: "Backlog", type: "backlog", order: 0 });
  createNote(db, { id: "note1", projectId: "proj1", workspaceId: "ws1", title: "Plan", content: "x" });
  createCard(db, { id: "card1", columnId: "col1", projectId: "proj1", workspaceId: "ws1", title: "Existing", order: 0 });
  return db;
}

const run = (db: ReturnType<typeof makeDb>, args: Record<string, unknown>, getWin: () => BrowserWindow | null = win) =>
  executeTool(db, chatReq, "/tmp/ws", llmConfig, "propose_tasks", args as never, undefined, getWin) as Promise<Record<string, unknown>>;

describe("propose_tasks", () => {
  it("returns the cleaned proposal for review and creates no card", async () => {
    const db = setup();
    const out = await run(db, { projectId: "proj1", linkNoteId: "note1", columnType: "todo", tasks: [{ title: " Email the list ", priority: "high" }, { title: "" }] });
    expect(out).toMatchObject({
      ok: true, status: "awaiting_review", projectId: "proj1", projectName: "Launch",
      linkNoteId: "note1", noteTitle: "Plan", columnType: "todo",
      tasks: [{ title: "Email the list", priority: "high" }],
    });
    expect(String(out.message)).toMatch(/Nothing is created/);
    expect(getCards(db, { projectId: "proj1" }).map((c) => c.id)).toEqual(["card1"]);
  });

  it("errors on an unknown project or note, a project without columns, and no tasks", async () => {
    const db = setup();
    expect((await run(db, { projectId: "nope", tasks: [{ title: "a" }] })).error).toMatch(/Project not found/);
    expect((await run(db, { projectId: "bare", tasks: [{ title: "a" }] })).error).toMatch(/no board columns/);
    expect((await run(db, { projectId: "proj1", linkNoteId: "gone", tasks: [{ title: "a" }] })).error).toMatch(/Note not found/);
    expect((await run(db, { projectId: "proj1", tasks: [] })).error).toMatch(/non-empty array/);
  });

  it("refuses in a run nobody watches", async () => {
    const db = setup();
    expect((await run(db, { projectId: "proj1", tasks: [{ title: "a" }] }, () => null)).error).toMatch(/background run/);
  });
});
