import { mkdtemp, readdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Context } from "@earendil-works/pi-ai";
import { measureRequest } from "./request-measure";
import { MCP_INSTRUCTIONS_PREFIX, PROJECT_INSTRUCTIONS_HEADING, SKILL_LIST_PREFIX } from "../../shared/agent/prompt-markers";
import { captureRequest, KEEP_REQUESTS, latestRequest } from "./request-capture";
import { scaleBreakdown, withBreakdown } from "../../shared/agent/session-wire";
import { estimateToolCallTokens } from "../../shared/agent/token-estimate";

const x = (n: number) => "x".repeat(n);

function sample(): Context {
  return {
    systemPrompt: `${x(398)}\n\n${PROJECT_INSTRUCTIONS_HEADING}\n${x(800 - PROJECT_INSTRUCTIONS_HEADING.length - 1)}`,
    tools: [
      { name: "read", description: x(100), parameters: { type: "object" } as never },
      { name: "mcp__github__search", description: x(200), parameters: { type: "object" } as never },
    ],
    messages: [
      { role: "user", content: `hi${x(38)}\n\n<session_context>\n${SKILL_LIST_PREFIX}:\n${x(300)}\n</session_context>`, timestamp: 0 },
      { role: "assistant", content: [{ type: "toolCall", id: "c1", name: "read", arguments: { path: "a" } }], api: "openai-completions", provider: "p", model: "m", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "toolUse", timestamp: 0 },
      { role: "toolResult", toolCallId: "c1", toolName: "read", content: [{ type: "text", text: x(4000) }], isError: false, timestamp: 0 },
    ],
  } as Context;
}

describe("measureRequest", () => {
  it("splits the request into its parts", () => {
    const m = measureRequest(sample());
    expect(m.systemPrompt).toBe(100);
    expect(m.rules).toBe(200);
    expect(m.tools).toBeGreaterThan(25);
    expect(m.mcp).toBeGreaterThan(m.tools);
    expect(m.skills).toBeGreaterThan(75);
    expect(m.toolOutputs).toBe(1000);
    expect(m.conversation).toBeGreaterThan(9);
    expect(m.conversation).toBeLessThan(m.skills);
  });

  it("counts MCP server instructions with the connectors, with or without project instructions", () => {
    const mcp = `\n\n${MCP_INSTRUCTIONS_PREFIX}${x(400 - MCP_INSTRUCTIONS_PREFIX.length - 2)}`;
    const withRules = measureRequest({ systemPrompt: `${x(398)}\n\n${PROJECT_INSTRUCTIONS_HEADING}\n${x(800 - PROJECT_INSTRUCTIONS_HEADING.length - 1)}${mcp}`, messages: [] });
    expect(withRules).toMatchObject({ systemPrompt: 100, rules: 200, mcp: 100 });
    const withoutRules = measureRequest({ systemPrompt: `${x(400)}${mcp}`, messages: [] });
    expect(withoutRules).toMatchObject({ systemPrompt: 100, rules: 0, mcp: 100 });
  });

  it("finds the skill list in one pass, and stops at an opening tag that never closes", () => {
    const open = "<session_context>\n";
    const many = measureRequest({ messages: [{ role: "user", content: open.repeat(50_000), timestamp: 0 }] });
    expect(many.skills).toBe(0);
    const block = `<session_context>\n${SKILL_LIST_PREFIX}:\n${x(100)}\n</session_context>`;
    const mixed = measureRequest({ messages: [{ role: "user", content: `<session_context>\nplan\n</session_context>${block}${open}`, timestamp: 0 }] });
    expect(mixed.skills).toBe(Math.ceil(block.length / 4));
  });

  it("counts the whole system prompt as system prompt without project instructions", () => {
    const m = measureRequest({ systemPrompt: x(80), messages: [] });
    expect(m).toMatchObject({ systemPrompt: 20, rules: 0 });
  });
});

describe("scaleBreakdown", () => {
  const sumOf = (b: object) => Object.values(b as Record<string, number>).reduce((a, n) => a + n, 0);

  it("makes the parts add up to the provider's count", () => {
    const scaled = scaleBreakdown(measureRequest(sample()), 9_001)!;
    expect(sumOf(scaled)).toBe(9_001);
    expect(scaled.toolOutputs).toBeGreaterThan(scaled.systemPrompt);
  });

  it("keeps the total when rounding every part up would overshoot it", () => {
    const even = { systemPrompt: 100, rules: 100, tools: 100, mcp: 100, skills: 100, subagentDefinitions: 0, toolOutputs: 100, conversation: 100 };
    const scaled = scaleBreakdown(even, 4)!;
    expect(sumOf(scaled)).toBe(4);
    expect(Object.values(scaled).every((n) => n >= 0)).toBe(true);
  });

  it("gives no breakdown when the provider reported no prompt tokens", () => {
    expect(scaleBreakdown(measureRequest(sample()), 0)).toBeUndefined();
    expect(withBreakdown(measureRequest(sample()), 0)).toEqual({});
    expect(withBreakdown(undefined, 100)).toEqual({});
  });
});

describe("estimateToolCallTokens", () => {
  it("counts the call and the result", () => {
    expect(estimateToolCallTokens("read", { path: "abc" }, x(400))).toEqual({ call: 5, result: 100 });
    expect(estimateToolCallTokens("read", undefined, undefined)).toEqual({ call: 1, result: 0 });
  });
});

describe("captureRequest", () => {
  it("writes the request, strips image data and keeps only the newest files", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "cairn-capture-"));
    const ctx = sample();
    ctx.messages.push({ role: "user", content: [{ type: "image", data: x(5000), mimeType: "image/png" }], timestamp: 0 });
    const model = { id: "m", provider: "p", api: "openai-completions", baseUrl: "http://x", contextWindow: 1000, maxTokens: 100 } as never;
    let t = 1_700_000_000_000;
    for (let i = 0; i < KEEP_REQUESTS + 3; i++) await captureRequest(root, "s1", { context: ctx, model, options: { sessionId: "s1" }, attempt: 0 }, () => t++);
    const files = await readdir(path.join(root, "s1", "requests"));
    expect(files).toHaveLength(KEEP_REQUESTS);
    const latest = await latestRequest(root, "s1");
    expect(latest?.endsWith(`${t - 1}-0.json`)).toBe(true);
    const body = JSON.parse(await readFile(latest!, "utf8"));
    expect(body.request.systemPrompt).toBe(ctx.systemPrompt);
    expect(body.request.messages.at(-1).content[0].data).toBe("<5000 base64 chars>");
    expect(body.estimatedTokens.toolOutputs).toBe(1000);
    expect(JSON.stringify(body)).not.toContain("apiKey");
  });

  it("has nothing to show for a session without captures", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "cairn-capture-"));
    expect(await latestRequest(root, "none")).toBeUndefined();
  });
});
