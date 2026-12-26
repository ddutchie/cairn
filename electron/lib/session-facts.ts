/**
 * Facts that can change while a conversation goes on: the date, the open project. They are sent
 * with a message when they change, never in the system prompt: a changed system prompt makes the
 * provider process the whole conversation again.
 */
import type { ContextFact } from "../agent/host";

export function currentDateFact(now: Date = new Date()): ContextFact {
  const long = now.toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return { label: "Current date", value: `${long} (${iso})` };
}

/** Where the user is, so the model needn't call `get_context` for the open project's id. */
export function openProjectFact(where: { workspaceId?: string; project?: { id: string; name: string } }): ContextFact | undefined {
  if (!where.workspaceId && !where.project) return undefined;
  const ids = [where.project ? `projectId ${where.project.id}` : "", where.workspaceId ? `workspaceId ${where.workspaceId}` : ""].filter(Boolean).join(", ");
  return { label: "Open project", value: `${where.project?.name ?? "none"} (${ids})` };
}
