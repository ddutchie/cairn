import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getPath: () => "/tmp/cairn-test", on: () => {}, whenReady: () => new Promise(() => {}) }, BrowserWindow: { getAllWindows: () => [] }, ipcMain: { handle: () => {}, on: () => {} } }));
vi.mock("../chat-handlers", () => ({ resolveAIConfig: () => ({ provider: "openai", baseUrl: "http://127.0.0.1:1/v1", model: "m", apiKey: "" }) }));

const { runEngineChat } = await import("./entry-chat");
const { AgentHost } = await import("../../agent/host");
const { makeDb } = await import("../../test-support/db");
const { createProject, createWorkspace } = await import("../../db/queries");

/** What the engine is handed for one chat message. */
async function sent(extra: Record<string, unknown>) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "entry-chat-"));
  const db = makeDb();
  const prompt = vi.spyOn(AgentHost.prototype, "prompt").mockResolvedValue({ text: "", reason: "stopped" } as never);
  try {
    createWorkspace(db, { id: "ws", name: "W" });
    createProject(db, { id: "p1", workspaceId: "ws", name: "Site" });
    await runEngineChat({ db, workspacePath: cwd, getWin: () => null } as never, { message: "hi", threadId: `t${Math.random()}`, workspaceId: "ws", projectId: "p1", approvalPolicy: "safe", ...extra } as never);
    const req = prompt.mock.calls.at(-1)![0] as unknown as { systemPrompt: string; currentFacts?: () => Array<{ label: string; value: string }>; tools: Array<{ name: string; description: string }> };
    return { ...req, facts: req.currentFacts?.() ?? [], names: req.tools.map((t) => t.name) };
  } finally {
    db.close();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

describe("runEngineChat toolset", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("gives a small-context model the compact tools, prompt and open project", async () => {
    const r = await sent({ config: { contextLimit: 32_000 } });
    expect(r.names).toContain("query_db");
    expect(r.names).not.toContain("get_context");
    expect(r.systemPrompt).toContain("\"Open project\" note");
    expect(r.facts.map((f) => f.label)).toEqual(["Current date", "Open project"]);
      expect(r.facts[1].value).toContain("projectId p1");
      expect(r.systemPrompt).not.toContain(String(new Date().getFullYear()));
  });

  it("keeps the full set for a large or unknown window, with the open project and the main tables", async () => {
    for (const extra of [{ config: { contextLimit: 128_000 } }, {}]) {
      const r = await sent(extra);
      expect(r.names).toEqual(expect.arrayContaining(["get_context", "get_db_schema"]));
      expect(r.systemPrompt).toContain("has the projectId and workspaceId");
      expect(r.facts.map((f) => f.label)).toEqual(["Current date", "Open project"]);
      expect(r.facts[1].value).toContain("projectId p1");
      expect(r.systemPrompt).not.toContain(String(new Date().getFullYear()));
      expect(r.tools.find((t) => t.name === "query_db")?.description).toContain("task_cards(id, title");
    }
  });

  it("leaves a chat with its own prompt as it was", async () => {
    const r = await sent({ config: { contextLimit: 32_000 }, systemPrompt: "Write a PRD." });
    expect(r.names).toContain("get_context");
    expect(r.systemPrompt).toContain("Write a PRD.");
    expect(r.facts).toEqual([]);
  });
});
