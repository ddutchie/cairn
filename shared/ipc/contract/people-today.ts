/**
 * IPC contract: people today.
 *
 * Part of `shared/ipc/contract.ts`, which composes every domain interface
 * into `IpcContract`. Split out to keep each domain navigable; channel names
 * and payloads are unchanged.
 */
import type { PersonProfile, PrepBrief } from "../../people/oneonone";
import type { TodayBrief, TodayHistoryEntry, TodayMarks, TodaySettings, TodayState } from "../../today/brief";
import type { TodayRoute } from "../../today/route";
import type { Automation, AutomationEnvSpec, AutomationFolderFile, AutomationInput, AutomationPatch, AutomationRequirement, AutomationRun, AutomationRunWithAutomation, RequirementStatus, RunLog } from "../../types/automations";
import type { AddMemberInput, Meeting, MeetingAttendee, PeopleStatus, Person, PersonCreateInput, PersonEdge, PersonPatch, PersonRelation, Team, TeamCreateInput, TeamMembership, TeamPatch } from "../../types/people";
import type { MigrationApprovals, MigrationInventory, MigrationResult } from "../../types/people-migration";
import type { AttendeeInput, PeopleListFilter, PeopleNetwork, PersonEdgeInput, PersonEdgePatch, PersonPage, PersonSummary } from "../../types/people-view";

export interface PeopleTodayContract {
  // ── People layer ────────────────────────────────────────────────────────
  "db:people:list": { args: [filter: PeopleListFilter]; result: Person[] };
  /** The list with each person's last and next meeting. */
  "db:people:summaries": { args: [filter: PeopleListFilter]; result: PersonSummary[] };
  "db:people:get": { args: [req: { id: string }]; result: Person | null };
  /** Person page read model: relations with names, timeline, persona note. Null when deleted. */
  "db:people:page": { args: [req: { id: string }]; result: PersonPage | null };
  /** Edges and meeting co-attendance for the Insights relationship canvas and org chart. */
  "db:people:network": { args: [req: { workspaceId: string }]; result: PeopleNetwork };
  "db:people:create": { writes: true; args: [input: PersonCreateInput]; result: Person };
  "db:people:update": { writes: true; args: [req: { id: string; patch: PersonPatch }]; result: Person };
  /** Tombstones the person, their edges, attendance and mentions; clears card owners. */
  "db:people:delete": { writes: true; args: [req: { id: string }]; result: void };
  "db:people:relations": {
    args: [req: { personId: string; statuses?: PeopleStatus[]; includeEnded?: boolean }];
    result: PersonRelation[];
  };
  /** Idempotent per (type, source, target); revives a removed edge. */
  "db:people:edge:add": { writes: true; args: [input: PersonEdgeInput]; result: PersonEdge };
  "db:people:edge:update": { writes: true; args: [req: { id: string; patch: PersonEdgePatch }]; result: PersonEdge };
  "db:people:edge:remove": { writes: true; args: [req: { id: string }]; result: void };
  /** Fold `dropId` into `keepId` (shared/people/merge.ts); returns who stays. */
  "db:people:merge": { writes: true; args: [req: { keepId: string; dropId: string }]; result: Person };
  /** Every team, two with one name included (merge them with `db:people:team:merge`). */
  "db:people:teams:list": { args: [req: { workspaceId: string }]; result: Team[] };
  "db:people:team:create": { writes: true; args: [input: TeamCreateInput]; result: Team };
  /** A rename keeps the id, so members stay. */
  "db:people:team:update": { writes: true; args: [req: { id: string; patch: TeamPatch }]; result: Team };
  /** Removes the team and its memberships; teams under it move up. */
  "db:people:team:delete": { writes: true; args: [req: { id: string }]; result: void };
  /** Members, roles and stints of `dropId` move to `keepId`, which takes any detail it lacks. */
  "db:people:team:merge": { writes: true; args: [req: { keepId: string; dropId: string }]; result: Team };
  /** Every membership in the workspace, past ones included. */
  "db:people:memberships:list": { args: [req: { workspaceId: string }]; result: TeamMembership[] };
  /** Join a team, or change the role on a current membership; joining again after leaving starts a new stint. */
  "db:people:team:member:add": { writes: true; args: [input: AddMemberInput]; result: TeamMembership };
  /** Leave a team; the stint stays as history. */
  "db:people:team:member:end": { writes: true; args: [req: { teamId: string; personId: string; endedAt?: string }]; result: void };
  /** Forget a membership added by mistake (no history). */
  "db:people:team:member:delete": { writes: true; args: [req: { teamId: string; personId: string }]; result: void };
  /** Confirmed meetings the person attended, newest first. */
  "db:people:meetings": { args: [req: { personId: string; limit?: number }]; result: Meeting[] };
  "db:people:mentionNoteIds": { args: [req: { personId: string }]; result: string[] };
  "db:people:ownedCardIds": { args: [req: { personId: string }]; result: string[] };
  "db:people:attendees": { args: [req: { meetingId: string; statuses?: PeopleStatus[] }]; result: MeetingAttendee[] };
  "db:people:attendee:add": { writes: true; args: [input: AttendeeInput]; result: MeetingAttendee };
  "db:people:attendee:remove": { writes: true; args: [req: { meetingId: string; personId: string }]; result: void };
  /** Read-only scan of a workspace's person and meeting notes (works with the flag off). */
  "db:people:migration:inventory": { args: [req: { workspaceId: string }]; result: MigrationInventory };
  /**
   * Apply what the user approved from the inventory, or with `dryRun` report what it would do and
   * write nothing. Does nothing while the flag is off. Idempotent.
   */
  "db:people:migration:apply": {
    writes: true;
    args: [req: { workspaceId: string; approvals: MigrationApprovals; dryRun?: boolean }];
    result: MigrationResult;
  };

