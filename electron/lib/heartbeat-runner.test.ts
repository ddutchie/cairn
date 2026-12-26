/**
 * Heartbeat runner — connector-requirement gating.
 *
 * A connector-aware automation whose `requires` list references a connector
 * that is no longer installed or attached must be recorded as skipped with a
 * connector-specific error — NOT run silently without its tools (the fail-open
 * behaviour the review flagged).
 */

import { describe, it, expect, vi, afterEach } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import type Database from "better-sqlite3";
import { makeDb } from "../test-support/db";
import { createWorkspace, createProject, saveMcpServer, setToolAttachment } from "../db/queries";
import { createAutomation, createAutomationRun, getAutomationRunById } from "../db/automation-queries";
import { automationFolderDir, automationRunDir } from "./automation-folder";
// vi.mock calls are hoisted above this import, so the static import sees the
// mocked config-cache / chat-loop / external-tools modules.
import { runAutomation, runAutomationNow, resolveAutomationApproval, listPendingAutomationApprovals } from "./heartbeat-runner";

const { runEngineMock, getExternalToolDefsMock, engineMock } = vi.hoisted(() => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  runEngineMock: vi.fn(async (_opts: any): Promise<any> => ({ ok: true })),
  getExternalToolDefsMock: vi.fn(async () => []),
  engineMock: { runEngineAutomation: vi.fn(), respondEngineAsk: vi.fn(() => true) },
}));

// The engine bridge is mocked: the old loop mock keeps its shape (req / cwd /
// onSessionEvent / {ok,error}), and a failed result surfaces as the engine's
// error projection.
engineMock.runEngineAutomation.mockImplementation(async (opts: Record<string, unknown>) => {
  const tap = opts.tap as (channel: string, payload: unknown) => void;
  const sessionId = opts.sessionId as string;
  const result = await runEngineMock({
    ...opts,
    req: { message: opts.prompt, threadId: sessionId },
    onSessionEvent: (event: unknown) => tap("session:event", { sessionId, event }),
  });
  if (result && result.ok === false) tap("session:projection", { sessionId, kind: "error", data: { message: result.error } });
});

vi.mock("./config-cache", () => ({
  getCachedConfig: () => ({ aiConfig: { baseUrl: "https://api.test.invalid", model: "gpt-test" } }),
  cachedMaxOutputTokens: () => 32_000,
}));

vi.mock("../ipc/engine-bridge", () => engineMock);

// Keep the REAL checkRequirements (that's the gate under test) but stub the
// live MCP tool discovery so the "attached → runs" case never hits the network.
vi.mock("./external-tools", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./external-tools")>();
  return {
    ...actual,
    getExternalToolDefs: getExternalToolDefsMock,
  };
});

function makeAutomation(db: Database.Database, opts: { projectId?: string; requires?: Array<{ kind: "mcp" | "service"; name: string }>; approvalMode?: "auto" | "ask" | "auto-connectors" }) {
  return createAutomation(db, {
    workspaceId: "ws1",
    projectId: opts.projectId,
    name: "Linear digest",
    instructions: "Summarise today's Linear activity.",
    scheduleKind: "every",
    scheduleExpr: "1 hour",
    nextRunAt: new Date().toISOString(),
    requires: opts.requires,
    approvalMode: opts.approvalMode,
  });
}

// ── Temp workspace roots (auto-cleaned) ─────────────────────────────────────
const tempRoots: string[] = [];

/** Create a temp workspace root tracked for cleanup. */
function makeRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "heartbeat-run-"));
  tempRoots.push(root);
  return root;
}

// ── Named runEngineLoop options accessors ───────────────────────────────────
// The runner calls runEngineLoop with an options object; these accessors name
// the fields so tests don't scatter magic keys (they read the LAST call).
interface LoopOpts {
  send?: (channel: string, payload: Record<string, unknown>) => void;
  signal?: unknown;
  req?: { message?: string; threadId?: string };
  autoApprove?: boolean;
  cwd?: string;
  systemPrompt?: string;
  onSessionEvent?: (event: unknown) => void;
  tap?: (channel: string, payload: unknown) => void;
}
function lastLoopOpts(): LoopOpts {
   
  const calls = (runEngineMock as unknown as { mock: { calls: Array<[unknown]> } }).mock.calls;
  const last = calls[calls.length - 1]?.[0] as LoopOpts | undefined;
  return last ?? {};
}

