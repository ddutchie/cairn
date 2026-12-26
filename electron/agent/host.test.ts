import { mkdtemp, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import { AgentHost, SessionBusyError, type HostDeps, type PromptRequest } from "./host";
import { presetRules } from "./rules";
import { goalTools } from "./tools/goal";
import { scheduleTools } from "./tools/schedule";
import { subagentTools } from "./tools/subagent";
import { todoTool } from "./tools/todo";
import { outputTool } from "./tools/output";
import { readOutput } from "./tool-output";
import { readSession } from "./session/log";
import { replayFromRecords } from "./session/replay";
import { defineTool } from "./tool-types";
import { call, makeHarness, makeTools, toolUse, until } from "./test-harness";

async function setup(init: Partial<HostDeps> = {}) {
  const root = init.root ?? await mkdtemp(path.join(os.tmpdir(), "agent-host-"));
  const h = makeHarness();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sent: Array<{ channel: string; payload: any }> = [];
  const streamFn = h.opts().streamFn;
  const host = new AgentHost({
    send: (channel, payload) => sent.push({ channel, payload }),
    routeStream: () => ({ model: h.faux.getModel(), streamFn }),
    askTtlMs: 2_000,
    ...init,
    root,
  });
  const executed: Array<{ name: string; args: unknown }> = [];
  const req = (over: Partial<PromptRequest> = {}): PromptRequest => ({
    sessionId: "s1", prompt: "hello", cwd: "/ws",
    profile: { id: "coding", interactive: true, mode: "ask" },
    route: { baseUrl: "http://x", model: "m", api: "openai-completions" },
    systemPrompt: "sys", tools: makeTools(executed), ...over,
  });
  const of = (type: string) => sent.filter((s) => s.channel === "session:event" && s.payload.event.type === type);
  const proj = (kind: string) => sent.filter((s) => s.channel === "session:projection" && s.payload.kind === kind);
  return { root, h, host, sent, req, executed, of, proj };
}

describe("AgentHost", () => {
  it("runs a turn, forwards renderer events and persists the log", async () => {
    const t = await setup();
    t.h.faux.setResponses([fauxAssistantMessage("hi there")]);
    await t.host.prompt(t.req());
    expect(t.of("turn/start")).toHaveLength(1);
    expect(t.of("assistant/message")).toHaveLength(1);
    expect(t.of("turn/end")[0].payload.event.data.reason.kind).toBe("stop");
    expect(t.proj("title")[0].payload.data.title).toBe("hello");
    expect(await readdir(path.join(t.root, "s1"))).toContain("session.cairn.jsonl");
    expect(t.host.isRunning("s1")).toBe(false);
  });

  describe("messages sent while a turn runs", () => {
    /** A turn of `steps` tool calls that queues messages while the first one runs. */
    const steering = async (queue: Array<{ id: string; input: string; context?: string }>, over: Partial<PromptRequest> = {}) => {
      const t = await setup();
      const seen: string[][] = [];
      const tools = [defineTool({
        name: "work", description: "Work", parameters: Type.Object({}), risk: () => ({ class: "READ" }),
        execute: async () => { if (!t.of("user/message").length) t.host.setInbox("s1", queue); return { content: "worked" }; },
      })];
      const reply = (message: ReturnType<typeof fauxAssistantMessage>) => (context: { messages: Array<{ role: string; content: unknown }> }) => {
        seen.push(context.messages.map((m) => `${m.role}:${typeof m.content === "string" ? m.content : ""}`));
        return message;
      };
      t.h.faux.setResponses([reply(toolUse(call("work", {}, "c1"))), reply(fauxAssistantMessage("done")), reply(fauxAssistantMessage("next"))] as never);
      const outcome = await t.host.prompt(t.req({ tools, ...over }));
      return { t, seen, outcome };
    };

    it("takes them in at the next step, logs them and tells the window", async () => {
      const { t, seen, outcome } = await steering([{ id: "q1", input: "use blue", context: "ctx" }, { id: "q2", input: "and hurry" }]);
      expect(seen).toHaveLength(2);
      expect(seen[1].slice(-3)).toEqual(["toolResult:", "user:use blue\n\nctx", "user:and hurry"]);
      expect(outcome).toMatchObject({ reason: "stop", text: "done" });
      expect(t.of("user/message").map((e) => e.payload.event.data)).toEqual([{ id: "q1", text: "use blue" }, { id: "q2", text: "and hurry" }]);
      const log = await readSession(t.root, "s1");
      expect(replayFromRecords(log!.records).messages.map((m) => [m.role, m.content])).toEqual([
        ["user", "hello"], ["assistant", ""], ["user", "use blue"], ["user", "and hurry"], ["assistant", "done"],
      ]);
      // Taken once: the next turn starts without them.
      await t.host.prompt(t.req({ prompt: "again" }));
      expect(seen[2].filter((m) => m.startsWith("user:use blue"))).toHaveLength(1);
    });

    it("leaves them to the window when the turn ends without another step", async () => {
      const t = await setup();
      t.h.faux.setResponses([() => { t.host.setInbox("s1", [{ id: "q1", input: "late" }]); return fauxAssistantMessage("done"); }, toolUse(call("echo", { text: "x" })), fauxAssistantMessage("ok")] as never);
      await t.host.prompt(t.req());
      await t.host.prompt(t.req({ prompt: "late" }));
      expect(t.of("user/message")).toEqual([]);
    });

    it("does not take one it has no step left to answer", async () => {
      const { t, outcome } = await steering([{ id: "q1", input: "more" }], { maxSteps: 1 });
      expect(outcome.reason).toBe("max-steps");
      expect(t.of("user/message")).toEqual([]);
    });

    it("forgets one that is withdrawn before it is taken", async () => {
      const { t } = await steering([]);
      expect(t.of("user/message")).toEqual([]);
    });

    it("runs the prompt hook, and goes on without a message it blocks", async () => {
      const { t, seen, outcome } = await steering([{ id: "q1", input: "secret" }, { id: "q2", input: "fine" }], {
        hooks: { userPrompt: async (text) => (text === "secret" ? { block: "no" } : {}) },
      });
      expect(seen[1].filter((m) => m.startsWith("user:"))).toEqual(["user:hello", "user:fine"]);
      expect(t.of("user/message")[0].payload.event.data).toEqual({ id: "q1", text: "secret", blocked: true });
      expect(outcome.reason).toBe("stop");
    });
  });

  it("numbers renderer events in order", async () => {
    const t = await setup();
    t.h.faux.setResponses([fauxAssistantMessage("a")]);
    await t.host.prompt(t.req());
    const seqs = t.sent.filter((s) => s.channel === "session:event").map((s) => s.payload.event.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(seqs.length);
  });

  it("round-trips an approval through respondTool; a wrong nonce is refused", async () => {
    const t = await setup();
    t.h.faux.setResponses([toolUse(call("write_file", { path: "src/a.ts" }, "c1")), fauxAssistantMessage("done")]);
    const run = t.host.prompt(t.req());
    await until(() => t.proj("approval").length > 0);
    const ask = t.proj("approval").find((p) => p.payload.data.status === "required")!.payload.data;
    expect(t.host.pendingAsks("s1")).toHaveLength(1);
    expect(t.host.respondTool("s1", "c1", "wrong-nonce", { approved: true })).toBe(false);
    expect(t.host.respondTool("s1", "c1", undefined, { approved: true })).toBe(false);
    expect(t.host.respondTool("s1", "c1", ask.nonce, { approved: true })).toBe(true);
    await run;
    expect(t.executed.map((e) => e.name)).toEqual(["write_file"]);
    expect(t.proj("approval").some((p) => p.payload.data.status === "resolved")).toBe(true);
    expect(t.host.pendingAsks("s1")).toHaveLength(0);
  });

  it("saves a workspace grant for the call it was given on, and only that one", async () => {
    const saved: Array<{ tool?: string; command?: unknown }> = [];
    const t = await setup({ onWorkspaceGrant: (_s, rule) => saved.push(rule.match) });
    t.h.faux.setResponses([toolUse(call("write_file", { path: "src/a.ts" }, "c1")), toolUse(call("bash", { command: "rm -rf build" }, "c2")), fauxAssistantMessage("done")]);
    const run = t.host.prompt(t.req());
    await until(() => t.host.pendingAsks("s1").some((a) => a.callId === "c1"));
    t.host.respondTool("s1", "c1", t.host.pendingAsks("s1")[0].nonce, { approved: true, grant: "workspace" });
    await until(() => t.host.pendingAsks("s1").some((a) => a.callId === "c2"));
    expect(saved).toEqual([{ tool: "write_file", path: { within: "workspace" } }]);
    // A grant for this session only is never saved to the workspace.
    t.host.respondTool("s1", "c2", t.host.pendingAsks("s1")[0].nonce, { approved: true, grant: "command" });
    await run;
    expect(saved).toHaveLength(1);
  });

  it("an 'always allow' grant survives a restart because it is in the log", async () => {
    const t = await setup();
    t.h.faux.setResponses([toolUse(call("write_file", { path: "src/a.ts" }, "c1")), fauxAssistantMessage("ok")]);
    const run = t.host.prompt(t.req());
    await until(() => t.proj("approval").length > 0);
    t.host.respondTool("s1", "c1", t.proj("approval")[0].payload.data.nonce, { approved: true, grant: "session" });
    await run;

    const t2 = await setup({ root: t.root });
    t2.h.faux.setResponses([toolUse(call("write_file", { path: "src/b.ts" }, "c2")), fauxAssistantMessage("again")]);
    await t2.host.prompt(t2.req());
    expect(t2.proj("approval").filter((p) => p.payload.data.status === "required")).toHaveLength(0);
    expect(t2.executed.map((e) => e.name)).toEqual(["write_file"]);
  });

  it("restores conversation history after a restart", async () => {
    const t = await setup();
    t.h.faux.setResponses([fauxAssistantMessage("first answer")]);
    await t.host.prompt(t.req());
    const t2 = await setup({ root: t.root });
    t2.h.faux.setResponses([fauxAssistantMessage("second")]);
    await t2.host.prompt(t2.req({ prompt: "follow up" }));
    const loaded = await t2.host.loadMessages("s1");
    expect(loaded.messages.map((m) => [m.role, m.content])).toEqual([["user", "hello"], ["assistant", "first answer"], ["user", "follow up"], ["assistant", "second"]]);
  });

  it("rejects a second prompt while one is running and aborts cleanly", async () => {
    const t = await setup();
    t.h.faux.setResponses([toolUse(call("write_file", { path: "src/a.ts" }, "c1")), fauxAssistantMessage("never")]);
    const run = t.host.prompt(t.req());
    await until(() => t.host.runningIds().length > 0);
    expect(t.host.runningIds()).toEqual(["s1"]);
    await expect(t.host.prompt(t.req())).rejects.toBeInstanceOf(SessionBusyError);
    t.host.abort("s1");
    await run;
    expect(t.of("turn/end").at(-1)!.payload.event.data.reason.kind).toBe("aborted");
    expect(t.host.isRunning("s1")).toBe(false);
  });

  it("replay shows tool calls with their results", async () => {
    const t = await setup({ globalRules: () => presetRules("workspace-edits") });
    t.h.faux.setResponses([toolUse(call("echo", { text: "x" }, "c1")), fauxAssistantMessage("done")]);
    await t.host.prompt(t.req());
    const { messages, usage } = await t.host.loadMessages("s1");
    const assistant = messages.find((m) => m.role === "assistant")!;
    expect(assistant.toolCalls).toMatchObject([{ tool: "echo", callId: "c1", ok: true, output: "echo:x" }]);
    expect(assistant.content).toBe("done");
    expect(usage?.promptTokens).toBeGreaterThan(0);
  });

  it("reports each assistant message for usage accounting", async () => {
    const seen: Array<[string, number]> = [];
    const t = await setup({ onAssistantMessage: (id, m) => seen.push([id, m.usage.input]) });
    t.h.faux.setResponses([toolUse(call("echo", { text: "x" }, "c1")), fauxAssistantMessage("done")]);
    await t.host.prompt(t.req());
    expect(seen.map(([id]) => id)).toEqual(["s1", "s1"]);
  });

  it("a renamed title is pinned, survives a restart and wins over the derived one", async () => {
    const t = await setup();
    t.h.faux.setResponses([fauxAssistantMessage("a"), fauxAssistantMessage("b")]);
    await t.host.prompt(t.req());
    expect(await t.host.rename("s1", "  My chat  ")).toBe("My chat");
    expect(t.proj("title").at(-1)!.payload.data.title).toBe("My chat");
    const t2 = await setup({ root: t.root });
    expect(await t2.host.title("s1")).toBe("My chat");
    await t2.host.prompt(t2.req({ prompt: "another" }));
    expect(await t2.host.title("s1")).toBe("My chat");
    await expect(t.host.rename("s1", "   ")).rejects.toThrow();
  });

  it("destroy removes the log", async () => {
    const t = await setup();
    t.h.faux.setResponses([fauxAssistantMessage("x")]);
    await t.host.prompt(t.req());
    await t.host.destroy("s1");
    expect(await readdir(t.root)).toEqual([]);
    expect(await t.host.title("s1")).toBeNull();
  });

  it("sends attached images with the prompt and logs them for replay", async () => {
    const t = await setup();
    t.h.faux.setResponses([fauxAssistantMessage("nice")]);
    await t.host.prompt(t.req({ images: [{ mediaType: "image/png", data: "AAAA", name: "a.png" }] }));
    const reopened = new AgentHost({ root: t.root, send: () => {}, routeStream: () => ({ model: t.h.faux.getModel(), streamFn: t.h.opts().streamFn }) });
    const first = (await reopened.loadMessages("s1")).messages[0];
    expect(first).toMatchObject({ role: "user", content: "hello" });
    t.h.faux.setResponses([fauxAssistantMessage("again")]);
    await reopened.prompt(t.req({ prompt: "and now?" }));
    const log = await (await import("node:fs/promises")).readFile(path.join(t.root, "s1", "session.cairn.jsonl"), "utf8");
    expect(log).toContain('"images":[{"mediaType":"image/png","data":"AAAA","name":"a.png"}]');
  });

  it("compacts on demand, logging and projecting the compaction", async () => {
    const t = await setup();
    for (const text of ["one", "two", "three"]) {
      t.h.faux.setResponses([fauxAssistantMessage(`reply to ${text}`)]);
      await t.host.prompt(t.req({ prompt: text.repeat(10_000) }));
    }
    t.h.faux.setResponses([fauxAssistantMessage("a summary")]);
    expect(await t.host.compact("s1", "/ws", t.req().route)).toBe(true);
    expect(t.proj("compact-result")[0].payload.data).toEqual({});
    expect((await t.host.loadMessages("s1")).messages.at(-1)?.toolCalls).toEqual([expect.objectContaining({ tool: "compaction", output: "a summary" })]);
    expect(t.proj("compact").at(-1)?.payload.data).toMatchObject({ status: "end" });
  });

  it("asks for consent before a turn reaches the model, and a no stops the turn", async () => {
    const asked: Array<{ baseUrl: string; unattended: boolean }> = [];
    const t = await setup({
      consent: async (route, { unattended }) => {
        asked.push({ baseUrl: route.baseUrl, unattended });
        throw new Error("You chose not to send your notes and messages to x.");
      },
    });
    t.h.faux.setResponses([fauxAssistantMessage("should not be sent")]);
    await t.host.prompt(t.req({ profile: { id: "automation", interactive: true, mode: "ask" } }));
    expect(asked).toEqual([{ baseUrl: "http://x", unattended: true }]);
    expect(t.of("assistant/message")).toHaveLength(0);
    expect(JSON.stringify(t.of("turn/end"))).toContain("chose not to send");
    expect(t.host.isRunning("s1")).toBe(false);
  });

  it("refuses to compact a session that is mid-turn", async () => {
    const t = await setup();
    t.h.faux.setResponses([fauxAssistantMessage("slow")]);
    const running = t.host.prompt(t.req());
    await expect(t.host.compact("s1", "/ws", t.req().route)).rejects.toThrow(/busy/);
    await running;
  });

  describe("subagents", () => {
    async function withSubagents() {
      const t = await setup();
      const childTools = makeTools(t.executed);
      const deps = {
        run: async (parent: string, r: { childId?: string; prompt: string }) => {
          const childId = r.childId ?? `${parent}.sub-${Math.random().toString(16).slice(2, 8)}`;
          const out = await t.host.prompt(t.req({ sessionId: childId, parentSession: parent, prompt: r.prompt, tools: childTools }));
          return { childId, ...out };
        },
        list: (parent: string) => t.host.listChildren(parent),
        interrupt: () => false,
        transcript: (parent: string) => t.host.transcript(parent),
      };
      const parentTools = [...makeTools(t.executed), ...subagentTools(deps)];
      return { ...t, parentTools };
    }

    it("runs a child in its own log and returns its report to the parent", async () => {
      const t = await withSubagents();
      t.h.faux.setResponses([
        toolUse(call("subagent", { description: "look around", prompt: "find the answer" }, "c1")),
        fauxAssistantMessage("the answer is 42"),
        fauxAssistantMessage("the subagent says 42"),
      ]);
      await t.host.prompt(t.req({ tools: t.parentTools }));

      const result = t.of("tool/result")[0].payload.event.data;
      expect(result.output).toContain("the answer is 42");
      const traces = t.proj("subagent-trace").map((p) => p.payload.data);
      expect(traces.map((d) => d.trace)).toEqual(expect.arrayContaining(["status", "usage"]));
      expect(traces.every((d) => d.parentSession === "s1")).toBe(true);
      expect(traces.find((d) => d.status === "start")).toMatchObject({ instruction: "find the answer" });
      expect(traces.find((d) => d.status === "done")).toBeTruthy();

      const children = await t.host.listChildren("s1");
      expect(children).toHaveLength(1);
      expect(children[0]).toMatchObject({ running: false, label: "find the answer" });
      expect((await readdir(t.root)).filter((n) => n.startsWith("s1.sub-"))).toHaveLength(1);
      // The child's own turn never shows up as a parent turn.
      expect(t.of("turn/start")).toHaveLength(1);
      expect(t.proj("title")).toHaveLength(1);
    });

    it("asks through the parent session, so one approval card answers it", async () => {
      const t = await withSubagents();
      t.h.faux.setResponses([
        toolUse(call("subagent", { description: "write it", prompt: "write a.ts" }, "c1")),
        toolUse(call("write_file", { path: "/ws/a.ts" }, "w1")),
        fauxAssistantMessage("wrote it"),
        fauxAssistantMessage("done"),
      ]);
      const running = t.host.prompt(t.req({ tools: t.parentTools }));
      await until(() => t.host.pendingAsks("s1").length > 0);
      const ask = t.host.pendingAsks("s1")[0];
      expect(ask).toMatchObject({ sessionId: "s1", callId: "w1", tool: "write_file" });
      expect(t.host.respondTool("s1", "w1", ask.nonce, { approved: true })).toBe(true);
      await running;
      expect(t.executed.map((e) => e.name)).toContain("write_file");
      const approvals = t.proj("approval").map((p) => p.payload.data);
      expect(approvals.find((a) => a.status === "required")).toMatchObject({ callId: "w1", sessionId: "s1" });
    });

    it("lets `delegate` see the conversation and `send_message` continue a child", async () => {
      const t = await withSubagents();
      t.h.faux.setResponses([
        toolUse(call("delegate", { description: "review", prompt: "review it" }, "c1")),
        fauxAssistantMessage("looks fine"),
        fauxAssistantMessage("parent done"),
      ]);
      await t.host.prompt(t.req({ prompt: "ship the feature", tools: t.parentTools }));
      const [child] = await t.host.listChildren("s1");
      const first = (await t.host.loadMessages(child.id)).messages[0].content;
      expect(first).toContain("<parent_conversation>");
      expect(first).toContain("ship the feature");

      t.h.faux.setResponses([
        toolUse(call("send_message", { id: child.id, message: "and the tests?" }, "c2")),
        fauxAssistantMessage("tests pass"),
        fauxAssistantMessage("parent again"),
      ]);
      await t.host.prompt(t.req({ prompt: "follow up", tools: t.parentTools }));
      expect(t.of("tool/result").at(-1)?.payload.event.data.output).toContain("tests pass");
      expect((await t.host.loadMessages(child.id)).messages.filter((m) => m.role === "user")).toHaveLength(2);
    });

    it("deletes a session's subagents with it", async () => {
      const t = await withSubagents();
      t.h.faux.setResponses([toolUse(call("subagent", { description: "x", prompt: "y" }, "c1")), fauxAssistantMessage("r"), fauxAssistantMessage("ok")]);
      await t.host.prompt(t.req({ tools: t.parentTools }));
      await t.host.destroy("s1");
      expect(await readdir(t.root)).toEqual([]);
    });
  });

  describe("goals and reminders", () => {
    it("keeps prompting while the goal is active and stops when the model completes it", async () => {
      const t = await setup();
      const goalDeps = {
        get: () => t.host.goal("s1"),
        create: (o: string, n?: number) => t.host.createGoal("s1", o, n),
        update: (p: { phase?: "complete" }) => t.host.updateGoal("s1", p),
      };
      const tools = [...makeTools(t.executed), ...goalTools(goalDeps)];
      t.h.faux.setResponses([
        toolUse(call("create_goal", { objective: "ship it" }, "c1")),
        fauxAssistantMessage("started"),
        fauxAssistantMessage("round one done"),
        toolUse(call("update_goal", { phase: "complete" }, "c2")),
        fauxAssistantMessage("finished"),
      ]);
      await t.host.prompt(t.req({ tools }));
      expect(t.of("turn/start")).toHaveLength(3);
      const goals = t.proj("goal").map((p) => p.payload.data);
      expect(goals.map((g) => g.operation)).toEqual(["create", "round", "round", "update"]);
      expect(goals.at(-1).goal).toMatchObject({ phase: "complete", roundsStarted: 2 });
      expect(await t.host.readGoal("s1")).toMatchObject({ phase: "complete" });
    });

    it("stops after maxRounds even if the goal is still active", async () => {
      const t = await setup();
      const tools = [...makeTools(t.executed), ...goalTools({ get: () => t.host.goal("s1"), create: (o, n) => t.host.createGoal("s1", o, n), update: (p) => t.host.updateGoal("s1", p) })];
      t.h.faux.setResponses([toolUse(call("create_goal", { objective: "x", maxRounds: 1 }, "c1")), fauxAssistantMessage("a"), fauxAssistantMessage("b")]);
      await t.host.prompt(t.req({ tools }));
      expect(t.of("turn/start")).toHaveLength(2);
      expect(t.host.goal("s1")).toMatchObject({ phase: "active", roundsStarted: 1 });
    });

    it("fires a reminder as a new turn and survives a reopen", async () => {
      const t = await setup();
      const tools = [...makeTools(t.executed), ...scheduleTools({
        list: () => t.host.schedules("s1"),
        add: (p, at, k) => t.host.addSchedule("s1", p, at, k),
        cancel: (id) => t.host.cancelSchedule("s1", id),
      })];
      t.h.faux.setResponses([toolUse(call("schedule_create", { prompt: "check the build", afterMinutes: 0 }, "c1")), fauxAssistantMessage("ok"), fauxAssistantMessage("build checked")]);
      await t.host.prompt(t.req({ tools }));
      await until(() => t.of("turn/start").length === 2, 6_000);
      await until(() => !t.host.isRunning("s1"));
      expect(t.of("turn/start")).toHaveLength(2);
      expect(await t.host.readSchedules("s1")).toEqual([]);

      t.h.faux.setResponses([toolUse(call("schedule_create", { prompt: "later", afterMinutes: 60 }, "c2")), fauxAssistantMessage("ok")]);
      await t.host.prompt(t.req({ tools }));
      const [pending] = t.host.schedules("s1");
      expect(pending.prompt).toBe("later");
      t.host.release("s1");
      expect((await t.host.readSchedules("s1")).map((e) => e.prompt)).toEqual(["later"]);
      expect(await t.host.cancelSchedule("s1", pending.id)).toBe(false); // closed session: nothing armed to cancel
    });

    it("hands finished-job notices to the next turn", async () => {
      const t = await setup();
      t.h.faux.setResponses([fauxAssistantMessage("a"), fauxAssistantMessage("b")]);
      await t.host.prompt(t.req());
      t.host.notify("s1", "Background job job-1 completed.");
      await t.host.prompt(t.req({ prompt: "next" }));
      // The model sees the notice; the logged prompt stays what the user typed.
      const users = (await t.host.loadMessages("s1")).messages.filter((m) => m.role === "user");
      expect(users.at(-1)!.content).toBe("next");
      const logged = (await readSession(t.root, "s1"))!.records.map((r) => r.event).filter((e) => e.type === "user/message").at(-1)!;
      expect(logged).toMatchObject({ content: "next", context: expect.stringContaining("<notice>Background job job-1 completed.</notice>") });
    });

    it("fires a reminder that fell due before the session was prompted again after a restart", async () => {
      const t = await setup();
      const tools = [...makeTools(t.executed), ...scheduleTools({ list: () => t.host.schedules("s1"), add: (p, at, kind) => t.host.addSchedule("s1", p, at, kind), cancel: (id) => t.host.cancelSchedule("s1", id) })];
      t.h.faux.setResponses([fauxAssistantMessage("a")]);
      await t.host.prompt(t.req({ tools }));
      await t.host.addSchedule("s1", "check the build", new Date(Date.now() + 40), "after");
      t.host.release("s1"); // restart: the timer is gone and there is no request to copy
      await new Promise((r) => setTimeout(r, 60));
      t.h.faux.setResponses([fauxAssistantMessage("b"), fauxAssistantMessage("checked")]);
      await t.host.prompt(t.req({ tools, prompt: "back again" }));
      await until(() => t.host.schedules("s1").length === 0 && !t.host.isRunning("s1"));
      const users = (await t.host.loadMessages("s1")).messages.filter((m) => m.role === "user").map((m) => m.content);
      expect(users).toContain("Reminder: check the build");
    });
  });

  describe("reads", () => {
    it("replays subagent blocks on the dispatching message, with todos and the context ring", async () => {
      const t = await setup();
      const childTools = makeTools(t.executed);
      const deps = {
        run: async (parent: string, r: { childId?: string; prompt: string }) => {
          const childId = `${parent}.sub-${Math.random().toString(16).slice(2, 8)}`;
          return { childId, ...(await t.host.prompt(t.req({ sessionId: childId, parentSession: parent, prompt: r.prompt, tools: childTools }))) };
        },
        list: (parent: string) => t.host.listChildren(parent), interrupt: () => false, transcript: () => "",
      };
      const tools = [...makeTools(t.executed), ...subagentTools(deps), todoTool()];
      t.h.faux.setResponses([
        toolUse(call("todo_write", { todos: [{ content: "look", status: "in_progress" }] }, "c0"), call("subagent", { description: "first", prompt: "find alpha" }, "c1"), call("subagent", { description: "second", prompt: "find beta" }, "c2")),
        fauxAssistantMessage("alpha is here"), fauxAssistantMessage("beta is there"),
        fauxAssistantMessage("both found"),
      ]);
      await t.host.prompt(t.req({ tools }));
      for (const reopened of [false, true]) {
        if (reopened) t.host.release("s1");
        const loaded = await t.host.loadMessages("s1");
        const dispatcher = loaded.messages.find((m) => (m as unknown as { subagents?: unknown[] }).subagents?.length)!;
        const subs = (dispatcher as unknown as { subagents: Array<{ instruction: string; result?: string }> }).subagents;
        expect(subs.map((s) => s.instruction).sort()).toEqual(["find alpha", "find beta"]);
        expect(dispatcher.toolCalls?.map((c) => c.tool)).toEqual(["todo_write"]);
        expect(loaded.subagents).toHaveLength(2);
        expect(loaded.todos).toEqual([{ id: "1", title: "look", status: "in_progress" }]);
        expect(loaded.contextRing?.currentModel).toBeTruthy();
        expect(Object.values(loaded.contextRing!.byModel)[0].turns).toBe(2);
      }
    });
  });
});

describe("context upkeep", () => {
  const big = (n: number) => "w".repeat(n);

  it("appends a new date without changing anything already sent", async () => {
    const requests: Array<{ system?: string; messages: string[] }> = [];
    const t = await setup({ onRequest: (_id, r) => { requests.push({ system: r.context.systemPrompt, messages: r.context.messages.map((m) => JSON.stringify(m.content)) }); } });
    t.h.faux.setResponses([1, 2, 3].map((n) => fauxAssistantMessage(`ok ${n}`)));
    let today = "Monday";
    const req = t.req({ currentFacts: () => [{ label: "Current date", value: today }] });
    await t.host.prompt(req);
    await t.host.prompt(req);
    today = "Tuesday";
    await t.host.prompt(req);
    for (let i = 1; i < requests.length; i++) {
      expect(requests[i].system).toBe(requests[i - 1].system);
      expect(requests[i].messages.slice(0, requests[i - 1].messages.length)).toEqual(requests[i - 1].messages);
    }
    const all = requests[2].messages.join("\n");
    expect(all.match(/Current date: Monday/g)).toHaveLength(1);
    expect(requests[2].messages.at(-1)).toContain("Current date: Tuesday");
  });

  it("cuts a huge result, saves the whole of it and logs what the model saw", async () => {
    const t = await setup();
    const tool = { ...makeTools([])[0], execute: async () => ({ content: big(200_000) }) };
    t.h.faux.setResponses([toolUse(call("echo", { text: "x" }, "c1")), fauxAssistantMessage("done")]);
    await t.host.prompt(t.req({ tools: [tool, outputTool({ root: t.root })] }));
    const logged = (await readSession(t.root, "s1"))!.records.map((r) => r.event).find((e) => e.type === "tool/result") as { text: string };
    expect(logged.text.length).toBeLessThan(51_000);
    const id = /id "([a-f0-9]+)"/.exec(logged.text)![1];
    expect((await readOutput(t.root, "s1", id))!.length).toBe(200_000);
  });

  it("puts the date and the plan back when a compaction folds them away mid-turn", async () => {
    const t = await setup();
    const model = { ...t.h.faux.getModel(), contextWindow: 7_000, maxTokens: 1_000 };
    const host = new AgentHost({ root: t.root, send: () => {}, routeStream: () => ({ model, streamFn: t.h.opts().streamFn }) });
    const tool = { ...makeTools([])[0], execute: async () => ({ content: big(12_000) }) };
    t.h.faux.setResponses([
      ...[1, 2, 3, 4, 5, 6].map((n) => toolUse(call("echo", { text: `${n}` }, `c${n}`))),
      ...Array.from({ length: 6 }, () => fauxAssistantMessage("SUMMARY or answer")),
    ]);
    const plan = "<session_context>\nTHE PLAN\n</session_context>";
    await host.prompt(t.req({ tools: [tool], standingContext: [plan], currentFacts: () => [{ label: "Current date", value: "Monday" }] }));
    const event = (await readSession(t.root, "s1"))!.records.map((r) => r.event).find((e) => e.type === "compaction") as { summary: string; context?: string };
    expect(event.summary).not.toContain("THE PLAN");
    expect(event.context).toContain("THE PLAN");
    expect(event.context).toContain("Current date: Monday");
  });

  it("writes summaries early only where allowed and someone is waiting", async () => {
    const run = async (allowed: boolean, interactive: boolean) => {
      const t = await setup();
      const model = { ...t.h.faux.getModel(), contextWindow: 9_000, maxTokens: 1_000 };
      const host = new AgentHost({ root: t.root, send: () => {}, backgroundSummaries: () => allowed, routeStream: () => ({ model, streamFn: t.h.opts().streamFn }) });
      t.h.faux.setResponses(Array.from({ length: 6 }, () => fauxAssistantMessage(big(11_000))));
      const req = t.req({ profile: { id: "coding", interactive, mode: "ask" }, prompt: big(6_000) });
      await host.prompt(req);
      await host.prompt(req);
      return t.h.faux.state.callCount;
    };
    expect(await run(true, true)).toBeGreaterThan(await run(false, true));
    expect(await run(true, false)).toBe(await run(false, false));
  });
});
