/**
 * Cairn — Tool executor for the AI chat loop
 *
 * Implements the `executeTool` function that handles each AI tool call,
 * dispatching to DB queries, file operations, and other helpers.
 */

import type Database from "better-sqlite3";
import type { BrowserWindow } from "electron";
import type { CairnSnapshot } from "../../lib/read-tools";
import { type LLMConfig } from "../../lib/llm";
import type { ChatRequest, ToolArgs } from "../../lib/chat-prompt";
import {
  commitWithNoteFile,
  createHostStore,
  newId,
  TOOL_LABELS,
  TOOL_SCHEMAS,
  aiWriteLock,
  toolResultError,
  agentHiddenNoteIds,
} from "../host-store";
import { executeHandler as executeMcpTool } from "../../mcp/tools";
import { CONSOLIDATED_TOOLS, runConsolidatedTool } from "../../mcp/tools/consolidated";
import { lazy } from "../../host-shared/lazy";
import { guardHiddenNotes } from "../../mcp/tools/people-privacy";
import { get_today } from "../../mcp/tools/today";
import { parseProposedTasks } from "../../../shared/capture/note-tasks";
import { localDate } from "../../../shared/today/brief";

/**
 * Execute one chat tool. Consolidated (model-facing) tools are translated onto
 * the per-operation handlers by `runConsolidatedTool`, which calls back in here
 * with `handlerOnly` set so each handler keeps chat's own behaviour (AI write
 * locks, the active-context read) without re-entering the adapter.
 */
