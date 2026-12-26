/**
 * Cairn's own data tools (notes, tasks, board, idea flow, graph…) as AgentTools.
 * Schemas come from TOOL_SCHEMAS and execution stays in the shared executor, so
 * behaviour is identical to the other surfaces; only the wrapper is new.
 */
import type Database from "better-sqlite3";
import type { BrowserWindow } from "electron";
import * as z from "zod";
import { executeTool } from "./cairn-executor";
import type { LLMConfig } from "../../lib/llm";
import type { ChatRequest } from "../../lib/chat-prompt";
import { CHAT_QUERY_DB_DESCRIPTION, compactToolSchemas, findLiveNoteByTitle, TOOL_SCHEMAS, toolParametersJsonSchema } from "../host-store";
import { APPROVAL_SAFE_TOOLS, PEOPLE_READ_ACTIONS, approvalPreview, confirmsByDefault } from "../../../shared/agent/tool-risk";
import { defineTool, type AgentTool, type ToolContext } from "../tool-types";
import type { RiskInfo } from "../rules";
import { fail, fromJsonSchema, ok, renderValue } from "./schema";

export interface CairnToolDeps {
  getDb: () => Database.Database;
  req: ChatRequest;
  workspacePath: string;
  llmConfig: LLMConfig;
  getWin?: () => BrowserWindow | null;
  /** Blocks until the human answers; wired to the question UI. Without it ask_questions echoes. */
  /** Tool names to withhold on this surface. */
  exclude?: ReadonlySet<string>;
  askQuestions?: (questions: unknown[], ctx: ToolContext) => Promise<unknown>;
}

const ASK_QUESTIONS_DESCRIPTION =
  "Ask the user a structured list of clarifying questions via an inline form and WAIT for their answers. This tool BLOCKS: it returns the user's answers as the tool result ({ok:true, answers:[{id, custom}]}). Do NOT write a closing message telling the user to fill in a form — just call the tool, then continue using the answers it returns to complete the task in the same turn.";

/** Tools whose result the chat draws as a card: cut JSON would leave no card. */
const CARD_TOOLS = new Set(["propose_tasks", "suggest_connections", "ask_questions"]);

/**
 * Why replacing a note's text is refused: the note is too long for one result, so the model may
 * have seen only its start and end, and rewriting it from that would lose the middle.
 */
function longNoteRefusal(db: Database.Database, args: Record<string, unknown>, maxResultChars = Infinity): string | undefined {
  if (typeof args.content !== "string" || args.overwrite === true) return undefined;
  const existing = findLiveNoteByTitle(db, String(args.projectId), String(args.title));
  const text = typeof existing?.content === "string" ? existing.content : "";
  // As get_item sends it: JSON, with the note's other fields around it.
  if (JSON.stringify(text).length + 1_000 <= maxResultChars) return undefined;
  return `"${String(args.title)}" is too long to read in one go, so replacing its text could lose parts you haven't seen. Change it with edit_note, or read all of it first and pass overwrite:true.`;
}

export function cairnRisk(name: string, args: Record<string, unknown> = {}): RiskInfo {
  if (APPROVAL_SAFE_TOOLS.has(name)) return { class: "READ" };
  if (name === "people" && PEOPLE_READ_ACTIONS.has(String(args.action))) return { class: "READ" };
  // Deletes, archives and merges (confirmsByDefault) ask even where Cairn data writes are allowed:
  // WRITE_LOCAL with no workspace path, so the workspace-edits preset never covers it either.
  if (confirmsByDefault(name, args)) return { class: "WRITE_LOCAL" };
  return { class: "WRITE_CAIRN" };
}

export function cairnTools(deps: CairnToolDeps, opts: { exclude?: ReadonlySet<string>; compact?: boolean; /** Chat's full set: `query_db` lists the main tables. */ chat?: boolean } = {}): AgentTool[] {
  const tools: AgentTool[] = [];
  const entries = (opts.compact ? compactToolSchemas() : Object.entries(TOOL_SCHEMAS)) as Array<[string, { description: string; schema: z.ZodType }]>;
  for (const [name, entry] of entries) {
    if (opts.exclude?.has(name)) continue;
    const { schema } = entry;
    const description = opts.chat && !opts.compact && name === "query_db" ? CHAT_QUERY_DB_DESCRIPTION : entry.description;
    const risk = cairnRisk(name);
    tools.push(defineTool({
      name,
      description: name === "ask_questions" && deps.askQuestions ? ASK_QUESTIONS_DESCRIPTION : description,
      parameters: fromJsonSchema(toolParametersJsonSchema(schema)),
      risk: (args) => (name === "people" ? cairnRisk(name, args as Record<string, unknown>) : risk),
      preview: (args) => approvalPreview(name, args),
      ...(CARD_TOOLS.has(name) ? { maxResultChars: Infinity } : {}),
      concurrency: risk.class === "READ" ? "parallel" : "exclusive",
      async execute(args, ctx) {
        if (name === "ask_questions" && deps.askQuestions) {
          const questions = (args as { questions?: unknown[] }).questions;
          if (Array.isArray(questions) && questions.length > 0) {
            try {
              return ok(renderValue({ ok: true, answers: await deps.askQuestions(questions, ctx) }));
            } catch (err) {
              return fail(`ask_questions failed: ${err instanceof Error ? err.message : String(err)}`);
            }
          }
        }
        const refusal = name === "ensure_note" ? longNoteRefusal(deps.getDb(), args as Record<string, unknown>, ctx.maxResultChars) : undefined;
        if (refusal) return fail(refusal);
        const out = await executeTool(
          deps.getDb(), deps.req, deps.workspacePath, deps.llmConfig, name, args as Record<string, unknown>,
          undefined, deps.getWin, undefined, ctx.callId,
        );
        const failed = !!out && typeof out === "object" && typeof (out as { error?: unknown }).error === "string";
        return { content: renderValue(out), ...(failed ? { isError: true } : {}) };
      },
    }));
  }
  return tools;
}
