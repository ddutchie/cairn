/**
 * Cairn Sync — project scopes.
 *
 * A device can keep only some projects of a workspace instead of all of them
 * ("Syncing only some projects" in the bring-your-own sync design). This file
 * holds the rules for which rows belong to a scope; the engine applies them
 * when it publishes (`exportOplog`), when it receives (`applyRemote`) and when
 * a device narrows its scope (`pruneToScope`).
 *
 * A device with no scope keeps the whole workspace, which is how every device
 * syncs today. Nothing here changes that path.
 */

import type { SyncableTable } from "./schema";

/** Which projects one device keeps. */
export interface ProjectScope {
  /** Ids of the projects this device keeps. */
  projects: readonly string[];
}

/**
 * How a scoped device decides whether a row is its business.
 *
 * - `workspace`: the workspace row itself, always kept.
 * - `project`: a project row, kept when its id is in scope.
 * - `owned`: a row that belongs to one project through `project_id`.
 * - `tag`: a tag, published to a scope only when a row in scope uses it.
 * - `attachment`: an image manifest, published only when a note in scope embeds it.
 * - `workspaceWide`: data that can't be split by project yet (people, teams,
 *   meetings, mentions, writing style). Only whole-workspace devices keep it.
 */
export type ScopeRule = "workspace" | "project" | "owned" | "tag" | "attachment" | "workspaceWide";

/**
 * The rule for every synced table. Typed as a full record so a new synced
 * table can't ship without deciding how it splits by project.
 */
export const SCOPE_RULES: Record<SyncableTable, ScopeRule> = {
  workspaces: "workspace",
  projects: "project",
  board_columns: "owned",
  notes: "owned",
  task_cards: "owned",
  tags: "tag",
  attachments: "attachment",
  people: "workspaceWide",
  teams: "workspaceWide",
  team_memberships: "workspaceWide",
  person_edges: "workspaceWide",
  meetings: "workspaceWide",
  meeting_attendees: "workspaceWide",
  note_mentions: "workspaceWide",
  user_style: "workspaceWide",
};

/** Tables whose rows belong to one project, children first so a prune never strands a child. */
export const PROJECT_OWNED_TABLES = (["task_cards", "notes", "board_columns"] as const).filter(
  (t) => SCOPE_RULES[t] === "owned",
);

/** A project id read from a row or payload, or null when it has none. */
export function projectIdOf(row: Record<string, unknown> | null | undefined): string | null {
  const v = row?.project_id;
  return typeof v === "string" && v.length > 0 ? v : null;
}