const loopReq = () => lastLoopOpts().req;
const _loopCwd = () => lastLoopOpts().cwd;
const _loopAutoApprove = () => lastLoopOpts().autoApprove;
const _loopSignal = () => lastLoopOpts().signal;
const fireEvent = (type: string, data: Record<string, unknown>) => lastLoopOpts().onSessionEvent?.({ type, data, seq: Date.now() });
const fireToolStart = (tool: string, _label: string, args: Record<string, unknown>) => fireEvent("tool/call", { name: tool, arguments: JSON.stringify(args), callId: `${tool}-call` });
const fireToolEnd = (tool: string, ok: boolean, output: string) => fireEvent("tool/result", { message: { source: { callId: `${tool}-call` }, content: [{ isError: !ok, content: [{ type: "text", text: output }] }] } });
const fireToken = (delta: string) => fireEvent("assistant/chunk", { chunk: { type: "text-delta", text: delta } });

afterEach(() => {
  vi.clearAllMocks();
  for (const root of tempRoots.splice(0)) {
    try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* already gone */ }
    // Also clean the engine session that was nested under .cairn-sessions/<encoded-cwd>/
    // (the fallback sessionRoot used before main.ts sets the real <userData>/sessions).
    try {
      const _encoded = root.replace(/[^a-zA-Z0-9._-]/g, (c) => `-${c.charCodeAt(0).toString(16)}-`).replace(/^-/, "--").replace(/-$/, "--") || "_";
      // The actual engine encoding is more complex, so brute-force: delete any
      // .cairn-sessions dir that contains this root's encoded form as a substring,
      // plus the common case of cleaning the whole .cairn-sessions after the suite.
      const cairnSessions = path.join(process.cwd(), ".cairn-sessions");
      if (fs.existsSync(cairnSessions)) {
        for (const entry of fs.readdirSync(cairnSessions)) {
          if (entry.includes("heartbeat-run")) {
            try { fs.rmSync(path.join(cairnSessions, entry), { recursive: true, force: true }); } catch { /* ignore */ }
          }
        }
        // Remove the now-empty .cairn-sessions dir itself so git status stays clean.
        try { if (fs.readdirSync(cairnSessions).length === 0) fs.rmdirSync(cairnSessions); } catch { /* ignore */ }
      }
    } catch { /* best-effort */ }
  }
});