export async function executeTool(
  db: Database.Database,
  req: ChatRequest,
  workspacePath: string,
  llmConfig: LLMConfig,
  name: string,
  args: ToolArgs,
  emit?: (event: { tool: string; label: string; args: Record<string, unknown>; callId?: string }) => void,
  getWin?: () => BrowserWindow | null,
  emitDone?: (event: { tool: string; cairnRef?: { type: "note" | "task"; id: string; title: string }; externalRef?: { url: string; title?: string; snippet?: string }; output?: string; callId?: string; ok?: boolean; error?: string }) => void,
  callId?: string,
  handlerOnly = false,
): Promise<unknown> {
  emit?.({ tool: name, label: TOOL_LABELS[name]?.(args) ?? name, args, callId });
  const host = createHostStore(db);
  // Loaded on first use only — most tools forward to SQL-backed handlers.
  const snap = lazy(() => host.getFullSnapshot() as CairnSnapshot);

  const result = await (async () => {
    if (!handlerOnly && CONSOLIDATED_TOOLS.has(name)) {
      return runConsolidatedTool(
        db, name, args,
        (handler, a) => executeTool(db, req, workspacePath, llmConfig, handler, a, undefined, getWin, undefined, undefined, true),
        { surface: "chat", activeWorkspaceId: req.workspaceId ?? undefined },
      );
    }
    // ── Shared read tools (also used by the MCP server) ──────────
    {
      const res = host.executeReadTool(snap, name, args);
      if (res.handled) return res.result;
    }

  switch (name) {
    case "get_active_context": {
      const workspace = snap.workspaces.find((w) => w.id === req.workspaceId) ?? snap.workspaces[0];
      const project = snap.projects.find((p) => p.id === req.projectId)
        ?? snap.projects.filter((p) => !p.archivedAt)[0];

      const columns = project
        ? snap.columns
            .filter((c) => c.projectId === project.id)
            .sort((a, b) => a.order - b.order)
            .map((col) => ({
              columnId: col.id,
              name: col.name,
              type: col.type,
              taskCount: snap.cards.filter((c) => c.columnId === col.id && !c.archivedAt).length,
            }))
        : [];

      const recentNotes = snap.notes
        .filter((n) => !n.archivedAt && (!project || n.projectId === project.id))
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
        .slice(0, 10)
        .map((n) => ({ noteId: n.id, title: n.title, folder: n.folder ?? "", updatedAt: n.updatedAt }));

      // Include recent tasks per column so task-related queries don't need a separate list_tasks call.
      // `columnName` is intentionally omitted here — the `columns` array above already carries the
      // columnId→name mapping. Tests/assertions only check `columnId` on each recentTasks entry.
      const recentTasks = columns.map((col) => ({
        columnId: col.columnId,
        tasks: snap.cards
          .filter((c) => c.columnId === col.columnId && !c.archivedAt)
          .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
          .slice(0, 5)
          .map((c) => {
            const t: Record<string, unknown> = { taskId: c.id, title: c.title, priority: c.priority };
            if (c.dueDate) t.dueDate = c.dueDate;
            return t;
          }),
      }));

      const allProjects = snap.projects
        .filter((p) => !p.archivedAt)
        .map((p) => {
          // Omit default-status "active" — the agent already sees the enum via
          // get_cairn_context conventions, and most projects are active.
          const out: Record<string, unknown> = { projectId: p.id, name: p.name };
          if (p.status !== "active") out.status = p.status;
          return out;
        });

      const tags = snap.tags.map((t) => ({ id: t.id, name: t.name, color: t.color }));

      // activeProject: drop default `status: "active"` for the same reason as allProjects.
      const activeProjectOut: Record<string, unknown> | null = project
        ? { projectId: project.id, name: project.name }
        : null;
      if (project && project.status !== "active") activeProjectOut!.status = project.status;

      return {
        workspace: workspace ? { workspaceId: workspace.id, name: workspace.name } : null,
        activeProject: activeProjectOut,
        allProjects,
        columns,
        recentNotes,
        recentTasks,
        tags,
      };
    }
    case "get_cairn_context":
    case "search_notes":
    case "search_tasks":
    case "get_note":
    case "get_task":
    case "get_idea_flow_rules":
    case "delete_note":
    case "delete_task":
    case "bulk_update_task_status":
    case "create_task":
    case "list_ready_tasks":
    case "claim_task":
    case "add_task_progress":
    case "list_overdue_tasks":
    case "list_tasks_due":
    case "list_folders":
    case "list_templates":
    case "upsert_project":
    case "delete_project":
    case "create_tag":
    case "tag_task":
    case "get_idea_flow":
    case "create_idea_flow_node":
    case "update_idea_flow_node":
    case "delete_idea_flow_node":
    case "create_idea_flow_edge":
    case "delete_idea_flow_edge":
    case "layout_idea_flow":
    case "get_knowledge_graph":
    case "get_neighbors":
    case "get_semantic_neighbors":
    case "search_notes_semantic":
    case "search_tasks_semantic":
    case "codebase_reindex":
    case "codebase_search_symbols":
    case "codebase_get_symbol_definition":
    case "codebase_get_references":
    case "codebase_get_file_symbols":
    case "codebase_map":
    case "codebase_annotate":
    case "get_db_schema":
    case "query_db":
    case "calculate":
    case "people":
    case "set_note_attendees":
    case "set_card_owner": {
      return guardHiddenNotes(db, name, args, () => executeMcpTool(db, workspacePath, name, args));
    }
    case "ensure_note": {
      // Use the same authoritative live-DB lookup ensure_note uses, so the
      // aiWriteLock id can't diverge from the id the tool actually writes.
      const existing = host.findLiveNoteByTitle(args.projectId as string, args.title as string);
      const ensureNoteId = existing?.id ?? newId();
      const win = getWin?.() ?? null;
      aiWriteLock.lock(ensureNoteId, win);
      try {
        return executeMcpTool(db, workspacePath, name, args);
      } finally {
        aiWriteLock.unlock(ensureNoteId, win);
      }
    }
    case "append_to_note": {
      const win = getWin?.() ?? null;
      const noteId = args.noteId as string;
      aiWriteLock.lock(noteId, win);
      try {
        return executeMcpTool(db, workspacePath, name, args);
      } finally {
        aiWriteLock.unlock(noteId, win);
      }
    }
    case "patch_note": {
      const win = getWin?.() ?? null;
      const noteId = args.noteId as string;
      aiWriteLock.lock(noteId, win);
      try {
        return executeMcpTool(db, workspacePath, name, args);
      } finally {
        aiWriteLock.unlock(noteId, win);
      }
    }
    case "rename_note": {
      const win = getWin?.() ?? null;
      const noteId = args.noteId as string;
      aiWriteLock.lock(noteId, win);
      try {
        return executeMcpTool(db, workspacePath, name, args);
      } finally {
        aiWriteLock.unlock(noteId, win);
      }
    }
    case "update_task": {
      return executeMcpTool(db, workspacePath, name, args);
    }
    case "tag_note": {
      const win = getWin?.() ?? null;
      const noteId = args.noteId as string;
      aiWriteLock.lock(noteId, win);
      try {
        return executeMcpTool(db, workspacePath, name, args);
      } finally {
        aiWriteLock.unlock(noteId, win);
      }
    }
    case "bulk_move_notes": {
      // Writes .md files (one per note) — hold the AI write lock for every
      // affected note so the editor shows read-only while the move lands,
      // as rename_note / tag_note already do for single notes.
      const win = getWin?.() ?? null;
      const ids = Array.isArray(args.noteIds) ? (args.noteIds as unknown[]).filter((v): v is string => typeof v === "string" && v.length > 0) : [];
      for (const id of ids) aiWriteLock.lock(id, win);
      try {
        return executeMcpTool(db, workspacePath, name, args);
      } finally {
        for (const id of ids) aiWriteLock.unlock(id, win);
      }
    }
    case "link_note_to_task":
    case "unlink_note_from_task": {
      // Rewrites the linked note's .md (linkedCardIds) — same lock as tag_note.
      const win = getWin?.() ?? null;
      const noteId = args.noteId as string;
      aiWriteLock.lock(noteId, win);
      try {
        return executeMcpTool(db, workspacePath, name, args);
      } finally {
        aiWriteLock.unlock(noteId, win);
      }
    }
    case "instantiate_template": {
      // Creates a fresh note; result carries the new id, but we can't lock a
      // not-yet-created id, so just delegate (createNote handles its own lock).
      return executeMcpTool(db, workspacePath, name, args);
    }
    case "get_today": {
      // Chat knows the active workspace; MCP falls back to the one with Today set up.
      return get_today(db, workspacePath, args, req.workspaceId ?? undefined);
    }
    case "ask_questions": {
      // Headless (automation) runs have no window to render the inline form
      // into — returning a fake success would make the model continue as if the
      // user answered. Fail loudly so it falls back to reasonable assumptions
      // and mentions them in its summary.
      if (!getWin?.()) {
        return {
          error: "ask_questions is not available in a background/headless run — there is no user to answer. Make reasonable assumptions and continue, and note them in your summary.",
        };
      }
      return { ok: true, questions: args.questions };
    }
    case "suggest_connections": {
      // The renderer captures this call's args for the Apply cards regardless
      // of validity — and models do omit the required `type` discriminator
      // (observed: actions with only IDs/titles/reason, rendering blank cards).
      // Fail loudly so the model retries with `type` set. The retry's
      // tool/call event replaces the pending actions, so no duplicates appear.
      const parsed = TOOL_SCHEMAS.suggest_connections.schema.safeParse(args);
      if (!parsed.success) {
        const bad = parsed.error.issues.map((i) => `${String(i.path.join("."))}: ${i.message}`);
        return { error: `suggest_connections: invalid actions (${bad.join("; ")}). Every action needs a "type" field: "add_wikilink" (sourceNoteId + targetTitle), "link_note_note" (sourceNoteId + targetNoteId), "link_note_card" (noteId + cardId), or "add_tag" (nodeId + nodeType + tagName). Fix the actions and retry the call.` };
      }
      return { ok: true, count: (args.actions as unknown[])?.length ?? 0 };
    }
    case "generate_prd": {
      return host.generatePrd(workspacePath, {
        projectId: args.projectId as string,
        title: args.title as string,
        requirements: args.requirements as string,
      }, llmConfig);
    }
    case "propose_tasks": {
      // Writes nothing: the chat shows these as a preview and creates the cards the user keeps.
      if (!getWin?.()) {
        return { error: "propose_tasks needs a person to review the preview, and this is a background run. Use create_task instead." };
      }
      const project = snap.projects.find((p) => p.id === args.projectId);
      if (!project) return { error: `Project not found: ${String(args.projectId)}` };
      if (!snap.columns.some((c) => c.projectId === project.id)) return { error: `Project "${project.name}" has no board columns to add tasks to.` };
      const linkNoteId = typeof args.linkNoteId === "string" && args.linkNoteId ? args.linkNoteId : undefined;
      const note = linkNoteId ? snap.notes.find((n) => n.id === linkNoteId) : undefined;
      if (linkNoteId && !note) return { error: `Note not found: ${linkNoteId}` };
      const parsed = parseProposedTasks(args.tasks, localDate(new Date()));
      if ("error" in parsed) return { error: `propose_tasks: ${parsed.error}` };
      return {
        ok: true,
        status: "awaiting_review",
        projectId: project.id,
        projectName: project.name,
        ...(note ? { linkNoteId: note.id, noteTitle: note.title } : {}),
        ...(typeof args.columnType === "string" ? { columnType: args.columnType } : {}),
        tasks: parsed.tasks,
        message: `Showing ${parsed.tasks.length} proposed task${parsed.tasks.length === 1 ? "" : "s"} for review. Nothing is created until the user confirms them in the preview.`,
      };
    }
    case "spawn_tasks_from_note": {
      const note = snap.notes.find((n) => n.id === args.noteId);
      // A no-ai or private note answers like a missing one: its text never reaches the model.
      if (!note || agentHiddenNoteIds(db).has(note.id)) return { error: "Note not found" };
      const col = snap.columns.find((c) => c.id === args.columnId);
      if (!col) return { error: "Column not found" };
      const project = snap.projects.find((p) => p.id === col.projectId);

      const systemPrompt = `You are an expert project manager. Extract a list of actionable development tasks from the given document. Return ONLY a valid JSON array, nothing else. Each item must have: title (string), description (string, 1-2 sentences), priority ("low"|"medium"|"high"|"urgent").`;
      const userPrompt = `Extract tasks from this document:\n\n${note.content ?? note.contentText}`;

      let tasksRaw: string;
      try {
        const { runOneShot } = await import("../one-shot");
        tasksRaw = await runOneShot({
          systemPrompt, userPrompt,
          config: llmConfig,
          source: "chat",
          sessionId: req.threadId,
          projectId: col.projectId,
          workspaceId: project?.workspaceId,
        });
      } catch (err) {
        return { error: `Failed to generate tasks: ${(err as Error).message}` };
      }

      // Parse JSON — strip potential markdown code fence
      let tasks: Array<{ title: string; description: string; priority: string }> = [];
      try {
        const jsonStr = tasksRaw.replace(/^```(?:json)?\n?/i, "").replace(/\n?```$/i, "").trim();
        tasks = JSON.parse(jsonStr);
      } catch {
        return { error: `Could not parse task list from AI response: ${tasksRaw.slice(0, 200)}` };
      }

      // Cards, links and the note file commit together: if the file can't be
      // written, no cards are left behind and a retry doesn't duplicate them.
      const createdCards: Array<{ id: string; title: string; priority: string }> = [];
      commitWithNoteFile(db, workspacePath, () => {
        for (let i = 0; i < tasks.length; i++) {
          const task = tasks[i];
          const taskTitle = (task.title as string | null | undefined)?.trim();
          if (!taskTitle) continue;

          const card = executeMcpTool(db, workspacePath, "create_task", {
            columnId: args.columnId,
            projectId: col.projectId,
            title: taskTitle,
            description: task.description?.trim() || null,
            priority: task.priority ?? "medium",
          }) as { id: string; title: string; priority: string };

          // Link card → note
          host.updateCard(card.id, { linkedNoteIds: [args.noteId as string] });
          createdCards.push({ id: card.id, title: card.title, priority: card.priority });
        }

        // Link note → all created cards
        const existingCardIds = note.linkedCardIds ?? [];
        const newCardIds = createdCards.map((c) => c.id);
        return host.updateNote(args.noteId as string, {
          linkedCardIds: [...existingCardIds, ...newCardIds],
        });
      }, (updatedNote) => ({ ...updatedNote, projectName: project?.name ?? col.projectId }));

      return { tasksCreated: createdCards.length, tasks: createdCards, noteId: args.noteId };
    }

    case "get_user_writing_style": {
      const mode = (args.mode as "cheatsheet" | "full" | undefined) ?? "cheatsheet";
      const style = host.getUserStyle();
      const configured = !!style && style.source !== "none" && !!(style.fullGuide || style.cheatsheet);
      if (!configured) {
        return {
          configured: false,
          message: "No writing style set up yet — the user hasn't configured one in Settings → Writing Style. Draft in the user's natural, clear voice; do not invent a style guide.",
          mode,
          markdown: null,
          persona: null,
          updatedAt: null,
        };
      }
      return {
        configured: true,
        mode,
        // Fall back to the alternate guide when the requested one is empty
        // (the wizard permits saving either guide alone).
        markdown: mode === "full" ? style.fullGuide || style.cheatsheet : style.cheatsheet || style.fullGuide,
        persona: style.persona,
        updatedAt: style.updatedAt,
      };
    }

    case "update_user_writing_style": {
      const mode = args.mode as string | undefined;
      const content = typeof args.content === "string" ? args.content : "";
      const section = typeof args.section === "string" ? args.section : undefined;
      // mode is no longer advertised (append is the only mode); still reject other values.
      if (mode !== undefined && mode !== "append") {
        return { error: `Unsupported mode "${mode}" — only "append" is supported.` };
      }
      if (!content.trim()) {
        return { error: "content is required and must be non-empty." };
      }
      // Guard: content length (avoid bloating the guide with a huge blob)
      if (content.trim().length > 2000) {
        return { error: "content is too long (max 2000 characters)." };
      }
      const { row, updated, reason } = host.appendUserStyleObservation(section, content);
      if (!updated) {
        return { ok: true, updated: false, message: reason ?? "No change.", section, content: content.trim() };
      }
      void row; // the guide itself is not echoed back: it can be long and the model already has what it appended
      return { ok: true, updated: true, message: section ? `Appended to "${section}".` : "Appended to the guide.", section, content: content.trim() };
    }

    default:
      return { error: `Unknown tool: ${name}` };
  }
  })();

  // Resolve cairnRef if possible
  let cairnRef: { type: "note" | "task"; id: string; title: string } | undefined = undefined;
  if (result && typeof result === "object" && !("error" in result)) {
    const resObj = result as Record<string, unknown>;
    
    // For note tools, the result contains ID and title.
    const isNote = [
      "get_note", "ensure_note", "patch_note", "append_to_note", "rename_note", "instantiate_template",
      "edit_note", "update_notes",
    ].includes(name) || (name === "get_item" && resObj.type === "note");
    
    // For task tools, the result contains ID and title.
    const isTask = [
      "get_task", "create_task", "update_task", "claim_task", "add_task_progress",
      "update_tasks", "task_progress",
    ].includes(name) || (name === "get_item" && resObj.type === "task");
    
    if (isNote && typeof resObj.id === "string" && typeof resObj.title === "string") {
      cairnRef = { type: "note", id: resObj.id, title: resObj.title };
    } else if (isTask && typeof resObj.id === "string" && typeof resObj.title === "string") {
      cairnRef = { type: "task", id: resObj.id, title: resObj.title };
    }
  }

  if (emitDone) {
    const errorMessage = toolResultError(result);
    emitDone({ tool: name, cairnRef, output: JSON.stringify(result), callId, ok: errorMessage === undefined, error: errorMessage });
  }

  return result;
}
