/**
 * IPC contract: tools git.
 *
 * Part of `shared/ipc/contract.ts`, which composes every domain interface
 * into `IpcContract`. Split out to keep each domain navigable; channel names
 * and payloads are unchanged.
 */
import type { GitBranchList, GitFileDiff, GitLogEntry, GitPathSelection, GitPrStatus, GitStashAction, GitStatus, SessionWorktreeStatus } from "../../types/git";
import type { McpNotification } from "../../types/notifications";
import type { AuthStartResult, CustomServiceConfig, ListMcpToolsResult, McpServerConfig, McpTestResult, SecretToolType, ServiceTestResult, ToolAttachment } from "../../types/tools";

export interface ToolsGitContract {
  // ── Git (cwd must sit inside a project's code directory) ─────────────────
  "git:status": { args: [req: { cwd: string }]; result: GitStatus };
  "git:branches": { args: [req: { cwd: string }]; result: GitBranchList };
  "git:checkout": { args: [req: { cwd: string; branch: string; create?: boolean }]; result: { branch: string } };
  "git:stage": { args: [req: { cwd: string } & GitPathSelection]; result: { ok: boolean } };
  "git:unstage": { args: [req: { cwd: string } & GitPathSelection]; result: { ok: boolean } };
  /** `autoStage` runs `git add .` first; returns the short hash. */
  "git:commit": {
    args: [req: { cwd: string; message: string; body?: string; autoStage?: boolean }];
    result: { hash: string; message: string };
  };
  "git:push": { args: [req: { cwd: string; setUpstream?: boolean }]; result: { branch: string } };
  /** `count` is clamped to 1–100 (default 20). */
  "git:log": { args: [req: { cwd: string; count?: number }]; result: GitLogEntry[] };
  /** Unified diff of the index (`staged`) or the working tree against HEAD. */
  "git:diff": { args: [req: { cwd: string; staged?: boolean }]; result: string };
  "git:diffBranch": { args: [req: { cwd: string; baseBranch: string }]; result: string };
  "git:diffFile": { args: [req: { cwd: string; filePath: string; staged?: boolean }]; result: GitFileDiff };
  /** `list` returns the stash entries; `push` / `pop` return `{ ok }`. */
  "git:stash": { args: [req: { cwd: string; action: GitStashAction }]; result: string[] | { ok: boolean } };
  "git:createPr": {
    args: [req: { cwd: string; title: string; body?: string; base?: string }];
    result: { url: string; branch: string };
  };
  /** null when `gh` is missing or the branch has no PR. */
  "git:prStatus": { args: [req: { cwd: string }]; result: GitPrStatus | null };
  /** Restores a tracked file or deletes an untracked one. */
  "git:discard": { args: [req: { cwd: string; filePath: string }]; result: { ok: boolean } };
  /**
   * Session worktrees. `worktreeCreate` makes a branch and folder for a new
   * session from a project's code directory and records it (main only); the
   * others act on a session's recorded worktree, never on a renderer path.
   */
  "git:worktreeCreate": {
    args: [req: { codeDirectory: string; sessionId: string; title: string }];
    result: { cwd: string; path: string; branch: string; baseBranch: string | null };
  };
  /** null when the session has no worktree. */
  "git:worktreeStatus": { args: [req: { sessionId: string }]; result: SessionWorktreeStatus | null };
  /** Commits pending work, then merges the session's branch into its base in the main checkout. */
  "git:worktreeMerge": { args: [req: { sessionId: string; title: string }]; result: { commits: number } };
  /** Removes the folder; `discard` also deletes the branch, otherwise pending work is committed to it. */
  /**
   * `cwd`: the session's folder in the main checkout, where it carries on (null when it had no worktree).
   * `moved`: every session that worked in the folder (forks share their parent's) and its new folder.
   */
  "git:worktreeRemove": {
    args: [req: { sessionId: string; title: string; discard: boolean }];
    result: { ok: boolean; cwd: string | null; moved?: { sessionId: string; cwd: string }[] };
  };

  // ── External tools: MCP servers ──────────────────────────────────────────
  "tools:listMcpServers": { args: [req: { workspaceId: string }]; result: McpServerConfig[] };
  /** Upsert; a missing `id` creates. Changing the endpoint/auth config clears stored OAuth state. */
  "tools:saveMcpServer": { args: [server: Partial<McpServerConfig>]; result: McpServerConfig };
  "tools:deleteMcpServer": { args: [req: { id: string }]; result: void };
  "tools:testMcp": { args: [req: { id: string }]; result: McpTestResult };
  "tools:listMcpTools": { args: [req: { id: string }]; result: ListMcpToolsResult };
  /** Opens the browser; completion arrives on the `tools:oauthCallback` event. */
  "tools:startMcpAuth": { args: [req: { id: string }]; result: AuthStartResult };
  "tools:mcpAuthStatus": { args: [req: { id: string }]; result: { connected: boolean } };
  "tools:signOutMcp": { args: [req: { id: string }]; result: void };
  "tools:cancelMcpAuth": { args: [req: { id: string }]; result: { cancelled: boolean } };

  // ── External tools: custom HTTP services ─────────────────────────────────
  "tools:listServices": { args: [req: { workspaceId: string }]; result: CustomServiceConfig[] };
  "tools:saveService": { args: [service: Partial<CustomServiceConfig>]; result: CustomServiceConfig };
  "tools:deleteService": { args: [req: { id: string }]; result: void };
  "tools:testService": {
    args: [req: { id: string; sampleArgs?: Record<string, unknown> }];
    result: ServiceTestResult;
  };
  "tools:startServiceAuth": { args: [req: { id: string }]; result: AuthStartResult };
  "tools:serviceAuthStatus": { args: [req: { id: string }]; result: { connected: boolean } };
  "tools:signOutService": { args: [req: { id: string }]; result: void };
  "tools:cancelServiceAuth": { args: [req: { id: string }]; result: { cancelled: boolean } };

  // ── External tools: per-project attachments ──────────────────────────────
  "tools:listAttachments": { args: [req: { projectId: string }]; result: ToolAttachment[] };
  "tools:setAttachment": { args: [attachment: ToolAttachment]; result: ToolAttachment };
  "tools:clearAttachment": { args: [attachment: Omit<ToolAttachment, "enabled">]; result: void };

  // ── Secrets (OS keychain) — no get: the renderer only learns set/not-set ──
  "secrets:available": { args: []; result: boolean };
  /** Returns the `secret://` ref to store in place of the value. */
  "secrets:set": { args: [req: { toolType: SecretToolType; toolId: string; key: string; value: string }]; result: string };
  "secrets:has": { args: [req: { toolType: SecretToolType; toolId: string; key: string }]; result: boolean };
  "secrets:delete": { args: [req: { toolType: SecretToolType; toolId: string; key: string }]; result: void };

  // ── In-app notification center ───────────────────────────────────────────
  "db:notification:list": { args: [req: { limit?: number }]; result: McpNotification[] };
  "db:notification:count": { args: []; result: number };
  "db:notification:markRead": { writes: true; args: [req: { id: string }]; result: true };
  /** Returns the number of notifications deleted. */
  "db:notification:clear": { writes: true; args: []; result: number };
  /** Marks every notification read and clears the dock/tray badge. */
  "mcp:markNotificationsRead": { args: []; result: void };

}