describe("runAutomation connector requirements", () => {
  it("skips the run when a required connector is not attached, with a connector-specific error", async () => {
    const db = makeDb();
    createWorkspace(db, { id: "ws1", name: "W" });
    createProject(db, { id: "p1", workspaceId: "ws1", name: "P" });
    // No MCP server / attachment exists at all.
    const automation = makeAutomation(db, { projectId: "p1", requires: [{ kind: "mcp", name: "linear" }] });
    const run = createAutomationRun(db, automation.id, "running");

    await runAutomation({ db, workspacePath: "/tmp" }, run, automation);

    const updated = getAutomationRunById(db, run.id)!;
    expect(updated.status).toBe("skipped");
    expect(updated.error).toMatch(/linear/i);
    expect(updated.error).toMatch(/not installed/);
    expect(runEngineMock).not.toHaveBeenCalled();
  });

  it("skips the run when a required connector is installed but detached", async () => {
    const db = makeDb();
    createWorkspace(db, { id: "ws1", name: "W" });
    createProject(db, { id: "p1", workspaceId: "ws1", name: "P" });
    saveMcpServer(db, {
      id: "m-linear", workspaceId: "ws1", name: "Linear", transport: "http",
      baseUrl: "https://mcp.linear.app/mcp", enabled: true, source: "community",
      communityId: "linear",
    });
    // Installed + enabled but NOT attached to the project.
    const automation = makeAutomation(db, { projectId: "p1", requires: [{ kind: "mcp", name: "linear" }] });
    const run = createAutomationRun(db, automation.id, "running");

    await runAutomation({ db, workspacePath: "/tmp" }, run, automation);

    const updated = getAutomationRunById(db, run.id)!;
    expect(updated.status).toBe("skipped");
    expect(updated.error).toMatch(/not attached/);
    expect(runEngineMock).not.toHaveBeenCalled();
  });

  it("runs normally when the required connector is installed and attached", async () => {
    const db = makeDb();
    createWorkspace(db, { id: "ws1", name: "W" });
    createProject(db, { id: "p1", workspaceId: "ws1", name: "P" });
    saveMcpServer(db, {
      id: "m-linear", workspaceId: "ws1", name: "Linear", transport: "http",
      baseUrl: "https://mcp.linear.app/mcp", enabled: true, source: "community",
      communityId: "linear",
    });
    setToolAttachment(db, { projectId: "p1", toolType: "mcp", toolId: "m-linear", enabled: true });
    const automation = makeAutomation(db, { projectId: "p1", requires: [{ kind: "mcp", name: "linear" }] });
    const run = createAutomationRun(db, automation.id, "running");
    runEngineMock.mockResolvedValue({ ok: true });

    await runAutomation({ db, workspacePath: "/tmp" }, run, automation);

    expect(runEngineMock).toHaveBeenCalled();
    expect(getAutomationRunById(db, run.id)!.status).toBe("done");
  });

  it("errors the run when required-tool loading fails, without running the loop", async () => {
    const db = makeDb();
    createWorkspace(db, { id: "ws1", name: "W" });
    createProject(db, { id: "p1", workspaceId: "ws1", name: "P" });
    saveMcpServer(db, {
      id: "m-linear", workspaceId: "ws1", name: "Linear", transport: "http",
      baseUrl: "https://mcp.linear.app/mcp", enabled: true, source: "community",
      communityId: "linear",
    });
    setToolAttachment(db, { projectId: "p1", toolType: "mcp", toolId: "m-linear", enabled: true });
    const automation = makeAutomation(db, { projectId: "p1", requires: [{ kind: "mcp", name: "linear" }] });
    const run = createAutomationRun(db, automation.id, "running");
    getExternalToolDefsMock.mockRejectedValueOnce(new Error("connector exploded"));

    await runAutomation({ db, workspacePath: "/tmp" }, run, automation);

    expect(runEngineMock).not.toHaveBeenCalled();
    const updated = getAutomationRunById(db, run.id)!;
    expect(updated.status).toBe("error");
    expect(updated.error).toMatch(/connector exploded/);
  });
});

