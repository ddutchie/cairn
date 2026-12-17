import { prettifyToolLabel } from "../../shared/ui/constants";

export type ToolArgs = Record<string, unknown>;

/** Argument keys that name what a connector call acts on, most specific first. */
const CONNECTOR_TARGET_KEYS = [
  "title", "name", "summary", "subject", "query", "jql", "cql", "q",
  "issueKey", "issueIdOrKey", "pageId", "key", "id", "url", "path", "channel",
];

/** The one argument worth showing inline for a connector call (never an arg dump). */
function connectorTarget(args: ToolArgs): string | undefined {
  for (const key of CONNECTOR_TARGET_KEYS) {
    const value = args[key];
    if (typeof value === "string" && value.trim()) return value;
    if (typeof value === "number") return String(value);
  }
  return undefined;
}

export interface HumanizedTool {
  pre: string;
  obj?: string;
  post?: string;
}

const MAX_OBJECT_LENGTH = 160;

function short(value: unknown, fallback = "this item"): string {
  if (typeof value !== "string" || !value.trim()) return fallback;
  const text = value.trim();
  return text.length > MAX_OBJECT_LENGTH ? `${text.slice(0, MAX_OBJECT_LENGTH - 1)}…` : text;
}

/**
 * Resolves Cairn entity ids to display names (notes, tasks, projects, board
 * columns). Returns undefined for an unknown id, in which case the raw id is
 * shown, as before.
 */
export interface CairnNameLookup {
  note?: (id: string) => string | undefined;
  task?: (id: string) => string | undefined;
  project?: (id: string) => string | undefined;
  column?: (id: string) => string | undefined;
}

/** The display label an idea-flow node call carries in its `data`, if any. */
function nodeLabel(data: unknown): string | undefined {
  if (!data || typeof data !== "object") return undefined;
  const d = data as Record<string, unknown>;
  for (const key of ["label", "title", "text", "name"]) {
    if (typeof d[key] === "string" && (d[key] as string).trim()) return d[key] as string;
  }
  return undefined;
}

/** Convert a tool event into a short, human-readable transcript sentence. */
type SearchArgs = Record<string, unknown>;

/** What a notes/tasks search asked for, from its arguments alone ("Searched notes for “x”", "Listed notes in Plans"). */
function searchCall(noun: "notes" | "tasks", args: SearchArgs): HumanizedTool {
  const query = typeof args.query === "string" ? args.query.trim() : "";
  if (query) return { pre: `Searched ${noun} ${args.mode === "semantic" ? "by meaning " : ""}for`, obj: `“${short(query)}”` };
  if (typeof args.filter === "string" && args.filter.trim()) return { pre: `Listed ${args.filter.trim()} ${noun}` };
  if (typeof args.folder === "string" && args.folder.trim()) return { pre: `Listed ${noun} in`, obj: short(args.folder) };
  if (typeof args.tag === "string" && args.tag.trim()) return { pre: `Listed ${noun} tagged`, obj: short(args.tag) };
  return { pre: `Listed ${noun}` };
}

/** The same search once its result is known: a count, or "No notes matched". */
export function humanizeSearchResult(noun: "notes" | "tasks", args: SearchArgs, count: number): HumanizedTool {
  const query = typeof args.query === "string" ? args.query.trim() : "";
  const singular = noun === "notes" ? "note" : "task";
  if (query) {
    return count === 0
      ? { pre: `No ${noun} matched`, obj: `“${short(query)}”` }
      : { pre: `Found ${count} ${count === 1 ? singular : noun} for`, obj: `“${short(query)}”` };
  }
  const word = count === 1 ? singular : noun;
  const filter = typeof args.filter === "string" ? args.filter.trim() : "";
  const folder = typeof args.folder === "string" ? args.folder.trim() : "";
  const tag = typeof args.tag === "string" ? args.tag.trim() : "";
  const lead = count === 0 ? `No ${filter ? `${filter} ` : ""}${noun}` : `Found ${count} ${filter ? `${filter} ` : ""}${word}`;
  if (folder) return { pre: `${lead} in`, obj: short(folder) };
  if (tag) return { pre: `${lead} tagged`, obj: short(tag) };
  return { pre: count === 0 && !filter ? `No ${noun} found` : lead };
}

