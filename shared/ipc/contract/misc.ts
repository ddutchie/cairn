/**
 * IPC contract: misc.
 *
 * Part of `shared/ipc/contract.ts`, which composes every domain interface
 * into `IpcContract`. Split out to keep each domain navigable; channel names
 * and payloads are unchanged.
 */
import type { AutomationsFetchResult, ChatThemesFetchResult, PersonalitiesFetchResult, ProvidersFetchResult, RegistryFetchResult } from "../../chat/registry-schema";
import type { ApprovalGrant } from "../../types/approval";
import type { ChangeSet, EntitySnapshot } from "../../types/snapshot";
import type { UsageOverview, UsageRangeArgs, UsageRecentRow, UsageThreadGroup } from "../../types/usage";
import type { UserStyleGenerationInput, UserStyleRow, UserStyleSaveInput, UserStyleStep } from "../../types/user-style";
import type { CustomSlashCommand, SlashCommandCreateInput, SlashCommandPatch } from "../../types/workspace";
import type { VoiceOverlayAction, VoiceOverlayState } from "../../voice/overlay";
import type { VoicePackId, VoiceSpeakRequest, VoiceSpeakResult, VoiceStatus, VoiceTranscribeRequest } from "../../voice/types";

export interface MiscContract {
  // ── Snapshot + change feed ───────────────────────────────────────────────
  /** Every live entity; `noteBodies: false` omits note content (the renderer loads bodies lazily). */
  "db:snapshot": { args: [opts: { noteBodies?: boolean } | undefined]; result: EntitySnapshot };
  /** Rows changed since `since` (null = just return the head cursor). */
  "db:changes:get": { args: [req: { since: number | null; feedId: string | null }]; result: ChangeSet };
  /** True once any workspace exists. */
  "db:hasData": { args: []; result: boolean };

  // ── Slash commands ───────────────────────────────────────────────────────
  "db:command:list": { args: [req: { workspaceId?: string }]; result: CustomSlashCommand[] };
  "db:command:create": { writes: true; args: [input: SlashCommandCreateInput]; result: CustomSlashCommand };
  "db:command:update": { writes: true; args: [req: { id: string; patch: SlashCommandPatch }]; result: CustomSlashCommand };
  "db:command:delete": { writes: true; args: [req: { id: string }]; result: void };

  // ── Usage log (Usage view) ───────────────────────────────────────────────
  /** Headline totals, the previous window, a per-day series and source/model breakdowns. */
  "usage:overview": { args: [req: UsageRangeArgs]; result: UsageOverview };
  /** Most recent per-call rows; `limit` defaults to 50. */
  "usage:recent": { args: [req: UsageRangeArgs & { limit?: number }]; result: UsageRecentRow[] };
  /** Per-thread rollups; `limit` defaults to 50. */
  "usage:threads": { args: [req: UsageRangeArgs & { limit?: number }]; result: UsageThreadGroup[] };
  /** Deletes the rows the filter selects. */
  "usage:clear": { args: [req: UsageRangeArgs]; result: { deleted: number; ok: true } };

  // ── Writing style ────────────────────────────────────────────────────────
  "user-style:get": { args: []; result: UserStyleRow | null };
  "user-style:save": { args: [req: { input: UserStyleSaveInput }]; result: UserStyleRow };
  "user-style:clear": { args: []; result: { ok: true } };
  /** One-shot generation (retries once at a lower temperature when unusable). */
  "user-style:generate": {
    args: [req: { step: UserStyleStep; input: UserStyleGenerationInput }];
    result: { markdown: string };
  };

  // ── "Always allow" grants ────────────────────────────────────────────────
  "approval-grants:list": { args: [req: { workspaceId: string }]; result: ApprovalGrant[] };
  "approval-grants:delete": { args: [req: { id: string }]; result: { deleted: boolean } };
  "approval-grants:clear-workspace": { args: [req: { workspaceId: string }]; result: { deleted: number } };

  // ── Community catalog (cache-first; `refresh*` forces a network fetch) ───
  "registry:fetch": { args: []; result: RegistryFetchResult };
  "registry:refresh": { args: []; result: RegistryFetchResult };
  "registry:fetchProviders": { args: []; result: ProvidersFetchResult };
  "registry:refreshProviders": { args: []; result: ProvidersFetchResult };
  "registry:fetchAutomations": { args: []; result: AutomationsFetchResult };
  "registry:refreshAutomations": { args: []; result: AutomationsFetchResult };
  "registry:fetchPersonalities": { args: []; result: PersonalitiesFetchResult };
  "registry:refreshPersonalities": { args: []; result: PersonalitiesFetchResult };
  "registry:fetchChatThemes": { args: []; result: ChatThemesFetchResult };
  "registry:refreshChatThemes": { args: []; result: ChatThemesFetchResult };

  // ── Voice mode ───────────────────────────────────────────────────────────
  "voice:status": { args: []; result: VoiceStatus };
  /** Starts a download; progress (and the end) arrives on `voice:download-progress`. */
  "voice:install": { args: [req: { pack: VoicePackId }]; result: { ok: true } };
  "voice:remove": { args: [req: { pack: VoicePackId }]; result: { ok: true } };
  /** One sentence of speakable text to 24 kHz mono samples (Kokoro). */
  "voice:speak": { args: [req: VoiceSpeakRequest]; result: VoiceSpeakResult };
  /** 16 kHz mono samples to text (Moonshine). */
  "voice:transcribe": { args: [req: VoiceTranscribeRequest]; result: { text: string } };
  /** Keep the computer awake while voice mode is on. */
  "voice:keepAwake": { args: [req: { on: boolean }]; result: { ok: true } };
  /** Ask the OS for the microphone; false when refused. */
  "voice:requestMic": { args: []; result: { granted: boolean } };
  /** The main window's conversation, for the floating window; null when voice ends. */
  "voice:overlayState": { args: [req: { state: VoiceOverlayState | null }]; result: { ok: true } };
  /** The floating window has loaded: what it should show. */
  "voice:overlayReady": { args: []; result: { state: VoiceOverlayState | null } };
  /** A click (or the pointer) in the floating window. */
  "voice:overlayAction": { args: [req: { action: VoiceOverlayAction }]; result: { ok: true } };
}