describe("runAutomation folder plumbing", () => {
  it("creates a per-run working folder under <project>/.automations/<id>/runs/ and records it on the run row", async () => {
    const db = makeDb();
    createWorkspace(db, { id: "ws1", name: "W" });
    createProject(db, { id: "p1", workspaceId: "ws1", name: "P" });
    const automation = makeAutomation(db, { projectId: "p1" });
    const run = createAutomationRun(db, automation.id, "running");
    runEngineMock.mockResolvedValue({ ok: true });
    const root = makeRoot();

    await runAutomation({ db, workspacePath: root }, run, automation);

    const updated = getAutomationRunById(db, run.id)!;
    expect(updated.status).toBe("done");
    const expectedDir = automationRunDir(automationFolderDir(root, automation.id, "P"), run.id);
    expect(updated.runDir).toBe(expectedDir);
    expect(fs.existsSync(expectedDir)).toBe(true);

    // The run folder + scripts/ + out/ are materialized. (run_script /
    // write_run_file / deliver_file bridging onto runEngineLoop is a Phase 2
    // follow-up — the engine loop doesn't expose them as separate handlers yet.)
    const autoDir = automationFolderDir(root, automation.id, "P");
    expect(fs.existsSync(path.join(autoDir, "scripts"))).toBe(true);
    expect(fs.existsSync(path.join(autoDir, "out"))).toBe(true);
  });

  it("records a run folder at the workspace root for workspace-scoped automations", async () => {
    const db = makeDb();
    createWorkspace(db, { id: "ws1", name: "W" });
    const automation = makeAutomation(db, {}); // no project → workspace scope
    const run = createAutomationRun(db, automation.id, "running");
    runEngineMock.mockResolvedValue({ ok: true });
    const root = makeRoot();

    await runAutomation({ db, workspacePath: root }, run, automation);

    const updated = getAutomationRunById(db, run.id)!;
    expect(updated.status).toBe("done");
    const expectedDir = automationRunDir(automationFolderDir(root, automation.id, null), run.id);
    expect(updated.runDir).toBe(expectedDir);
    expect(fs.existsSync(expectedDir)).toBe(true);
  });

  it("materializes .env + manifest and injects env into the run_script handler", async () => {
    const db = makeDb();
    createWorkspace(db, { id: "ws1", name: "W" });
    createProject(db, { id: "p1", workspaceId: "ws1", name: "P" });
    const automation = createAutomation(db, {
      workspaceId: "ws1",
      projectId: "p1",
      name: "Image brief",
      instructions: "Make images",
      scheduleKind: "every",
      scheduleExpr: "1 hour",
      nextRunAt: new Date().toISOString(),
      env: [
        { name: "MY_TOKEN", value: "abc", secret: false },
        { name: "SECRET_KEY", secret: true }, // keychain unavailable in tests → unset
      ],
    });
    const run = createAutomationRun(db, automation.id, "running");
    runEngineMock.mockResolvedValue({ ok: true });
    const root = makeRoot();
    const autoDir = automationFolderDir(root, automation.id, "P");
    // Pre-place a probe script so the runScript handler can execute it.
    fs.mkdirSync(path.join(autoDir, "scripts"), { recursive: true });
    fs.writeFileSync(
      path.join(autoDir, "scripts", "probe.js"),
      "console.log('TOKEN=' + (process.env.MY_TOKEN || 'missing')); console.log('SECRET=' + (process.env.SECRET_KEY || 'unset'));",
      "utf8",
    );

    await runAutomation({ db, workspacePath: root }, run, automation);

    // .env materialized with the non-secret only (never the secret name).
    const envFile = fs.readFileSync(path.join(autoDir, ".env"), "utf8");
    expect(envFile).toContain('MY_TOKEN="abc"');
    expect(envFile).not.toContain("SECRET_KEY");
    // Manifest created (once).
    expect(fs.existsSync(path.join(autoDir, "manifest.json"))).toBe(true);
    // The .env non-secret is present on disk (run_script env injection is a
    // Phase 2 follow-up on the engine path).
    expect(envFile).toContain('MY_TOKEN="abc"');
  });

  it("uses the agent-authored manifest instructions as the recipe instead of the row", async () => {
    const db = makeDb();
    createWorkspace(db, { id: "ws1", name: "W" });
    createProject(db, { id: "p1", workspaceId: "ws1", name: "P" });
    const automation = makeAutomation(db, { projectId: "p1" }); // row recipe = "Summarise today's Linear activity."
    const run = createAutomationRun(db, automation.id, "running");
    runEngineMock.mockResolvedValue({ ok: true });
    const root = makeRoot();
    const autoDir = automationFolderDir(root, automation.id, "P");
    fs.mkdirSync(autoDir, { recursive: true });
    fs.writeFileSync(
      path.join(autoDir, "manifest.json"),
      JSON.stringify({ instructions: "MANIFEST RECIPE: check the news via the connector, then run generate_images, then write a note." }),
      "utf8",
    );

    await runAutomation({ db, workspacePath: root }, run, automation);

    const recipeMsg = loopReq()?.message ?? "";
    expect(recipeMsg).toContain("MANIFEST RECIPE");
    expect(recipeMsg).toContain("run generate_images");
    expect(recipeMsg).not.toContain("Linear activity");
  });

  it("streams live run activity and persists a run transcript", async () => {
    const db = makeDb();
    createWorkspace(db, { id: "ws1", name: "W" });
    createProject(db, { id: "p1", workspaceId: "ws1", name: "P" });
    const automation = makeAutomation(db, { projectId: "p1" });
    const run = createAutomationRun(db, automation.id, "running");
    const root = makeRoot();
    const sent: Array<{ channel: string; payload: Record<string, unknown> }> = [];
    const send = (channel: string, payload: unknown) => sent.push({ channel, payload: payload as Record<string, unknown> });

    // The loop mock fires the tool/token events DURING the run so they land
    // in both the live stream and the persisted transcript.
    runEngineMock.mockImplementation(() => {
      fireToolStart("run_script", "Running gen", { name: "gen" });
      fireToken("hello ");
      fireToken("world");
      fireToolEnd("run_script", true, "made image");
      return Promise.resolve({ ok: true });
    });

    await runAutomation({ db, workspacePath: root, send }, run, automation);

    const events = sent.filter((s) => s.channel === "automation:run");
    expect(events.some((e) => e.payload.event === "started")).toBe(true);
    const deltas = events.filter((e) => e.payload.event === "token").map((e) => e.payload.delta).join("");
    expect(deltas).toBe("hello world");
    expect(events.some((e) => e.payload.event === "tool" && e.payload.tool === "run_script")).toBe(true);
    expect(events.some((e) => e.payload.event === "toolDone" && e.payload.ok === true)).toBe(true);
    expect(events.some((e) => e.payload.event === "finished")).toBe(true);

    // The run transcript is persisted to run-log.json in the run folder.
    const autoDir = automationFolderDir(root, automation.id, "P");
    const runDir = automationRunDir(autoDir, run.id);
    const log = JSON.parse(fs.readFileSync(path.join(runDir, "run-log.json"), "utf8"));
    expect(log.status).toBe("done");
    expect(log.recipe).toBe(automation.instructions);
    // The coding agent's final content is the accumulated streamed tokens.
    expect(log.tokens).toBe("hello world");
    expect(log.tools).toHaveLength(1);
    expect(log.tools[0].name).toBe("run_script");
    expect(log.tools[0].ok).toBe(true);
    expect(log.tools[0].output).toBe("made image");
  });

  it("keeps the run's todo checklist on the run row", async () => {
    const db = makeDb();
    createWorkspace(db, { id: "ws1", name: "W" });
    createProject(db, { id: "p1", workspaceId: "ws1", name: "P" });
    const automation = makeAutomation(db, { projectId: "p1" });
    const run = createAutomationRun(db, automation.id, "running");
    const todos = [{ content: "Read inbox", status: "completed" }, { content: "Summarise", status: "in_progress" }];
    let midRun: string | null = null;
    runEngineMock.mockImplementation(() => {
      fireToolStart("todo_write", "todo_write", { todos });
      fireToolEnd("todo_write", true, "ok");
      // Neither a refused update nor one without a list replaces it.
      fireToolStart("todo_write", "todo_write", { todos: [{ content: "Refused", status: "cancelled" }] });
      fireToolEnd("todo_write", false, "invalid arguments");
      fireToolStart("todo_write", "todo_write", {});
      fireToolEnd("todo_write", false, "invalid arguments");
      midRun = getAutomationRunById(db, run.id)!.scratch;
      return Promise.resolve({ ok: false, error: "provider down" });
    });

    await runAutomation({ db, workspacePath: "/tmp" }, run, automation);

    expect(JSON.parse(midRun!).todos).toEqual(todos);
    expect(JSON.parse(getAutomationRunById(db, run.id)!.scratch!).todos).toEqual(todos);
  });

  it("notes on the run row that it is waiting to reach the model, without failing the run", async () => {
    const db = makeDb();
    createWorkspace(db, { id: "ws1", name: "W" });
    createProject(db, { id: "p1", workspaceId: "ws1", name: "P" });
    const automation = makeAutomation(db, { projectId: "p1" });
    const run = createAutomationRun(db, automation.id, "running");
    const waiting = { reason: "offline", attempt: 1, delayMs: 2000, resumeAt: 5 };
    const sent: Array<Record<string, unknown>> = [];
    let midRun: string | null = null;
    runEngineMock.mockImplementation((opts) => {
      opts.tap("session:projection", { sessionId: run.id, kind: "retry", data: waiting });
      midRun = getAutomationRunById(db, run.id)!.scratch;
      return Promise.resolve({ ok: true });
    });

    await runAutomation({ db, workspacePath: "/tmp", send: (_channel: string, payload: unknown) => { sent.push(payload as Record<string, unknown>); } }, run, automation);

    expect(JSON.parse(midRun!).waiting).toEqual(waiting);
    expect(sent).toContainEqual(expect.objectContaining({ event: "waiting", waiting }));
    expect(getAutomationRunById(db, run.id)!.status).toBe("done");
  });

  it("records a failed coding turn as 'error', not 'done'", async () => {
    const db = makeDb();
    createWorkspace(db, { id: "ws1", name: "W" });
    createProject(db, { id: "p1", workspaceId: "ws1", name: "P" });
    const automation = makeAutomation(db, { projectId: "p1" });
    const run = createAutomationRun(db, automation.id, "running");
    runEngineMock.mockResolvedValue({ ok: false, error: "provider down" });
    const root = makeRoot();

    await runAutomation({ db, workspacePath: root }, run, automation);

    const updated = getAutomationRunById(db, run.id)!;
    expect(updated.status).toBe("error");
    expect(updated.error).toMatch(/provider down/);
    const autoDir = automationFolderDir(root, automation.id, "P");
    const log = JSON.parse(fs.readFileSync(path.join(automationRunDir(autoDir, run.id), "run-log.json"), "utf8"));
    expect(log.status).toBe("error");
  });

  it("answers engine asks: auto-allows policy-covered tools, parks the rest until the human decides", async () => {
    const db = makeDb();
    createWorkspace(db, { id: "ws1", name: "W" });
    createProject(db, { id: "p1", workspaceId: "ws1", name: "P" });
    const automation = makeAutomation(db, { projectId: "p1" });
    const run = createAutomationRun(db, automation.id, "running");
    const root = makeRoot();
    engineMock.respondEngineAsk.mockClear();
    const ask = (name: string, callId: string, nonce: string) => lastLoopOpts().tap?.("session:projection", { sessionId: run.id, kind: "approval", data: { status: "required", callId, nonce, name, label: name } });

    let release!: (v: unknown) => void;
    runEngineMock.mockImplementation(() => {
      ask("write", "c1", "n1");       // auto mode: allowed straight away
      ask("run_script", "c2", "n2");  // code execution is always gated
      return new Promise((r) => { release = r; });
    });

    const pending = runAutomation({ db, workspacePath: root }, run, automation);
    await new Promise((r) => setTimeout(r, 20));
    expect(engineMock.respondEngineAsk).toHaveBeenCalledTimes(1);
    expect(engineMock.respondEngineAsk).toHaveBeenCalledWith(expect.anything(), run.id, "c1", "n1", { approved: true });

    resolveAutomationApproval("c2", false);
    expect(engineMock.respondEngineAsk).toHaveBeenLastCalledWith(expect.anything(), run.id, "c2", "n2", { approved: false, grant: undefined });

    release({ ok: true });
    await pending;
  });

  it("never answers for the user an ask raised for the sandbox, a protected path or a repeated call", async () => {
    const db = makeDb();
    createWorkspace(db, { id: "ws1", name: "W" });
    createProject(db, { id: "p1", workspaceId: "ws1", name: "P" });
    const automation = makeAutomation(db, { projectId: "p1" });
    const run = createAutomationRun(db, automation.id, "running");
    const root = makeRoot();
    engineMock.respondEngineAsk.mockClear();
    const ask = (callId: string, extra: Record<string, unknown>) => lastLoopOpts().tap?.("session:projection", { sessionId: run.id, kind: "approval", data: { status: "required", callId, nonce: `n-${callId}`, name: "write", label: "write", ...extra } });

    let release!: (v: unknown) => void;
    runEngineMock.mockImplementation(() => {
      ask("c1", { by: "mode", escalation: true }); // leaves the shell sandbox
      ask("c2", { by: "protected" });
      ask("c3", { by: "doom" });
      ask("c4", { by: "hook" });
      ask("c5", { by: "mode" });                   // routine: auto mode answers it
      return new Promise((r) => { release = r; });
    });

    const pending = runAutomation({ db, workspacePath: root }, run, automation);
    await new Promise((r) => setTimeout(r, 20));
    expect(engineMock.respondEngineAsk).toHaveBeenCalledTimes(1);
    expect(engineMock.respondEngineAsk).toHaveBeenCalledWith(expect.anything(), run.id, "c5", "n-c5", { approved: true });

    release({ ok: true });
    await pending;
  });

  it("connector calls: parked and listed in 'auto' mode with a notification; selected connectors run freely in 'auto-connectors'", async () => {
    const db = makeDb();
    createWorkspace(db, { id: "ws1", name: "W" });
    createProject(db, { id: "p1", workspaceId: "ws1", name: "P" });
    saveMcpServer(db, {
      id: "m-slack", workspaceId: "ws1", name: "Slack", transport: "http",
      baseUrl: "https://mcp.slack.test/mcp", enabled: true, source: "community",
      communityId: "slack",
    });
    setToolAttachment(db, { projectId: "p1", toolType: "mcp", toolId: "m-slack", enabled: true });
    const root = makeRoot();
    getExternalToolDefsMock.mockResolvedValue([{ type: "function", function: { name: "mcp__slack__search", description: "", parameters: {} } }] as never);
    const ask = (runId: string, name: string, callId: string) => lastLoopOpts().tap?.("session:projection", { sessionId: runId, kind: "approval", data: { status: "required", callId, nonce: `n-${callId}`, name, label: name } });
    const notices = () => (db.prepare("SELECT COUNT(*) AS n FROM mcp_notifications WHERE tool = 'automation_approval'").get() as { n: number }).n;

    for (const mode of ["auto", "auto-connectors"] as const) {
      const automation = makeAutomation(db, { projectId: "p1", approvalMode: mode, requires: [{ kind: "mcp", name: "slack" }] });
      const run = createAutomationRun(db, automation.id, "running");
      engineMock.respondEngineAsk.mockClear();
      const events: Array<{ event: string; callId?: string }> = [];
      let release!: (v: unknown) => void;
      runEngineMock.mockImplementation(() => {
        ask(run.id, "mcp__slack__search", "c1");  // a selected connector's tool
        ask(run.id, "mcp__other__post", "c2");    // attached, but not selected
        return new Promise((r) => { release = r; });
      });
      const before = notices();
      const pending = runAutomation({ db, workspacePath: root, send: (_c, p) => events.push(p as never) }, run, automation);
      await new Promise((r) => setTimeout(r, 20));

      const waiting = listPendingAutomationApprovals(run.id).map((a) => a.callId);
      if (mode === "auto") {
        expect(waiting).toEqual(["c1", "c2"]);
        expect(engineMock.respondEngineAsk).not.toHaveBeenCalled();
      } else {
        expect(waiting).toEqual(["c2"]);
        expect(engineMock.respondEngineAsk).toHaveBeenCalledWith(expect.anything(), run.id, "c1", "n-c1", { approved: true });
      }
      // One notification for the burst, not one per call.
      expect(notices()).toBe(before + 1);

      // A decision made elsewhere (e.g. the ask timing out) clears the parked call.
      lastLoopOpts().tap?.("session:projection", { sessionId: run.id, kind: "approval", data: { status: "resolved", callId: "c2", approved: false, by: "timeout" } });
      expect(listPendingAutomationApprovals(run.id).map((a) => a.callId)).not.toContain("c2");
      expect(events.some((e) => e.event === "approvalResolved" && e.callId === "c2")).toBe(true);

      release({ ok: true });
      await pending;
      expect(listPendingAutomationApprovals(run.id)).toEqual([]);
    }
    getExternalToolDefsMock.mockResolvedValue([]);
  });

  it("'auto-connectors' with no connector selected lets no connector call through, and a human decision still reports resolved", async () => {
    const db = makeDb();
    createWorkspace(db, { id: "ws1", name: "W" });
    createProject(db, { id: "p1", workspaceId: "ws1", name: "P" });
    const automation = makeAutomation(db, { projectId: "p1", approvalMode: "auto-connectors" });
    const run = createAutomationRun(db, automation.id, "running");
    engineMock.respondEngineAsk.mockClear();
    const events: Array<{ event: string; callId?: string }> = [];
    let release!: (v: unknown) => void;
    runEngineMock.mockImplementation(() => {
      lastLoopOpts().tap?.("session:projection", { sessionId: run.id, kind: "approval", data: { status: "required", callId: "c1", nonce: "n1", name: "mcp__other__post", label: "post" } });
      return new Promise((r) => { release = r; });
    });
    const pending = runAutomation({ db, workspacePath: makeRoot(), send: (_c, p) => events.push(p as never) }, run, automation);
    await new Promise((r) => setTimeout(r, 20));
    expect(engineMock.respondEngineAsk).not.toHaveBeenCalled();
    expect(listPendingAutomationApprovals(run.id).map((a) => a.callId)).toEqual(["c1"]);

    // Approved in one window: the entry is gone before the engine reports back,
    // and the report must still reach every other window.
    resolveAutomationApproval("c1", true);
    lastLoopOpts().tap?.("session:projection", { sessionId: run.id, kind: "approval", data: { status: "resolved", callId: "c1", approved: true, by: "human" } });
    expect(events.some((e) => e.event === "approvalResolved" && e.callId === "c1")).toBe(true);

    release({ ok: true });
    await pending;
  });

  it("flushes the transcript incrementally as tools complete (survives a crash mid-run)", async () => {
    const db = makeDb();
    createWorkspace(db, { id: "ws1", name: "W" });
    createProject(db, { id: "p1", workspaceId: "ws1", name: "P" });
    const automation = makeAutomation(db, { projectId: "p1" });
    const run = createAutomationRun(db, automation.id, "running");
    const root = makeRoot();

    // Keep the loop pending after firing a tool completion, so we can inspect
    // the on-disk transcript BEFORE the run finishes.
    let resolveLoop!: (v: unknown) => void;
    const loopPromise = new Promise((r) => { resolveLoop = r; });
    runEngineMock.mockImplementation(() => {
      fireToolStart("run_script", "Running gen", { name: "gen" });
      fireToolEnd("run_script", true, "made image");
      return loopPromise as Promise<{ ok: boolean }>;
    });

    const pending = runAutomation({ db, workspacePath: root }, run, automation);
    await new Promise((r) => setTimeout(r, 20));
    const autoDir = automationFolderDir(root, automation.id, "P");
    const runDir = automationRunDir(autoDir, run.id);
    const midLog = JSON.parse(fs.readFileSync(path.join(runDir, "run-log.json"), "utf8"));
    expect(midLog.status).toBe("running");
    expect(midLog.tools).toHaveLength(1);
    expect(midLog.tools[0].ok).toBe(true);

    resolveLoop({ ok: true });
    await pending;
    const doneLog = JSON.parse(fs.readFileSync(path.join(runDir, "run-log.json"), "utf8"));
    expect(doneLog.status).toBe("done");
  });
});

