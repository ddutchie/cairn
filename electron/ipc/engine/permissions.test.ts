import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentHost, type PromptRequest } from "../../agent/host";
import { chatEngineProfile } from "../../agent/profiles";
import { presetRules } from "../../agent/rules";
import { defineTool } from "../../agent/tool-types";
import { call, makeHarness, makeTools, toolUse, until } from "../../agent/test-harness";
import type { ChatApprovalPolicy } from "../../../shared/agent/chat-approval";
import type { SessionProjection } from "../../../shared/agent/session-projection";
import { resolveEngineProfile, setEngineChatApprovalPolicy, setEnginePermission } from "./permissions";
import { ensureSessionState, forgetSessionState, getSessionState } from "./session-state";

vi.mock("../registry", () => ({ broadcastEvent: vi.fn() }));

const fixtures: Array<{ host: AgentHost; root: string }> = [];
afterEach(async () => {
  for (const { host, root } of fixtures.splice(0)) {
    for (const id of host.runningIds()) host.release(id);
    await rm(root, { recursive: true, force: true });
  }
  forgetSessionState("s1");
  forgetSessionState("s2");
});

async function setup(policy?: ChatApprovalPolicy, onRead?: () => void) {
  const h = makeHarness();
  const root = await mkdtemp(path.join(os.tmpdir(), "cairn-live-permissions-"));
  const projections: SessionProjection[] = [];
  const host = new AgentHost({
    root,
    routeStream: () => ({ model: h.faux.getModel(), streamFn: h.opts().streamFn }),
    resolveProfile: resolveEngineProfile,
    globalRules: (id) => [...presetRules("safe-shell", "cairn-data"), ...(getSessionState(id)?.rules ?? [])],
    send: (_channel, payload) => { if ("kind" in payload) projections.push(payload); },
    askTtlMs: 2_000,
  });
  fixtures.push({ host, root });
  const st = ensureSessionState("s1");
  const chat = policy && chatEngineProfile(policy);
  if (chat) { st.chatApprovalPolicy = policy; st.rules = chat.rules; }
  const tools = makeTools(h.executed).map((tool) => tool.name === "echo" && onRead
    ? { ...tool, execute: async () => { onRead(); return { content: "changed" }; } }
    : tool);
  tools.push(
    defineTool({
      name: "delete", description: "Delete an item", parameters: Type.Object({}),
      risk: () => ({ class: "WRITE_LOCAL" }),
      execute: async (args) => { h.executed.push({ name: "delete", args }); return { content: "deleted" }; },
    }),
    defineTool({
      name: "mcp__x__y", description: "Call a connector", parameters: Type.Object({}),
      risk: () => ({ class: "EXTERNAL" }),
      execute: async (args) => { h.executed.push({ name: "mcp__x__y", args }); return { content: "called" }; },
    }),
  );
  const req: PromptRequest = {
    sessionId: "s1", prompt: "Inspect the repository", cwd: "/ws",
    profile: chat ? chat.profile : { id: "coding", mode: "ask", interactive: true },
    route: { model: "m", baseUrl: "http://x", api: "openai-completions" },
    systemPrompt: "unchanged system prompt", tools,
  };
  const approvals = () => projections.flatMap((p) => p.kind === "approval" ? [p.data] : []);
  const approve = async (callId: string) => {
    await until(() => host.pendingAsks("s1").some((a) => a.callId === callId));
    const ask = host.pendingAsks("s1").find((a) => a.callId === callId);
    expect(ask).toBeDefined();
    expect(host.respondTool("s1", callId, ask!.nonce, { approved: true })).toBe(true);
  };
  return { h, host, req, approvals, approve };
}

