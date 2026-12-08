/**
 * Topic groups for a project's conversations (see electron/lib/session-groups.ts).
 * Runs on the already-constructed handle; never construct a Database here.
 */
import type Database from "better-sqlite3";
import { ts } from "./utils";

export interface GroupScope { workspaceId: string; projectId: string; model: string }

export interface SessionGroupRow {
  id: string;
  name: string;
  nameSource: "auto" | "user";
  centroid: number[];
}

export interface SessionGroupMemberRow {
  sessionId: string;
  groupId: string | null;
  pending: boolean;
}

export function getSessionGroups(db: Database.Database, s: GroupScope): SessionGroupRow[] {
  const rows = db.prepare("SELECT id, name, name_source, centroid FROM session_groups WHERE workspace_id = ? AND project_id = ? AND model = ?")
    .all(s.workspaceId, s.projectId, s.model) as Array<{ id: string; name: string; name_source: "auto" | "user"; centroid: string }>;
  return rows.map((r) => ({ id: r.id, name: r.name, nameSource: r.name_source, centroid: JSON.parse(r.centroid) as number[] }));
}

export function getSessionGroupMembers(db: Database.Database, s: GroupScope): SessionGroupMemberRow[] {
  const rows = db.prepare("SELECT session_id, group_id, pending FROM session_group_members WHERE workspace_id = ? AND project_id = ? AND model = ?")
    .all(s.workspaceId, s.projectId, s.model) as Array<{ session_id: string; group_id: string | null; pending: number }>;
  return rows.map((r) => ({ sessionId: r.session_id, groupId: r.group_id, pending: r.pending === 1 }));
}

/** The scope a group belongs to, or undefined when it is gone. */
export function getSessionGroupScope(db: Database.Database, groupId: string): GroupScope | undefined {
  const r = db.prepare("SELECT workspace_id, project_id, model FROM session_groups WHERE id = ?").get(groupId) as { workspace_id: string; project_id: string; model: string } | undefined;
  return r ? { workspaceId: r.workspace_id, projectId: r.project_id, model: r.model } : undefined;
}

/** Replace a scope's groups and members in one transaction. */
export function saveSessionGrouping(
  db: Database.Database,
  s: GroupScope,
  groups: SessionGroupRow[],
  members: SessionGroupMemberRow[],
): void {
  const now = ts();
  db.transaction(() => {
    db.prepare("DELETE FROM session_group_members WHERE workspace_id = ? AND project_id = ? AND model = ?").run(s.workspaceId, s.projectId, s.model);
    db.prepare("DELETE FROM session_groups WHERE workspace_id = ? AND project_id = ? AND model = ?").run(s.workspaceId, s.projectId, s.model);
    const insG = db.prepare("INSERT INTO session_groups (id, workspace_id, project_id, model, name, name_source, centroid, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    for (const g of groups) insG.run(g.id, s.workspaceId, s.projectId, s.model, g.name, g.nameSource, JSON.stringify(g.centroid), now);
    // A session id is unique per model, so a session that moved project leaves its old row behind here.
    const insM = db.prepare(`
      INSERT INTO session_group_members (session_id, workspace_id, project_id, model, group_id, pending) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id, model) DO UPDATE SET workspace_id = excluded.workspace_id, project_id = excluded.project_id,
        group_id = excluded.group_id, pending = excluded.pending
    `);
    for (const m of members) insM.run(m.sessionId, s.workspaceId, s.projectId, s.model, m.groupId, m.pending ? 1 : 0);
  })();
}

/** Name a group; an empty name hands it back to automatic naming. Returns false when the group is gone. */
export function renameSessionGroup(db: Database.Database, groupId: string, name: string): boolean {
  const trimmed = name.trim();
  const res = trimmed
    ? db.prepare("UPDATE session_groups SET name = ?, name_source = 'user', updated_at = ? WHERE id = ?").run(trimmed, ts(), groupId)
    : db.prepare("UPDATE session_groups SET name = '', name_source = 'auto', updated_at = ? WHERE id = ?").run(ts(), groupId);
  return res.changes > 0;
}
