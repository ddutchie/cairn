/**
 * Cairn — IPC handlers for session persistence (`db:session:*`).
 *
 * The agent loop itself lives in `electron/ipc/session-runtime-handlers.ts` (streaming events
 * via `session:*`). These channels are the READ surface used by the
 * renderer's SessionPane to load coding-agent session history from the engine
 * JSONL session log (session-as-truth) plus a small SQLite metadata layer
 * for the session index + todos.
 *
 * Extracted from the god-file `ipc/handlers.ts` (P2 of the cleanup plan).
 */

import { registerContractHandle } from "./registry";
import { handle, type DbContext } from "./result-helpers";
import * as q from "../db/queries";
import { assertSafeId } from "./path-safety";
import { listConversationSessions } from "../db/workspace-queries";
import type { ReplayMessage, ReplaySubagent } from "../../shared/agent/session-wire";
import { destroyEngineSession, engineOwns, getEngineHost, readEnginePermissions, setEnginePermission } from "./engine-bridge";
import { getCachedConfig } from "../lib/config-cache";
import { removeSessionWorktree } from "../lib/session-worktree";
import { errMsg } from "../host-shared/errors";
import type { ApprovalMode } from "../../shared/agent/approval-mode";
import type { AgentSessionMessage } from "../../shared/agent/session-wire";

/** Map shared ReplayMessage[] to the coding-agent message shape the renderer expects. */
function toAgentMessages(messages: ReplayMessage[]): AgentSessionMessage[] {
  return messages.map((m) => ({
    id: m.id,
    role: m.role as "user" | "assistant",
    content: m.content,
    reasoning: m.reasoning ?? null,
    toolCalls: (m.toolCalls && m.toolCalls.length
      ? m.toolCalls.map((tc) => ({ callId: tc.callId, name: tc.tool, label: tc.label, args: tc.args, output: tc.output, error: tc.error, ok: tc.ok !== false, running: false }))
      : null),
    subagents: ((m as ReplayMessage & { subagents?: ReplaySubagent[] }).subagents ?? null),
    stats: m.stats ?? null,
    // ReplayMessage does not currently preserve event timestamps. Do not stamp
    // every historical message with "now"; the renderer will omit the label.
    timestamp: "",
  }));
}