describe("live coding permission presets", () => {
  it("Ask → Allow all affects the next call in the same turn and tool batch, without approving the pending card", async () => {
    const t = await setup();
    t.h.faux.setResponses([
      toolUse(call("bash", { command: "git status --short" }, "c1"), call("bash", { command: "git status --porcelain" }, "c2")),
      fauxAssistantMessage("done"),
    ]);
    const run = t.host.prompt(t.req);
    await until(() => t.host.pendingAsks("s1").length > 0);
    setEnginePermission("s1", "yolo", undefined);
    expect(t.host.pendingAsks("s1").map((a) => a.callId)).toEqual(["c1"]);
    await t.approve("c1");
    expect((await run).text).toBe("done");
    expect(t.approvals().filter((a) => a.status === "required").map((a) => a.callId)).toEqual(["c1"]);
    expect(t.h.executed.map((e) => e.name)).toEqual(["bash", "bash"]);
    expect(t.req.profile.mode).toBe("ask"); // Live policy does not mutate the original profile.
  });

  it("Ask → Auto has a working reviewer even though the turn started in Ask", async () => {
    const t = await setup();
    t.h.faux.setResponses([
      toolUse(call("bash", { command: "git status --short" }, "c1")),
      toolUse(call("bash", { command: "git status --porcelain" }, "c2")),
      fauxAssistantMessage('{"verdict":"allow","reason":"Read-only inspection"}'),
      fauxAssistantMessage("done"),
    ]);
    const run = t.host.prompt(t.req);
    await until(() => t.host.pendingAsks("s1").length > 0);
    setEnginePermission("s1", "auto", undefined);
    await t.approve("c1");
    expect((await run).text).toBe("done");
    expect(t.approvals()).toContainEqual(expect.objectContaining({ callId: "c2", status: "resolved", by: "reviewer", approved: true }));
    expect(t.approvals().filter((a) => a.status === "required")).toHaveLength(1);
  });

  it.each(["yolo", "auto"] as const)("%s → Ask tightens permissions during the current turn", async (initial) => {
    const t = await setup(undefined, () => setEnginePermission("s1", "ask", undefined));
    setEnginePermission("s1", initial, undefined);
    t.h.faux.setResponses([toolUse(call("echo", { text: "switch" })), toolUse(call("bash", { command: "git status --short" }, "c2")), fauxAssistantMessage("done")]);
    const run = t.host.prompt(t.req);
    await t.approve("c2");
    await run;
    expect(t.approvals()).toContainEqual(expect.objectContaining({ callId: "c2", status: "required" }));
  });

  it("a running child follows its parent's live preset", async () => {
    const t = await setup();
    t.h.faux.setResponses([toolUse(call("bash", { command: "git status --short" }, "c1"), call("bash", { command: "git status --porcelain" }, "c2")), fauxAssistantMessage("done")]);
    const run = t.host.prompt({ ...t.req, sessionId: "s1.sub-child", parentSession: "s1" });
    await until(() => t.host.pendingAsks("s1").length > 0);
    setEnginePermission("s1", "yolo", undefined);
    await t.approve("c1");
    await run;
    expect(t.h.executed).toHaveLength(2);
    expect(t.host.pendingAsks("s1")).toHaveLength(0);
  });

  it.each(["external", "protected", "sandbox", "hook", "rule", "doom"])("Allow all still asks for %s safeguards", async (kind) => {
    const t = await setup();
    setEnginePermission("s1", "yolo", undefined);
    if (kind === "rule") ensureSessionState("s1").rules = [{ id: "ask-bash", effect: "ask", scope: "session", source: "user", match: { tool: "bash" } }];
    if (kind === "sandbox") t.req.tools = t.req.tools.map((tool) => tool.name === "bash" ? { ...tool, risk: (args) => ({ ...tool.risk(args), escalation: true }) } : tool);
    if (kind === "hook") t.req.hooks = { preTool: async () => ({ decision: "ask", reason: "Hook requires approval" }) };
    const c = kind === "external" ? call("mcp__x__y", {}) : kind === "protected" ? call("write_file", { path: ".env" }) : call("bash", { command: "git status --short" });
    t.h.faux.setResponses([toolUse(c), ...(kind === "doom" ? [toolUse(c), toolUse(c)] : []), fauxAssistantMessage("done")]);
    const run = t.host.prompt(t.req);
    await t.approve("c1");
    await run;
    expect(t.approvals().filter((a) => a.status === "required")).toHaveLength(1);
  });

  it("preserves plan mode, hard-denied tools, and unrelated session/automation profiles", () => {
    setEnginePermission("s1", "yolo", undefined);
    const base = { id: "coding", interactive: true, mode: "ask" as const, deniedTools: ["bash"] };
    expect(resolveEngineProfile("s1", base)).toMatchObject({ mode: "yolo", deniedTools: ["bash"] });
    expect(resolveEngineProfile("s1", { ...base, mode: "plan" }).mode).toBe("plan");
    expect(resolveEngineProfile("s2", base)).toBe(base);
    const automation = { ...base, id: "automation" };
    expect(resolveEngineProfile("s1", automation)).toBe(automation);
  });
});