const EDGE_PHRASE: Record<string, string> = {
  manager_of: "manages", mentor_of: "mentors", buddy_of: "is a buddy of", stakeholder_of: "is a stakeholder of", partner: "partners with",
};

/** The `people` tool's call as a sentence, by action. */
function humanizePeople(args: ToolArgs): HumanizedTool {
  const who = typeof args.name === "string" && args.name.trim() ? short(args.name) : typeof args.personId === "string" && args.personId.trim() ? short(args.personId) : "a person";
  switch (args.action) {
    case "query":
      if (typeof args.name === "string" && args.name.trim()) return { pre: "Searched people for", obj: `“${short(args.name)}”` };
      if (typeof args.relationship === "string" && args.relationship.trim()) return { pre: "Listed people", post: `(${args.relationship.replace(/_/g, " ")})` };
      return { pre: "Listed people" };
    case "get": return { pre: "Read", obj: who };
    case "timeline": return { pre: "Read the timeline of", obj: who };
    case "inventory": return { pre: "Scanned notes for people" };
    case "relationships": return args.personId || args.name ? { pre: "Read the relationships of", obj: who } : { pre: "Read the relationship map" };
    // A name-only call may match an existing person, so "Added" needs the result (`outcome`, set by the card); without it, say "Saved".
    case "upsert":
      if (args.outcome === "created") return { pre: "Added", obj: who, post: "to People" };
      return args.personId || args.outcome === "updated" ? { pre: "Updated", obj: who } : { pre: "Saved", obj: who };
    case "link": {
      const undo = args.remove === true;
      // `link` names the edge type; older calls passed link "edge" with `edgeType`.
      const edge = args.link === "edge" ? args.edgeType : args.link;
      if (typeof edge === "string" && (args.link === "edge" || EDGE_PHRASE[edge])) return { pre: undo ? "Unlinked" : "Linked", obj: who, post: EDGE_PHRASE[edge] ? `(${EDGE_PHRASE[edge]})` : undefined };
      if (args.link === "attendee" && undo && args.outcome === "kept") return { pre: "Kept", obj: who, post: "as an attendee (still listed by another source)" };
      if (args.link === "attendee") return { pre: undo ? "Removed" : "Added", obj: who, post: undo ? "as an attendee" : "as an attendee of a meeting" };
      if (args.link === "mention") return { pre: undo ? "Removed the mention of" : "Linked a note mentioning", obj: who };
      return { pre: "Updated", obj: who };
    }
    default: return { pre: "Used People" };
  }
}