  // ── 1:1 loop (W6) ───────────────────────────────────────────────────────
  /** A person's Slack profile fields from the device cache. Never calls out. */
  "people:profile:get": { args: [req: { personId: string }]; result: PersonProfile };
  /** Re-read the profile from the Slack connector when the cache is older than 24h. Resolves with what the page should show. */
  "people:profile:refresh": { args: [req: { personId: string }]; result: PersonProfile };
  /** Read a person's persona note and propose title, team, location and time zone, each with the words it came from. Writes nothing; the user applies what they accept. */
  "people:autofill:propose": {
    args: [req: { personId: string }];
    result: { proposals: { field: "title" | "team" | "location" | "timezone"; value: string; quote: string; current?: string }[] } | { skipped: "no-ai" | "private" | "no-persona" | "empty" | "failed" };
  };
  /** The newest prep brief for a person, and whether one is being prepared now. */
  "people:prep:get": { args: [req: { workspaceId: string; personId: string }]; result: { brief: PrepBrief | null; running: boolean } };
  /** Start a prep brief. `skipped` says why nothing started. Not `writes`: that flag is for db:* channels that change synced rows (it broadcasts db:changed); a prep writes a device-local file, like `today:run`. */
  "people:prep:run": {
    args: [req: { workspaceId: string; personId: string; meetingId?: string }];
    result: { runId: string } | { skipped: "busy" | "no-ai" | "unknown-person" };
  };