describe("live global chat approval policy", () => {
  it.each(["external", "allow-all"] as const)("safe → %s updates delete rules and connector permissions mid-turn", async (policy) => {
    const t = await setup("safe");
    t.h.faux.setResponses([toolUse(call("delete", {}, "c1"), call("delete", {}, "c2"), call("mcp__x__y", {}, "c3")), fauxAssistantMessage("done")]);
    const run = t.host.prompt(t.req);
    await until(() => t.host.pendingAsks("s1").length > 0);
    setEngineChatApprovalPolicy(policy);
    await t.approve("c1");
    if (policy === "external") await t.approve("c3");
    await run;
    expect(t.approvals().filter((a) => a.status === "required").map((a) => a.callId)).toEqual(policy === "external" ? ["c1", "c3"] : ["c1"]);
    expect(t.h.executed.map((e) => e.name)).toEqual(["delete", "delete", "mcp__x__y"]);
  });

  it.each(["external", "allow-all"] as const)("%s → safe removes the delete allow in the current turn", async (initial) => {
    const t = await setup(initial, () => setEngineChatApprovalPolicy("safe"));
    t.h.faux.setResponses([toolUse(call("echo", { text: "switch" })), toolUse(call("delete", {}, "c2")), fauxAssistantMessage("done")]);
    const run = t.host.prompt(t.req);
    await t.approve("c2");
    await run;
    expect(getSessionState("s1")!.rules).toEqual([]);
    expect(t.approvals()).toContainEqual(expect.objectContaining({ callId: "c2", status: "required" }));
  });

  it("chat policy changes preserve explicit approval rules and grants", async () => {
    const t = await setup("external");
    const st = ensureSessionState("s1");
    const userRule = { id: "user-delete", effect: "ask" as const, scope: "session" as const, source: "user" as const, match: { tool: "delete" } };
    const grant = { id: "grant-connector", effect: "allow" as const, scope: "session" as const, source: "grant" as const, match: { tool: "mcp__x__y" } };
    st.rules!.push(userRule, grant);
    setEngineChatApprovalPolicy("allow-all");
    expect(st.rules).toEqual([userRule, grant]);
    t.h.faux.setResponses([toolUse(call("delete", {}, "c1")), fauxAssistantMessage("done")]);
    const run = t.host.prompt(t.req);
    await t.approve("c1");
    await run;
    expect(t.approvals().filter((a) => a.status === "required")).toHaveLength(1);
  });

  it("updates every interactive chat and shared child rules, but not explicit internal profiles", () => {
    const chat = ensureSessionState("s1");
    chat.chatApprovalPolicy = "safe";
    chat.rules = [];
    const other = ensureSessionState("s2");
    other.chatApprovalPolicy = "allow-all";
    const child = ensureSessionState("s1.sub-child");
    child.rules = chat.rules;
    const rules = chat.rules;
    setEngineChatApprovalPolicy("external");
    expect(chat.chatApprovalPolicy).toBe("external");
    expect(other.chatApprovalPolicy).toBe("external");
    expect(child.chatApprovalPolicy).toBeUndefined();
    expect(child.rules).toBe(rules);
    expect(child.rules).toHaveLength(1);
    setEngineChatApprovalPolicy("safe");
    expect(child.rules).toEqual([]);
    const internal = { id: "chat", interactive: true, mode: "yolo" as const };
    expect(resolveEngineProfile("s1.sub-child", internal)).toBe(internal);
  });
});