export function registerSessionHandlers(ctx: DbContext): void {
  registerContractHandle("db:session:list", (_e, { projectId }) => handle(() => q.getCodingSessions(ctx.db, projectId)));
  registerContractHandle("db:session:create", (_e, args) => handle(() => q.createCodingSession(ctx.db, args)));
  // Deleting removes the engine session too, not just the Agent view's row: otherwise its log stayed
  // on disk and searchable from memory.
  // The Agent view's row goes last, so a failed cleanup leaves the session listed and the delete retryable.
  registerContractHandle("db:session:delete", (_e, { id }) => handle(async () => {
    assertSafeId(id, "sessionId");
    await destroyEngineSession(ctx, id);
    q.saveSessionTodos(ctx.db, id, []);
    // Its worktree folder goes too; the branch stays, with any unfinished work committed to it.
    // A fork still working in the folder keeps it: the row passes to the fork. (A fork's own
    // delete leaves its parent's worktree alone: it has no row.)
    const worktree = q.getSessionWorktree(ctx.db, id);
    let keptWorktree: { path: string; branch: string; reason: string } | null = null;
    if (worktree) {
      const heir = q.sessionsInWorktree(ctx.db, worktree.path).find((s) => s.id !== id);
      if (heir) {
        q.reassignSessionWorktree(ctx.db, id, heir.id);
      } else {
        const title = q.getCodingSessionById(ctx.db, id)?.taskTitle ?? "";
        try {
          await removeSessionWorktree(worktree, { discard: false, title });
        } catch (err) {
          // Don't let a git failure (a commit hook, signing, a lock) make the session undeletable.
          // The folder stays on disk with its work, and the user is told where.
          console.warn(`[session:delete] kept worktree ${worktree.path}: ${errMsg(err)}`);
          keptWorktree = { path: worktree.path, branch: worktree.branch, reason: errMsg(err) };
        }
        q.deleteSessionWorktree(ctx.db, id);
      }
    }
    q.deleteCodingSession(ctx.db, id);
    return { keptWorktree };
  }));
  // Fork: the new session starts as a copy of another one's conversation. Chat → chat, chat → coding
  // and coding → coding only: a coding history is full of file and shell tool calls a chat cannot make.
  registerContractHandle("session:fork", (_e, { from, to, cwd }) => handle(async () => {
    assertSafeId(from, "sessionId");
    assertSafeId(to, "sessionId");
    const fromChat = from.startsWith("chat-");
    const toChat = to.startsWith("chat-");
    if (from.includes(".sub-")) throw new Error("A subagent's session cannot be forked.");
    if (!fromChat && toChat) throw new Error("A coding session can only be forked into another coding session.");
    if (!fromChat && q.getCodingSessionById(ctx.db, from)?.role !== "default") throw new Error("This session cannot be forked.");
    if (fromChat && !toChat && !cwd) throw new Error("Forking a chat into a coding session needs a code folder.");
    if (!(await engineOwns(ctx, from))) throw new Error("There is nothing to fork yet: the session has no messages.");
    return { records: await getEngineHost(ctx).fork({ from, to, cwd, keepRules: fromChat === toChat }) };
  }));

  // Topic groups for a project's conversations. Each call embeds a batch of unindexed exchanges first.
  registerContractHandle("session:groups", (_e, req) => handle(async () => {
    const sessions = req.sessions.filter((s) => { try { assertSafeId(s.id, "sessionId"); return true; } catch { return false; } });
    const { sessionIndexDeps } = await import("./engine/prompt");
    const deps = await sessionIndexDeps(ctx.db, req.workspaceId);
    if (!deps) return { enabled: false as const };
    const { groupSessions } = await import("../lib/session-groups");
    return groupSessions(deps, { ...req, sessions });
  }));
  // Conversation search for the global search panel: words always, meaning when embeddings are on.
  registerContractHandle("session:search", (_e, req) => handle(async () => {
    const query = req.query.trim().slice(0, 200);
    const sessions = listConversationSessions(ctx.db, req.workspaceId, req.projectId);
    if (!query || !sessions.length) return { results: [], semantic: false, remaining: 0 };
    const projectOf = new Map(sessions.map((s) => [s.sessionId, s.projectId]));
    const allowed = new Set(projectOf.keys());
    const { sessionIndexDeps } = await import("./engine/prompt");
    const idx = await sessionIndexDeps(ctx.db, req.workspaceId);
    const { findSessions, searchSessionsSemantic } = await import("../agent/index");
    const { hostRoot } = await import("./engine/legacy-sessions");
    const found = await findSessions({
      root: hostRoot(),
      workspaceSessionIds: () => allowed,
      semantic: idx ? (text, limit) => searchSessionsSemantic(idx, allowed, text, limit) : undefined,
    }, query, { limit: Math.min(20, Math.max(1, req.limit ?? 12)) });
    return { semantic: found.semantic, remaining: found.remaining, results: found.matches.map((m) => ({ ...m, projectId: projectOf.get(m.id) ?? null })) };
  }));
  registerContractHandle("session:groups:rename", (_e, { groupId, name }) => handle(async () => {
    const { renameGroup } = await import("../lib/session-groups");
    await renameGroup(ctx.db, groupId, name.slice(0, 80));
  }));

  registerContractHandle("db:session:todos", (_e, { sessionId }) => handle(() => q.getSessionTodos(ctx.db, sessionId)));

  // ── session:permissions ──────────────────────────────────────────────
  // On-demand permission-preset select for the renderer switcher (initial
  // mount; live changes arrive via session:projection kind:"permissions" from
  // permissions-bridge). Same {ok:true,value}|{ok:false,code,message} envelope
  // as subagent:* — unavailable while the presets service is inject-gated on
  // per-turn `shell` (the switcher hides until then). Writes go through the
  // `/permission <preset>` command, not here.
  registerContractHandle("session:permissions", (_e, { sessionId }) => handle(async () => {
    try {
      return { ok: true as const, value: readEnginePermissions(sessionId, getCachedConfig().agentConfig?.mode as ApprovalMode | undefined) };
    } catch (err) {
      const code = (err as { code?: string })?.code ?? "internal";
      return { ok: false as const, code, message: err instanceof Error ? err.message : "permissions snapshot failed" };
    }
  }));

  // ── session:permissions:set ──────────────────────────────────────────
  // Preset switch for the renderer switcher; works while the session is idle.
  registerContractHandle("session:permissions:set", (_e, { sessionId, preset }) => handle(async () => {
    try {
      return { ok: true as const, value: setEnginePermission(sessionId, preset, getCachedConfig().agentConfig?.mode as ApprovalMode | undefined) };
    } catch (err) {
      const code = (err as { code?: string })?.code ?? "internal";
      return { ok: false as const, code, message: err instanceof Error ? err.message : "permission switch failed" };
    }
  }));

  // Session-as-truth load: rebuild the transcript from the engine's session log.
  registerContractHandle("db:session:messages", (_e, { sessionId }) => handle(async () => {
    if (!sessionId) return { messages: [] as AgentSessionMessage[] };
    // Sessions that live in the native engine replay from their own log.
    if (await engineOwns(ctx, sessionId)) {
      const { messages, usage, title, contextRing, todos } = await getEngineHost(ctx).loadMessages(sessionId);
      return { messages: toAgentMessages(messages), usage, title, contextRing, todos };
    }
    return { messages: [] as AgentSessionMessage[] };
  }));
}
