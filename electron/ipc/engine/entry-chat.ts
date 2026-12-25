/**
 * Chat entry points: chat turns, ask answers, compaction. (F5/B4: split out of
 * `electron/ipc/engine-bridge.ts`; no logic changes.)
 */
import type { DbContext } from "../result-helpers";
import { broadcastEvent } from "../registry";
import { getEngineHost } from "./host";
import { runEnginePrompt } from "./prompt";
import { chatApprovalPolicyFor, chatSystemPrompt } from "./permissions";
import type { Attachment } from "../../agent/attachments";
import type { ChatRequest } from "../../lib/chat-prompt";
import { currentDateFact, openProjectFact } from "../../lib/session-facts";
import type { ContextFact } from "../../agent/host";
import type { AgentLLMConfig } from "../../lib/session-runtime-types";
import { makeSessionProjection } from "../../../shared/agent/session-projection";
import { rejectBusy } from "../session-guards";
import { routeFromConfig } from "../../agent/route";
import { usesCompactChatTools } from "../../../shared/models/model-catalog";
import { mentionContext } from "./mentions";

/** Today's date and the open project, sent when they change. */
function chatFacts(ctx: DbContext, req: ChatRequest): ContextFact[] {
  const project = req.projectId
    ? ctx.db.prepare("SELECT id, name FROM projects WHERE id = ? AND deleted_at IS NULL").get(req.projectId) as { id: string; name: string } | undefined
    : undefined;
  const where = openProjectFact({ workspaceId: req.workspaceId, project });
  return where ? [currentDateFact(), where] : [currentDateFact()];
}

/** A chat turn on the engine. Mirrors the checks `runChatPrompt` makes before it starts. */
export async function runEngineChat(ctx: DbContext, req: ChatRequest): Promise<void> {
  const sessionId = `chat-${req.threadId}`;
  const h = getEngineHost(ctx);
  if (h.isRunning(sessionId)) {
    rejectBusy(sessionId, "Session is busy — please wait for the current turn to finish.");
    return;
  }
  // Lazy: chat-handlers.ts pulls in the pop-out window module, which needs a live Electron `app` at import time.
  const { resolveAIConfig } = await import("../chat-handlers");
  // No key is not refused here: a self-hosted provider on the network needs none, and a hosted one
  // that does answers with its own error, which is shown in plain words.
  const { provider, baseUrl, model, apiKey } = resolveAIConfig(req.config);
  const policy = chatApprovalPolicyFor(req);
  const contextWindow = req.config?.contextLimit ?? req.config?.contextWindow;
  // A request with its own system prompt (the PRD chat) was written for the full toolset.
  const compact = !req.systemPrompt && usesCompactChatTools(contextWindow);
  await runEnginePrompt({
    ctx, sessionId, prompt: req.message, cwd: ctx.workspacePath, attachments: req.images as Attachment[] | undefined,
    projectId: req.projectId, workspaceId: req.workspaceId,
    systemPrompt: chatSystemPrompt(req, policy, compact),
    llmConfig: {
      baseUrl, model, apiKey, provider,
      maxSteps: req.config?.maxSteps ?? 30,
      temperature: req.config?.temperature,
      maxTokens: req.config?.maxTokens,
      contextWindow,
      reasoningEffort: req.config?.reasoningEffort,
      isReasoningModel: req.config?.isReasoningModel,
      apiMode: req.config?.apiMode,
    } as AgentLLMConfig,
    chat: { req, policy, compact },
    // The PRD chat's own prompt carries its date and project.
    currentFacts: req.systemPrompt ? undefined : () => chatFacts(ctx, req),
    context: [req.context, mentionContext(ctx, req.workspaceId, req.message)].filter(Boolean).join("\n\n") || undefined,
  });
}

/** Answer an ask raised by a headless run. */
export function respondEngineAsk(ctx: DbContext, sessionId: string, callId: string, nonce: string | undefined, decision: { approved: boolean; grant?: "session" | "command" | "workspace" }): boolean {
  return getEngineHost(ctx).respondTool(sessionId, callId, nonce, decision);
}

/** `/compact`: fold the older history of a coding or chat session now. */
export async function compactEngineSession(ctx: DbContext, args: { sessionId: string; cwd: string; llmConfig: AgentLLMConfig }): Promise<"compacted" | "nothing" | "busy"> {
  const h = getEngineHost(ctx);
  if (h.isRunning(args.sessionId)) return "busy";
  broadcastEvent("session:projection", makeSessionProjection(args.sessionId, "compact", { status: "start" }));
  try {
    return (await h.compact(args.sessionId, args.cwd, routeFromConfig(args.llmConfig))) ? "compacted" : "nothing";
  } catch (err) {
    broadcastEvent("session:projection", makeSessionProjection(args.sessionId, "compact", { status: "end" }));
    throw err;
  }
}
