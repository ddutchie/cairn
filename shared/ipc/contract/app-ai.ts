/**
 * IPC contract: app ai.
 *
 * Part of `shared/ipc/contract.ts`, which composes every domain interface
 * into `IpcContract`. Split out to keep each domain navigable; channel names
 * and payloads are unchanged.
 */
import type { AiConsentState } from "../../agent/ai-privacy";
import type { CaptureProposal, CaptureTaskDraft } from "../../capture/types";
import type { ProbeProtocol, ProtocolAvailability } from "../../chat/protocol-probe";
import type { CreditInfo } from "../../chat/provider-credits";
import type { WireProtocol } from "../../models/model-catalog";
import type { NoteWriteRequest } from "../../notes/ai-write";
import type { PdfTheme } from "../../notes/pdf-template";
import type { AiEndpoint, AiRequestConfig, KnownWorkspace, LlmLeftovers, MigrationStatus, ModelPrice, PrdResult, VaultImportPreview, WorkspaceRescanResult } from "../../types/app";

export interface AppAiContract {
  // ── Workspace setup ──────────────────────────────────────────────────────
  /** null when the dialog is cancelled. */
  "app:selectWorkspaceFolder": { args: []; result: string | null };
  "app:getWorkspacePath": { args: []; result: string | null };
  "app:needsWorkspaceSetup": { args: []; result: boolean };
  /** Creates the folder, re-initialises on it, then persists it as the workspace. */
  "app:initWorkspace": { args: [req: { workspacePath: string; excludedFolders?: string[] }]; result: { ok: true } };
  /** Workspace folders opened on this computer, the open one first. */
  "app:listWorkspaces": { args: []; result: KnownWorkspace[] };
  /** Re-initialises on a known workspace folder that already holds a cairn.db, then persists it. */
  "app:switchWorkspace": { args: [req: { workspacePath: string }]; result: { ok: true } };
  /** Drops a folder from the list; its files are untouched. Refuses the open workspace. */
  "app:forgetWorkspace": { args: [req: { workspacePath: string }]; result: { ok: true } };
  "app:rescanWorkspace": {
    args: [req: { workspaceId?: string; excludedFolders?: string[]; reimport?: boolean }];
    result: WorkspaceRescanResult;
  };
  /** Removes the projects an import created without tombstoning them to sync peers. */
  "app:rollbackImport": { args: [req: { projectIds: string[] }]; result: { removedNotes: number; ok: boolean } };
  "app:probeWorkspaceFolder": { args: [req: { folder: string }]; result: VaultImportPreview };
  "app:checkMigrations": { args: []; result: MigrationStatus[] };
  /** Progress arrives on the `app:migrationProgress` event. */
  "app:runMigration": { args: [req: { migrationId: string }]; result: { ok: true } };
  /** Wipes every table, then relaunches. */
  "app:reset": { args: []; result: void };
  "app:relaunch": { args: []; result: void };

  // ── App info, appearance and files ───────────────────────────────────────
  /** True when running unpackaged; gates dev-only UI. */
  "app:isDev": { args: []; result: boolean };
  "app:mcpServerPath": { args: []; result: string };
  /** The highest-versioned bundled changelog, or null when none ship. */
  "app:latestChangelog": { args: []; result: string | null };
  /** Persists the theme for the boot splash (and the Windows title bar). */
  "app:setTheme": { args: [theme: string]; result: void };
  "app:setAccent": { args: [accent: string]; result: void };
  "app:revealNote": { args: [req: { noteId: string; projectId: string }]; result: void };
  "app:revealAssets": { args: []; result: void };
  /** Saves a pasted file to the attachments folder; returns its `![[name]]` embed. */
  "app:uploadAsset": { args: [req: { filename: string; data: ArrayBuffer }]; result: { assetUrl: string } };
  /** null when the save dialog is cancelled. */
  "app:exportNotePdf": {
    args: [req: { title: string; html: string; options?: { theme?: PdfTheme; fontFamily?: string } }];
    result: { filePath?: string } | null;
  };
  /** null when the save dialog is cancelled. */
  "app:exportMarkdown": {
    args: [req: { kind: "note" | "project"; id: string }];
    result: { filePath?: string } | null;
  };
  "app:llmLeftovers": { args: []; result: LlmLeftovers };
  "app:clearLlmLeftovers": { args: []; result: { reclaimedBytes: number } };