export function humanizeTool(name: string, args: ToolArgs = {}, lookup: CairnNameLookup = {}): HumanizedTool {
  const named = (kind: keyof CairnNameLookup, id: unknown, fallback: string): string => {
    if (typeof id !== "string" || !id.trim()) return fallback;
    const resolved = lookup[kind]?.(id.trim());
    return short(resolved && resolved.trim() ? resolved : id);
  };
  const note = (fallback = "a note") => named("note", args.noteId, fallback);
  const task = (fallback = "a task") => named("task", args.cardId, fallback);
  const count = (value: unknown, noun: string) => Array.isArray(value) ? `${value.length} ${noun}${value.length === 1 ? "" : "s"}` : `${noun}s`;
  switch (name) {
    case "read": return { pre: "Read", obj: short(args.path) };
    case "write": return { pre: "Wrote", obj: short(args.path) };
    case "edit": return { pre: "Edited", obj: short(args.path) };
    case "grep": return { pre: "Searched the code for", obj: `“${short(args.pattern, "a pattern")}”` };
    case "find": return { pre: "Found files matching", obj: `“${short(args.pattern, "a pattern")}”` };
    case "ls": return { pre: "Listed", obj: short(args.path, "the current folder") };
    case "bash":
    case "pwsh": return typeof args.description === "string" && args.description.trim()
      ? { pre: short(args.description) }
      : { pre: "Ran", obj: short(args.command, "a command") };
    case "skill": return args.name ? { pre: "Loaded skill", obj: short(args.name, "a skill") } : { pre: "Listed the skills" };
    case "todo_write": return { pre: "Updated the plan", obj: short(args.todos, "the task list") };
    // ── Cairn notes ──
    case "create_note": return { pre: "Created note", obj: short(args.title) };
    case "ensure_note": return { pre: "Saved note", obj: short(args.title) };
    case "get_note": return { pre: "Read note", obj: note() };
    case "patch_note": return { pre: "Updated note", obj: note() };
    case "append_to_note": return { pre: "Added to note", obj: note() };
    case "rename_note": return typeof args.newTitle === "string" && args.newTitle.trim()
      ? { pre: "Renamed note", obj: note(), post: `to “${short(args.newTitle)}”` }
      : { pre: "Renamed note", obj: note() };
    case "delete_note": return { pre: "Deleted note", obj: note() };
    case "tag_note": return { pre: "Tagged note", obj: note() };
    case "bulk_move_notes": return { pre: "Moved", obj: count(args.noteIds, "note"), post: typeof args.folder === "string" && args.folder.trim() ? `to ${short(args.folder)}` : undefined };
    case "spawn_tasks_from_note": return { pre: "Created tasks from note", obj: note() };
    case "update_dashboard": return { pre: "Updated dashboard", obj: typeof args.title === "string" && args.title.trim() ? short(args.title) : note("a dashboard") };
    case "create_dashboard": return { pre: "Created dashboard", obj: short(args.title, "a dashboard") };
    case "instantiate_template": return { pre: "Created note from template", obj: short(args.title ?? args.templateName, "a template") };
    // ── Cairn tasks ──
    case "create_task": return { pre: "Created task", obj: short(args.title) };
    case "propose_tasks": return { pre: "Proposed", obj: count(args.tasks, "task") };
    case "get_task": return { pre: "Read task", obj: task() };
    case "update_task": {
      // One normalized lookup feeds both the display and the rename check.
      const id = typeof args.cardId === "string" ? args.cardId.trim() : "";
      const current = id ? lookup.task?.(id) : undefined;
      const target = current?.trim() ? short(current) : id ? short(id) : "a task";
      const column = typeof args.columnId === "string" ? lookup.column?.(args.columnId) : undefined;
      if (column) return { pre: "Moved task", obj: target, post: `to ${short(column)}` };
      if (typeof args.title === "string" && args.title.trim() && current?.trim() && current.trim() !== args.title.trim()) {
        return { pre: "Renamed task", obj: target, post: `to “${short(args.title)}”` };
      }
      return { pre: "Updated task", obj: target };
    }
    case "delete_task": return { pre: "Deleted task", obj: task() };
    case "tag_task": return { pre: "Tagged task", obj: task() };
    case "bulk_update_task_status": {
      const column = typeof args.targetColumnId === "string" ? lookup.column?.(args.targetColumnId) : undefined;
      return { pre: "Moved", obj: count(args.cardIds, "task"), post: column ? `to ${short(column)}` : undefined };
    }
    case "link_note_to_task": return { pre: "Linked note", obj: note(), post: `to ${task()}` };
    case "unlink_note_from_task": return { pre: "Unlinked note", obj: note(), post: `from ${task()}` };
    // ── Cairn projects / tags / idea flow ──
    case "upsert_project": return typeof args.projectId === "string" && args.projectId.trim()
      ? { pre: "Updated project", obj: typeof args.name === "string" && args.name.trim() ? short(args.name) : named("project", args.projectId, "a project") }
      : { pre: "Created project", obj: short(args.name, "a project") };
    case "delete_project": return { pre: "Deleted project", obj: named("project", args.projectId, "a project") };
    case "create_tag": return { pre: "Created tag", obj: short(args.name, "a tag") };
    // Idea-flow nodes aren't in the renderer store — use the label the call carries.
    case "create_idea_flow_node": return nodeLabel(args.data) ? { pre: "Added idea", obj: short(nodeLabel(args.data)) } : { pre: "Added an idea flow node" };
    case "update_idea_flow_node": return nodeLabel(args.data) ? { pre: "Updated idea", obj: short(nodeLabel(args.data)) } : { pre: "Updated an idea flow node" };
    case "delete_idea_flow_node": return { pre: "Deleted an idea flow node" };
    case "create_idea_flow_edge": return { pre: "Connected two ideas", post: typeof args.label === "string" && args.label.trim() ? `(“${short(args.label)}”)` : undefined };
    case "delete_idea_flow_edge": return { pre: "Removed an idea flow connection" };
    case "layout_idea_flow": {
      const project = typeof args.projectId === "string" ? lookup.project?.(args.projectId) : undefined;
      return project ? { pre: "Re-laid out the idea flow for", obj: short(project) } : { pre: "Re-laid out the idea flow" };
    }
    case "generate_prd": return { pre: "Drafted PRD", obj: short(args.title, "a plan") };
    case "search_notes": return searchCall("notes", args);
    case "search_tasks": return searchCall("tasks", args);
    // ── Consolidated toolset (v3.1.3+); the per-operation names above stay for older transcripts ──
    case "get_context": return typeof args.projectId === "string" && args.projectId.trim()
      ? { pre: "Read project context for", obj: named("project", args.projectId, "a project") }
      : { pre: "Read workspace context" };
    case "get_item": {
      const id = typeof args.id === "string" ? args.id.trim() : "";
      const noteTitle = id ? lookup.note?.(id) : undefined;
      if (noteTitle?.trim()) return { pre: "Read note", obj: short(noteTitle) };
      const taskTitle = id ? lookup.task?.(id) : undefined;
      return { pre: taskTitle?.trim() ? "Read task" : "Read", obj: short(taskTitle?.trim() ? taskTitle : id, "an item") };
    }
    case "edit_note": return typeof args.oldString === "string" && args.oldString
      ? { pre: "Updated note", obj: note() }
      : { pre: "Added to note", obj: note() };
    case "update_notes": {
      const ids = Array.isArray(args.noteIds) ? args.noteIds : [];
      const one = ids.length === 1 ? named("note", ids[0], "a note") : count(ids, "note");
      if (typeof args.title === "string" && args.title.trim()) return { pre: "Renamed note", obj: one, post: `to “${short(args.title)}”` };
      if (typeof args.folder === "string") return { pre: "Moved", obj: one, post: args.folder.trim() ? `to ${short(args.folder)}` : "to the project root" };
      return { pre: "Updated", obj: one };
    }
    case "update_tasks": {
      const ids = Array.isArray(args.cardIds) ? args.cardIds : [];
      const one = ids.length === 1 ? named("task", ids[0], "a task") : count(ids, "task");
      const column = typeof args.columnId === "string" ? lookup.column?.(args.columnId) : undefined;
      if (column) return { pre: "Moved", obj: one, post: `to ${short(column)}` };
      if (typeof args.columnType === "string") return { pre: "Moved", obj: one, post: `to ${args.columnType.replace("_", " ")}` };
      if (args.archived === true) return { pre: "Archived", obj: one };
      return { pre: "Updated", obj: one };
    }
    case "task_progress": return args.action === "claim"
      ? { pre: "Claimed task", obj: task() }
      : { pre: "Logged progress on", obj: task(), post: typeof args.moveTo === "string" ? `(→ ${args.moveTo.replace("_", " ")})` : undefined };
    case "delete": {
      const kind = args.type === "task" ? "task" : args.type === "project" ? "project" : args.type === "note" ? "note" : undefined;
      if (kind) return { pre: `Deleted ${kind}`, obj: named(kind, args.id, `a ${kind}`) };
      return { pre: args.type === "flow_edge" ? "Removed an idea flow connection" : "Deleted an idea flow node" };
    }
    case "edit_idea_flow": return { pre: "Updated the idea flow", post: Array.isArray(args.ops) ? `(${args.ops.length} change${args.ops.length === 1 ? "" : "s"})` : undefined };
    case "get_graph": return typeof args.nodeId === "string" && args.nodeId
      ? { pre: args.semantic ? "Found notes related to" : "Explored connections of", obj: short(lookup.note?.(args.nodeId) ?? lookup.task?.(args.nodeId) ?? args.nodeId) }
      : { pre: "Read the knowledge graph" };
    // ── People ──
    case "people": return humanizePeople(args);
    case "get_today": return typeof args.date === "string" && args.date ? { pre: "Read the Today brief for", obj: args.date } : { pre: "Read the Today brief" };
    case "ask_questions": return { pre: "Asked", obj: count(args.questions, "question") };
    case "get_idea_flow": return { pre: "Read the idea flow" };
    case "get_db_schema": return { pre: "Read the database tables" };
    case "query_db": return { pre: "Queried the workspace" };
    case "calculate": return typeof args.expression === "string" && args.expression ? { pre: "Calculated", obj: short(args.expression) } : { pre: "Calculated" };
    case "get_user_writing_style": return { pre: "Read the writing style" };
    case "update_user_writing_style": return typeof args.section === "string" && args.section.trim()
      ? { pre: "Added to writing style", obj: short(args.section) }
      : { pre: "Added to writing style" };
    case "suggest_connections": return { pre: "Suggested connections" };
    case "codebase_reindex": return { pre: "Reindexed the codebase" };
    case "codebase_map": {
      const what: Record<string, string> = {
        part: "Read a part of the codebase map", file: "Read a file in the codebase map",
        path: "Traced an import path", findings: "Read the codebase health findings",
      };
      return { pre: what[String(args.action)] ?? "Read the codebase map" };
    }
    case "codebase_annotate": {
      // What was saved once the result is in (some items can be skipped), else what was asked for.
      const n = typeof args.saved === "number" ? args.saved : Array.isArray(args.items) ? args.items.length : 0;
      return { pre: n === 1 ? "Described 1 entry in the codebase map" : `Described ${n} entries in the codebase map` };
    }
    case "codebase_query": return { pre: "Searched the codebase for", obj: `“${short(args.query, "a symbol")}”` };
    // Today's brief tools.
    case "today_read": return { pre: "Read the brief so far" };
    case "today_upsert": return { pre: "Added", obj: count(args.items, "item"), post: "to the brief" };
    case "today_remove": return { pre: "Removed", obj: count(args.ids, "item"), post: "from the brief" };
    case "today_finish": return { pre: "Wrote the headline" };
    default: {
      if (/^(?:mcp|svc)__/.test(name)) return humanizeConnectorAction(name, args);
      return { pre: "Used", obj: short(name, "a tool") };
    }
  }
}