  // ── Heartbeat automations ────────────────────────────────────────────────
  "db:automation:list": { args: [req: { workspaceId: string }]; result: Automation[] };
  "db:automation:get": { args: [req: { id: string }]; result: Automation | null };
  /** Rejects when the schedule is invalid or has no future run. */
  "db:automation:create": { writes: true; args: [input: AutomationInput]; result: Automation };
  "db:automation:update": { writes: true; args: [req: { id: string; patch: AutomationPatch }]; result: Automation | null };
  /** Removes the folder and keychain secrets before the row; rejects (keeping the row) if cleanup fails. */
  "db:automation:delete": { writes: true; args: [req: { id: string }]; result: { ok: boolean; deleted: boolean } };
  "db:automation:runs": { args: [req: { automationId: string; limit?: number }]; result: AutomationRun[] };
  "db:automation:recentRuns": {
    args: [req: { workspaceId: string; projectId?: string | null; limit?: number }];
    result: AutomationRunWithAutomation[];
  };
  "db:automation:runningCount": { args: []; result: number };
  "db:automation:checkRequirements": {
    args: [req: { workspaceId: string; projectId?: string | null; requires: AutomationRequirement[] }];
    result: RequirementStatus[];
  };
  /** Daily budget (USD, null = none) and today's recorded automation spend. */
  "db:automation:budget:get": { args: []; result: { budgetUsd: number | null; spentTodayUsd: number } };
  "db:automation:budget:set": { writes: true; args: [req: { usd: number | null }]; result: { budgetUsd: number | null } };
  /** `skipped` when the automation is already running. */
  "db:automation:runNow": { writes: true; args: [req: { id: string }]; result: { runId: string } | { skipped: true } };
  // ── Today (built-in automation behind the Today view, one per workspace) ─
  "today:get": { args: [req: { workspaceId: string }]; result: TodayState };
  /** Creates or re-enables the workspace's Today automation with this schedule. */
  "today:enable": {
    args: [req: { workspaceId: string; time: string; weekdaysOnly: boolean; timezone?: string | null }];
    result: TodayState;
  };
  "today:disable": { args: [req: { workspaceId: string }]; result: TodayState };
  /** Which projects and apps Today reads. */
  "today:settings": { args: [req: { workspaceId: string; settings: TodaySettings }]; result: TodayState };
  /** Mark items done or not, and set or drop draft edits, for one day's brief. */
  "today:mark": { args: [req: { workspaceId: string; date: string; done?: Record<string, boolean>; edits?: Record<string, string | null> }]; result: TodayMarks };
  /** Every saved version, newest first: each day's brief and the versions same-day refreshes replaced. */
  "today:history": { args: [req: { workspaceId: string }]; result: TodayHistoryEntry[] };
  /** One saved version by its history key, with that day's marks. Null when it's gone. */
  "today:snapshot": { args: [req: { workspaceId: string; key: string }]; result: { brief: TodayBrief; marks: TodayMarks } | null };
  /** Starts a run now; `skipped` when one is already running or Today is off. */
  /** `rebuild` ignores when the last brief ran and looks back 24 hours (72 on a Monday). */
  "today:run": { args: [req: { workspaceId: string; rebuild?: boolean }]; result: { runId: string } | { skipped: true } };
  /** Where a Today item goes, and which in-scope connector tools could send it there. */
  /** `projectId` scopes the connectors to the project the item's chat runs in; without it, every included project. */
  "today:route": {
    args: [req: { workspaceId: string; source: string; target?: string; kind?: string; projectId?: string }];
    result: TodayRoute;
  };
  /** Save a debug bundle (prompt, brief, recent runs, the last run's log and session events) via a save dialog. Null when cancelled. */
  "today:export": {
    args: [req: { workspaceId: string }];
    result: { filePath: string } | null;
  };
  /** Approve/deny a tool call a running automation is waiting on. */
  "automation:approve": {
    args: [req: { callId: string; approved: boolean; grant?: "session" | "always" }];
    result: void;
  };
  /** Tool calls a running automation is waiting on, oldest first (the run watcher reads this when it opens). */
  "automation:pendingApprovals": { args: [req: { runId: string }]; result: { approvals: Array<{ callId: string; tool: string; label: string }> } };
  /** The automation's folder, created and populated if needed (Develop cwd). */
  "db:automation:folder": { args: [req: { id: string }]; result: { folder: string } };
  "db:automation:files": { args: [req: { id: string }]; result: { files: AutomationFolderFile[] } };
  "db:automation:runLog": { args: [req: { runId: string }]; result: { log: RunLog } };
  /** Apply the folder's manifest.json to the row; `dropped` lists rules that were unsafe to keep. */
  "db:automation:syncFromManifest": {
    writes: true;
    args: [req: { id: string }];
    result: { automation: Automation; dropped: string[] };
  };
  "db:automation:env": { args: [req: { automationId: string }]; result: AutomationEnvSpec[] };
  /** Secret values go to the keychain only; returns the updated env spec. */
  "db:automation:env:set": {
    writes: true;
    args: [req: { automationId: string; name: string; value: string; secret: boolean }];
    result: AutomationEnvSpec[];
  };
  "db:automation:env:delete": { writes: true; args: [req: { automationId: string; name: string }]; result: AutomationEnvSpec[] };
  /** Next fire time for a proposed schedule (null when there's none). */
  "db:automation:preview": {
    args: [req: { scheduleKind?: string; scheduleExpr: string; timezone?: string | null }];
    result: { nextRunAt: string | null };
  };

}
