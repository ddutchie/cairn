/**
 * What a model request is made of, measured from the request itself just before it is sent:
 * the system prompt (and the project instructions inside it), the tool definitions (built-in and
 * connector), the skill list, the conversation and the tool results. Character-based estimates;
 * the adapter scales them to the provider's reported prompt size (`scaleBreakdown`).
 */
import type { Context, Message } from "@earendil-works/pi-ai";
import { estimateTextTokens, IMAGE_TOKENS } from "../../shared/agent/token-estimate";
import type { SessionUsageBreakdown } from "../../shared/agent/session-wire";
import { PROJECT_INSTRUCTIONS_HEADING, SKILL_LIST_PREFIX } from "../../shared/agent/prompt-markers";

/** Connector tools: `mcp__server__tool`, and the shared MCP resource tools. */
const isConnectorTool = (name: string) => name.startsWith("mcp__") || /^(list|read)_mcp_resource/.test(name);

const SESSION_CONTEXT = /<session_context>\n([\s\S]*?)\n<\/session_context>/g;

/** Characters of a user prompt that are the skill list, and the rest. */
function splitUserText(text: string): { skills: number; rest: number } {
  let skills = 0;
  for (const m of text.matchAll(SESSION_CONTEXT)) if (m[1].startsWith(SKILL_LIST_PREFIX)) skills += m[0].length;
  return { skills, rest: text.length - skills };
}

function addMessage(out: SessionUsageBreakdown, chars: { skills: number; conversation: number; toolOutputs: number }, m: Message): void {
  if (m.role === "assistant") {
    for (const b of m.content) {
      if (b.type === "text") chars.conversation += b.text.length;
      else if (b.type === "thinking") chars.conversation += b.thinking.length;
      else if (b.type === "toolCall") chars.conversation += b.name.length + JSON.stringify(b.arguments ?? {}).length;
    }
    return;
  }
  const blocks = typeof m.content === "string" ? [{ type: "text" as const, text: m.content }] : m.content;
  for (const b of blocks) {
    if (b.type !== "text") { if (m.role === "toolResult") out.toolOutputs += IMAGE_TOKENS; else out.conversation += IMAGE_TOKENS; continue; }
    if (m.role === "toolResult") { chars.toolOutputs += b.text.length; continue; }
    const { skills, rest } = splitUserText(b.text);
    chars.skills += skills;
    chars.conversation += rest;
  }
}

/** Estimated tokens per part of the request. */
export function measureRequest(context: Context): SessionUsageBreakdown {
  const out: SessionUsageBreakdown = { systemPrompt: 0, rules: 0, tools: 0, mcp: 0, skills: 0, subagentDefinitions: 0, toolOutputs: 0, conversation: 0 };
  const system = context.systemPrompt ?? "";
  const at = system.indexOf(PROJECT_INSTRUCTIONS_HEADING);
  out.systemPrompt = estimateTextTokens(at >= 0 ? at : system.length);
  out.rules = at >= 0 ? estimateTextTokens(system.length - at) : 0;
  for (const t of context.tools ?? []) {
    const n = estimateTextTokens(JSON.stringify({ name: t.name, description: t.description, parameters: t.parameters }));
    if (isConnectorTool(t.name)) out.mcp += n; else out.tools += n;
  }
  const chars = { skills: 0, conversation: 0, toolOutputs: 0 };
  for (const m of context.messages) addMessage(out, chars, m);
  out.skills += estimateTextTokens(chars.skills);
  out.conversation += estimateTextTokens(chars.conversation);
  out.toolOutputs += estimateTextTokens(chars.toolOutputs);
  return out;
}
