/**
 * What a coding session changed: the files it wrote or edited, and the notes and tasks it created
 * or updated. Read from the transcript's tool calls (subagents' included), so it covers what the
 * session log has. Reads are left out; so are shell commands, whose writes the log cannot name.
 */
import type { AgentMessage } from "@/types";
import { cairnActionLabel, extractCairnRef } from "@/components/shared/cairn-ref-chip";

/** Tools that write a file named in their arguments. */
const FILE_WRITE_TOOLS = new Set(["write", "edit", "write_file"]);
/** Note and task tools that only read. */
const READ_TOOLS = new Set(["get_note", "get_task", "get_item"]);

export type TouchedItem =
  | { kind: "file"; key: string; path: string; title: string; actions: string[]; count: number }
  | { kind: "note" | "task"; key: string; id: string; title: string; actions: string[]; count: number };

type ToolCall = NonNullable<AgentMessage["toolCalls"]>[number];

/** An absolute path for a tool's path argument (relative ones are relative to the session's folder). */
export function resolveToolPath(path: string, cwd: string | undefined): string {
  const clean = path.trim().replace(/\\/g, "/");
  if (clean.startsWith("/") || /^[A-Za-z]:\//.test(clean) || !cwd) return clean;
  const base = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
  return `${base}/${clean.replace(/^\.\//, "")}`;
}

function filePathArg(args: Record<string, unknown> | undefined): string | undefined {
  for (const key of ["file_path", "filePath", "path"]) {
    const value = args?.[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

function* allToolCalls(messages: readonly AgentMessage[]): Generator<ToolCall> {
  for (const message of messages) {
    for (const call of message.toolCalls ?? []) yield call;
    for (const sub of message.subagents ?? []) yield* allToolCalls(sub.messages);
  }
}

/** Everything the session changed, in the order it first touched each item. */
export function collectTouched(messages: readonly AgentMessage[], cwd?: string): TouchedItem[] {
  const items = new Map<string, TouchedItem>();
  const add = (item: TouchedItem, action: string) => {
    const existing = items.get(item.key);
    if (!existing) {
      items.set(item.key, { ...item, actions: [action], count: 1 });
      return;
    }
    existing.count += 1;
    // The latest title wins (a rename); each kind of change is listed once.
    existing.title = item.title || existing.title;
    if (!existing.actions.includes(action)) existing.actions.push(action);
  };
  for (const call of allToolCalls(messages)) {
    if (call.running || !call.ok) continue;
    if (FILE_WRITE_TOOLS.has(call.name)) {
      const arg = filePathArg(call.args);
      if (!arg) continue;
      const path = resolveToolPath(arg, cwd);
      add({ kind: "file", key: `file:${path}`, path, title: path.split("/").pop() ?? path, actions: [], count: 0 }, call.name === "edit" ? "Edited" : "Wrote");
      continue;
    }
    if (READ_TOOLS.has(call.name)) continue;
    const ref = call.cairnRef ?? extractCairnRef(call.name, call.output);
    if (!ref) continue;
    add({ kind: ref.type, key: `${ref.type}:${ref.id}`, id: ref.id, title: ref.title, actions: [], count: 0 }, cairnActionLabel(call.name, ref.type));
  }
  return [...items.values()];
}

/** The files a session wrote, as absolute paths (for the Diff tab's "This session"). */
export function touchedFilePaths(items: readonly TouchedItem[]): string[] {
  return items.flatMap((item) => (item.kind === "file" ? [item.path] : []));
}
