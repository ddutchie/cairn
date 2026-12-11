"use client";

/**
 * Shared Cairn reference chip + action lookup tables.
 *
 * Used by the shared conversation renderer and live tool indicators for rendering the
 * clickable chip that results from a tool call writing a note or task.
 *
 * Previously duplicated across the Chat and Agent message bubbles.
 */

import { FileText, SquareCheck, CheckCircle, ExternalLink, Eye, ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { prettifyToolLabel } from "@/lib/utils";
import { appClient } from "@/lib/ipc/app";
import { openRef, openRefHint } from "@/store/open-ref";
import { useConversationSurface } from "@/components/conversation/conversation-surface";
import { Tooltip } from "@/components/ui/tooltip";
import { IconButton } from "@/components/ui/icon-button";

// ── Action label lookup ──────────────────────────────────────────────────────

export const CAIRN_NOTE_ACTIONS: Record<string, string> = {
  create_note:     "Created note",
  ensure_note:     "Saved note",
  update_note:     "Updated note",
  patch_note:      "Patched note",
  append_to_note:  "Appended to note",
  get_note:        "Read note",
  rename_note:     "Renamed note",
  tag_note:        "Tagged note",
  bulk_move_notes: "Moved notes",
  link_note_to_task:      "Linked note",
  unlink_note_from_task:  "Unlinked note",
  instantiate_template: "Created note from template",
  delete_note:     "Deleted note",
  // Consolidated toolset (v3.1.3+); the per-operation names above stay for older transcripts.
  get_item:     "Read note",
  edit_note:    "Updated note",
  update_notes: "Updated note",
  delete:       "Deleted note",
};

export const CAIRN_TASK_ACTIONS: Record<string, string> = {
  create_task:        "Created task",
  update_task:        "Updated task",
  update_task_status: "Moved task",
  get_task:           "Read task",
  delete_task:        "Deleted task",
  claim_task:         "Claimed task",
  add_task_progress:  "Logged progress",
  tag_task:           "Tagged task",
  bulk_update_task_status: "Moved tasks",
  // Consolidated toolset (v3.1.3+); the per-operation names above stay for older transcripts.
  get_item:      "Read task",
  update_tasks:  "Updated task",
  task_progress: "Updated task",
  delete:        "Deleted task",
};

/**
 * Action label for a note/task chip ("Read note", "Deleted task", …).
 * Falls back to "Updated …" for tool names the maps don't know (e.g. a tool
 * added without updating this file) — never blank. Every tool that can
 * produce a ref (NOTE_TOOLS / TASK_TOOLS, plus get_item) must have an entry
 * above, otherwise a read can render as an edit.
 */
export function cairnActionLabel(toolName: string, type: "note" | "task"): string {
  return type === "note"
    ? (CAIRN_NOTE_ACTIONS[toolName] ?? "Updated note")
    : (CAIRN_TASK_ACTIONS[toolName] ?? "Updated task");
}

// ── Shared chip component ────────────────────────────────────────────────────

export interface CairnRef {
  type: "note" | "task";
  id: string;
  title: string;
}

const NOTE_TOOLS = new Set([
  "get_note", "ensure_note", "patch_note", "append_to_note", "rename_note", "instantiate_template", "create_note", "delete_note",
  "edit_note", "update_notes",
]);
const TASK_TOOLS = new Set([
  "get_task", "create_task", "update_task", "update_task_status", "delete_task",
  "update_tasks", "task_progress",
]);

/** `type` ("note" | "task") from a get_item result, or undefined. */
function getItemType(output: unknown): string | undefined {
  try {
    const parsed = typeof output === "string" ? JSON.parse(output) : output;
    return typeof parsed?.type === "string" ? parsed.type : undefined;
  } catch {
    return undefined;
  }
}

export function extractCairnRef(
  toolName: string,
  output: unknown,
): CairnRef | undefined {
  if (!output) return undefined;
  // get_item reads a note OR a task; its result says which.
  const itemType = toolName === "get_item" ? getItemType(output) : undefined;
  const isNote = NOTE_TOOLS.has(toolName) || itemType === "note";
  const isTask = TASK_TOOLS.has(toolName) || itemType === "task";
  if (!isNote && !isTask) return undefined;
  try {
    const parsed = typeof output === "string" ? JSON.parse(output) : output;
    const refId = parsed?.id;
    const refTitle = parsed?.title ?? parsed?.name ?? "(untitled)";
    if (!refId) return undefined;
    return { type: isNote ? "note" : "task", id: String(refId), title: String(refTitle) };
  } catch {
    return undefined;
  }
}


/**
 * Opens a note or task by the surface it is clicked in (`openRef`): a preview tab beside an agent
 * session, the preview pane in the centred chat, or its own view from the chat drawer.
 */
export function useOpenCairnRef(cairnRef: CairnRef): () => void {
  const surface = useConversationSurface();
  return () => openRef({ type: cairnRef.type, id: cairnRef.id }, surface);
}

/** Small icon button that opens the note or task a collapsed tool card touched. */
export function CairnRefOpenButton({ cairnRef }: { cairnRef: CairnRef }) {
  const open = useOpenCairnRef(cairnRef);
  const surface = useConversationSurface();
  const isNote = cairnRef.type === "note";
  return (
    <IconButton
      size="sm"
      variant="outline"
      label={isNote ? "Open note" : "Open task"}
      tooltip={`${openRefHint(cairnRef, surface)}: ${cairnRef.title}`}
      tooltipSide="top"
      onClick={open}
      data-testid="cairn-ref-open"
    >
      {isNote ? <FileText size={11} /> : <SquareCheck size={11} />}
    </IconButton>
  );
}

export function CairnRefChip({ toolName, cairnRef, ok = true }: {
  /** The MCP tool name — used to look up the action label (e.g. "create_note", "update_task"). */
  toolName: string;
  cairnRef: CairnRef;
  /** When `false`, the chip is styled as failed (non-clickable, danger border). Agent-only. */
  ok?: boolean;
}) {
  const handleClick = useOpenCairnRef(cairnRef);
  const surface = useConversationSurface();
  const isNote = cairnRef.type === "note";
  const actionLabel = cairnActionLabel(toolName, cairnRef.type);
  const hint = openRefHint(cairnRef, surface);

  return (
    <Tooltip content={hint} side="top">
    <button
      onClick={handleClick}
      className={cn(
        "flex items-center gap-2 px-2.5 py-1.5 rounded-lg w-fit text-left transition-colors group",
        "bg-[var(--surface-2)] border border-[var(--border)]",
        "hover:border-[color-mix(in_srgb,var(--accent)_50%,transparent)] hover:bg-[color-mix(in_srgb,var(--accent)_4%,var(--surface-2))]",
        !ok && "border-[color-mix(in_srgb,var(--danger)_30%,transparent)] opacity-60 pointer-events-none",
      )}
    >
      <div className={cn(
        "w-5 h-5 rounded flex items-center justify-center flex-shrink-0",
        isNote
          ? "bg-[color-mix(in_srgb,var(--accent)_12%,transparent)]"
          : "bg-[color-mix(in_srgb,var(--success)_12%,transparent)]",
      )}>
        {isNote
          ? <FileText size={10} className="text-[var(--accent)]" />
          : <SquareCheck size={10} className="text-[color-mix(in_srgb,var(--success)_90%,var(--text-primary))]" />
        }
      </div>

      <div className="flex flex-col min-w-0">
        <span className="text-2xs text-[var(--text-tertiary)] leading-none mb-0.5">{actionLabel}</span>
        <span className="text-xs font-medium text-[var(--text-primary)] truncate max-w-[200px] leading-none group-hover:text-[var(--accent)] transition-colors">
          {cairnRef.title}
        </span>
      </div>

      <CheckCircle size={9} className={cn("shrink-0 ml-auto", ok ? "text-[var(--accent)]" : "text-[var(--danger)]")} />
      {/* What a click does: preview beside the agent, or go to the item's own view from chat. */}
      {surface === "agent"
        ? <Eye size={10} className="shrink-0 text-[var(--text-tertiary)] group-hover:text-[var(--accent)]" aria-hidden />
        : <ArrowUpRight size={10} className="shrink-0 text-[var(--text-tertiary)] group-hover:text-[var(--accent)]" aria-hidden />}
    </button>
    </Tooltip>
  );
}

// ── External reference chip (MCP / custom-service results) ───────────────────

export interface ExternalRef {
  url: string;
  title?: string;
  snippet?: string;
}

/** Best-effort friendly host for the sub-label (e.g. "github.com"). */
function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/**
 * Clickable chip for a linkable artefact returned by an MCP-server / custom-HTTP
 * -service tool call (a Confluence page, web-search hit, GitHub PR, …). Opens the
 * URL in the system browser. The URL is already http(s)-validated at extraction
 * time (shared/chat/external-ref.ts) and re-guarded at the openExternal IPC.
 */
export function ExternalRefChip({ toolName, externalRef }: { toolName?: string; externalRef: ExternalRef }) {
  const label = externalRef.title || hostOf(externalRef.url);
  const sub = externalRef.title ? hostOf(externalRef.url) : (toolName ? prettifyToolLabel(toolName) : "Open link");

  function handleClick() {
    void appClient.openExternal(externalRef.url).catch(() => window.open(externalRef.url, "_blank", "noopener"));
  }

  return (
    <button
      onClick={handleClick}
      title={externalRef.snippet ? `${externalRef.url}\n\n${externalRef.snippet}` : externalRef.url}
      className={cn(
        "flex items-center gap-2 px-2.5 py-1.5 rounded-lg w-fit max-w-full text-left transition-colors group",
        "bg-[var(--surface-2)] border border-[var(--border)]",
        "hover:border-[color-mix(in_srgb,var(--accent)_50%,transparent)] hover:bg-[color-mix(in_srgb,var(--accent)_4%,var(--surface-2))]",
      )}
    >
      <div className="w-5 h-5 rounded flex items-center justify-center flex-shrink-0 bg-[color-mix(in_srgb,var(--accent)_12%,transparent)]">
        <ExternalLink size={10} className="text-[var(--accent)]" />
      </div>
      <div className="flex flex-col min-w-0">
        <span className="text-xs font-medium text-[var(--text-primary)] truncate max-w-[220px] leading-none group-hover:text-[var(--accent)] transition-colors">
          {label}
        </span>
        <span className="text-2xs text-[var(--text-tertiary)] leading-none mt-0.5 truncate max-w-[220px]">{sub}</span>
      </div>
    </button>
  );
}