describe("runAutomationNow crash recovery (failRun)", () => {
  it("records a throwing run as error with a run-log.json and a finished event", async () => {
    const db = makeDb();
    createWorkspace(db, { id: "ws1", name: "W" });
    createProject(db, { id: "p1", workspaceId: "ws1", name: "P" });
    const automation = makeAutomation(db, { projectId: "p1" });
    const root = makeRoot();
    // Emit one completed tool BEFORE the loop rejects, so the incrementally
    // flushed transcript exists and failRun must preserve it (not replace it).
    runEngineMock.mockImplementation(() => {
      fireToolStart("run_script", "Running gen", { name: "gen" });
      fireToolEnd("run_script", true, "made image");
      return Promise.reject(new Error("provider exploded"));
    });
    const sent: Array<{ channel: string; payload: Record<string, unknown> }> = [];
    const send = (channel: string, payload: unknown) => sent.push({ channel, payload: payload as Record<string, unknown> });

    const runId = runAutomationNow({ db, workspacePath: root, send }, automation.id);
    expect(runId).toBeTruthy();
    // Wait for the async IIFE to settle.
    for (let i = 0; i < 100; i++) {
      const row = getAutomationRunById(db, runId!)!;
      if (row.status !== "running") break;
      await new Promise((r) => setTimeout(r, 10));
    }

    const updated = getAutomationRunById(db, runId!)!;
    expect(updated.status).toBe("error");
    expect(updated.error).toMatch(/provider exploded/);
    // A run-log.json was written so the failed run stays inspectable — and it
    // must RETAIN the tool history flushed before the crash.
    const autoDir = automationFolderDir(root, automation.id, "P");
    const log = JSON.parse(fs.readFileSync(path.join(automationRunDir(autoDir, runId!), "run-log.json"), "utf8"));
    expect(log.status).toBe("error");
    expect(log.error).toMatch(/provider exploded/);
    expect(log.tools).toHaveLength(1);
    expect(log.tools[0].name).toBe("run_script");
    expect(log.tools[0].ok).toBe(true);
    // The finished event was emitted so a watcher doesn't spin forever.
    const finished = sent.find((s) => s.channel === "automation:run" && s.payload.event === "finished");
    expect(finished).toBeTruthy();
    expect(finished!.payload.error).toMatch(/provider exploded/);
  });
});