  // ── Cached settings (read by main before the renderer loads) ─────────────
  "app:getAiSettings": { args: []; result: Record<string, unknown> | null };
  "app:saveAiSettings": { args: [req: { config: Record<string, unknown> }]; result: { ok: true } };
  "app:getAgentSettings": { args: []; result: Record<string, unknown> | null };
  "app:saveAgentSettings": { args: [req: { config: Record<string, unknown> }]; result: { ok: true } };
  "app:getTheme": { args: []; result: string | null };
  "app:saveTheme": { args: [req: { theme: string }]; result: { ok: true } };
  "app:getFontScale": { args: []; result: number | null };
  "app:saveFontScale": { args: [req: { fontScale: number }]; result: { ok: true } };
  "app:getEmbeddingsSettings": { args: []; result: { enabled?: boolean; modelId?: string } | null };
  "app:saveEmbeddingsSettings": { args: [req: { config: { enabled?: boolean; modelId?: string } }]; result: { ok: true } };
  /** models.dev pricing map, used to estimate cost when a provider reports none. */
  "app:modelPricing": { args: [map: Record<string, ModelPrice> | null]; result: { ok: true } };
  /** Model ids that must never be sent a temperature. */
  "app:noTemperatureModels": { args: [ids: string[] | null]; result: { ok: true } };
  /** models.dev per-model wire protocols for endpoints that dictate one (OpenCode). */
  "app:endpointProtocols": { args: [map: Record<string, WireProtocol> | null]; result: { ok: true } };

  // ── AI helpers (reject when AI isn't configured or the model call fails) ──
  /** Generates a PRD and saves it as a note in the project. */
  "ai:generatePrd": {
    args: [req: { projectId: string; title: string; requirements: string; config: AiRequestConfig }];
    result: PrdResult;
  };
  "ai:generateCommitMessage": {
    /** `cwd` is the repository, so changes to notes tagged no-ai can be left out. */
    args: [req: { diff: string; config: AiRequestConfig; cwd?: string }];
    result: { subject: string; body: string };
  };
  "ai:generatePrDescription": {
    args: [req: { diff: string; config: AiRequestConfig; template?: string; cwd?: string }];
    result: { title: string; description: string };
  };
  "ai:explainArchitecture": {
    args: [req: { summary: string; config: AiRequestConfig }];
    result: { overview: string; modules: string };
  };
  /** Model ids from `{baseUrl}/models` (embedding/audio/image models filtered out). */
  "ai:fetchModels": { args: [endpoint: AiEndpoint]; result: string[] };
  /** Remaining credits, or null when the provider doesn't expose them (never rejects for that). */
  "ai:fetchKeyInfo": { args: [endpoint: AiEndpoint]; result: CreditInfo | null };
  /** Which wire protocols the endpoint offers for `model` (validation-only probes, no generation). */
  "ai:probeProtocols": { args: [req: AiEndpoint & { model: string }]; result: Record<ProbeProtocol, ProtocolAvailability> };
  /** AI privacy (Settings → AI → Privacy): whether Cairn asks before a new cloud host, and the hosts allowed. */
  "ai:privacy:get": { args: []; result: AiConsentState };
  "ai:privacy:setAsk": { args: [on: boolean]; result: AiConsentState };
  /** Allow a provider ahead of time (a base URL or a host), e.g. so automations can use it. */
  "ai:privacy:allowHost": { args: [baseUrlOrHost: string]; result: AiConsentState };
  /** Forget a host: the next request to it asks again. */
  "ai:privacy:revokeHost": { args: [host: string]; result: AiConsentState };
  /**
   * Quick Capture that files itself: propose the project, note, tasks, tags and links for
   * captured text. Unlike the helpers above it never rejects for AI reasons: with no AI, or a
   * failed or slow call, it proposes a plain note in the best-matching project (`source:
   * "fallback"`). Null when the workspace has no projects. Writes nothing.
   */
  "ai:capture:propose": {
    args: [req: { workspaceId: string; text: string; activeProjectId?: string | null }];
    result: CaptureProposal | null;
  };
  /**
   * "Turn a note into tasks": task drafts from a note, or from `text` (the part the user
   * selected), for the preview. Writes nothing; the renderer creates the cards the user keeps.
   * Rejects when AI isn't set up, the note is gone or empty, or the reply isn't a task list.
   */
  "ai:tasks:proposeFromNote": {
    args: [req: { noteId: string; text?: string }];
    result: { noteId: string; projectId: string; drafts: CaptureTaskDraft[] };
  };
  /**
   * Write in a note (⌘J, the editor's AI actions): one model call with no tools and no
   * session, over the note's title and the text around the cursor. Reply text streams on
   * `ai:noteWrite:delta` and the cleaned reply is the result. Rejects when AI isn't set up
   * or the call fails; an abort resolves with whatever had arrived. Writes nothing.
   */
  "ai:noteWrite": { args: [req: NoteWriteRequest]; result: { text: string } };
  /** Stop a running `ai:noteWrite` (the user discarded the draft). */
  "ai:noteWriteAbort": { args: [req: { requestId: string }]; result: { ok: true } };

  // ── Auto-updater ─────────────────────────────────────────────────────────
  /** Quits and installs the downloaded update. */
  "updater:install": { args: []; result: void };

}