/** "Create confluence page" + its target — the action, not "Used <tool>". Accepts
 *  namespaced (`mcp__id__tool`) and bare (`send_message`) connector tool names. */
function humanizeConnectorAction(name: string, args: ToolArgs): HumanizedTool {
  const pre = prettifyToolLabel(name, { prettifyBare: true });
  const target = connectorTarget(args);
  return target ? { pre, obj: short(target) } : { pre };
}

/**
 * Connector-call summary shown next to the connector's own name: drop that
 * name from the action so "Confluence · Create confluence page" reads
 * "Confluence · Create page". Whole-word, case-insensitive; keeps the
 * original when stripping would leave nothing.
 */
export function humanizeConnectorTool(name: string, args: ToolArgs = {}, connectorLabel?: string): HumanizedTool {
  // The caller already knows this is a connector call, so a bare tool name
  // (e.g. an HTTP service's `send_message`) is humanized as an action too.
  const result = humanizeConnectorAction(name, args);
  const label = connectorLabel?.trim();
  if (!label) return result;
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  const stripped = result.pre.replace(new RegExp(`(^|\\s)${escaped}(?=\\s|$)`, "gi"), "$1").replace(/\s+/g, " ").trim();
  if (!stripped) return result;
  return { ...result, pre: stripped.charAt(0).toUpperCase() + stripped.slice(1) };
}

export function humanizedText(name: string, args?: ToolArgs, lookup?: CairnNameLookup): string {
  const result = humanizeTool(name, args, lookup);
  return [result.pre, result.obj, result.post].filter(Boolean).join(" ");
}

/**
 * One line for the step an automation run is on, worded as the chat transcript
 * words the same call. `connector` is the connector's display name (from
 * `connectorForTool`, as chat resolves it); without it, a connector call falls
 * back to the name in the runner's "Slack · Search" label.
 */
export function humanizedRunStep(name: string, args?: ToolArgs, connector?: string, runnerLabel?: string): string {
  const external = /^(?:mcp|svc)__/.test(name);
  if (external && !connector && runnerLabel?.includes(" · ")) connector = runnerLabel.split(" · ")[0].trim();
  const r = external && connector ? humanizeConnectorTool(name, args, connector) : humanizeTool(name, args);
  const step = [r.pre, r.obj, r.post].filter(Boolean).join(" ");
  return connector ? `${connector} · ${step}` : step;
}
