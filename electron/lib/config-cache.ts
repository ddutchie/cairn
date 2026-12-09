import fs from "fs";
import path from "path";
import { findUserDataDir } from "../runtime/port-discovery";
import { AUTO_OUTPUT_TOKEN_CAP, resolveMaxOutputTokens } from "../../shared/models/model-catalog";

const CONFIG_CACHE_FILE = "ai-settings-cache.json";

export interface CachedEmbeddingsConfig {
  enabled?: boolean;
  modelId?: string;
}

export interface CachedConfig {
  aiConfig?: {
    provider?: string;
    baseUrl?: string;
    model?: string;
    apiKey?: string;
    // Persist the FULL renderer AIConfig, not just connection fields. Dropping
    // these here caused hydrateFromElectron() to reset them to DEFAULT_AI_CONFIG
    // after every write-tool turn — e.g. the chat tool-call limit (maxSteps)
    // silently "reverted to 30" mid-conversation.
    maxSteps?: number;
    temperature?: number;
    contextLimit?: number;
    aiEnabled?: boolean;
    subagentsEnabled?: boolean;
    // Max output tokens: Auto (default) sends a generous 32K cap (bounded by the
    // model's declared output limit) so the model can finish naturally; a manual
    // value is a deliberate cap. Persisted so main-process consumers (e.g. the
    // tool builder) honour the same Auto semantics as the chat/agent loops.
    maxOutputAuto?: boolean;
    maxOutputTokens?: number;
    /** Reasoning effort for reasoning-capable models ("off"|"low"|"medium"|"high"). */
    reasoningEffort?: string;
    /** Explicit wire protocol ("responses"|"completions"|"anthropic-messages"). */
    apiMode?: string;
    // Saved cloud/local API connections the user can switch between, plus the
    // id of the active one. Persisted so the switcher survives restarts.
    savedProviders?: Array<{ id: string; name: string; baseUrl: string; apiKey: string; model: string; apiMode?: string }>;
    activeProviderId?: string;
    // Installed chat personalities (community + custom) and the active one.
    // Persisted so the picker + selection survive restarts; the personality
    // text is plain (no secrets), so it is cached verbatim.
    installedPersonalities?: Array<{
      id: string;
      name: string;
      description?: string;
      prompt: string;
      source: "community" | "custom";
      communityId?: string;
      version?: string;
      author?: string;
      brandColor?: string;
      homepage?: string;
    }>;
    /** Active personality id. `null` (explicit "None") is stored as absent. */
    personalityId?: string | null;
    /** Chat approval policy ("safe" | "external" | "allow-all"); absent = "safe". */
    chatApprovalPolicy?: string;
  };
  agentConfig?: {
    baseUrl?: string;
    model?: string;
    apiKey?: string;
    maxSteps?: number;
    temperature?: number;
    maxTokens?: number;
    autoApprove?: boolean;
    mode?: import("../../shared/agent/approval-mode").ApprovalMode;
    // The coding agent's active saved-provider id. The provider LIST itself is
    // shared and persisted under aiConfig.savedProviders (single source of truth).
    activeProviderId?: string;
    // Opt-in engine session reminders (schedule_create/list/delete tools). Read
    // once at engine bootstrap to gate the schedule overlay mount; toggling
    // needs an app restart. Default OFF.
    scheduleEnabled?: boolean;
    // OS sandbox for agent shell commands. Unset = "workspace-write".
    sandbox?: "workspace-write" | "off";
    // Save every model request to <session>/requests/ (debugging context size). Default OFF.
    captureRequests?: boolean;
  };
  embeddingsConfig?: CachedEmbeddingsConfig;
  theme?: string;
  fontScale?: number;
}

function getCachePath(): string {
  // Resolve the userData dir WITHOUT a static `electron` import so this module
  // can also load in the standalone MCP runtime (pkg/Node, no working `electron`
  // module — importing it throws "Electron failed to install correctly"). In the
  // Electron main process, `app.getPath("userData")` is authoritative; elsewhere
  // (MCP server, tests before app-ready) fall back to the filesystem scan that
  // mirrors mcp/db.ts. Both point at the same on-disk cache file.
  let userData = "";
  try {
    // Lazy, defensive require: `electron` resolves to a real module only inside
    // the Electron process; in the MCP runtime the require itself throws, so we
    // swallow it and fall back below.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require("electron") as { app?: Electron.App };
    if (electron.app && electron.app.isReady()) {
      userData = electron.app.getPath("userData");
    }
  } catch {
    // Not running under Electron (MCP runtime / tests) — fall through to scan.
  }
  if (!userData) {
    userData = findUserDataDir() ?? "";
  }
  if (!userData) return "";
  return path.join(userData, CONFIG_CACHE_FILE);
}

/**
 * Retired provider slugs map to plain OpenAI-compatible. The backend cache
 * can still hold `localllm` (or older `apple-fm`) from previous builds and is
 * read directly by headless paths (automations, heartbeat) that never pass
 * through the renderer's hydration migration — normalize at this boundary,
 * on both write and read, so the slug can never leak downstream.
 */
const RETIRED_PROVIDER_SLUGS: Record<string, string> = {
  localllm: "openai",
  "apple-fm": "openai",
};

function normalizeProviderSlug(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return RETIRED_PROVIDER_SLUGS[value] ?? value;
}

/**
 * Persist only max-output-token values the consumers would actually honour.
 * `resolveMaxOutputTokens` floors fractional caps and rejects <1 (which would
 * floor to a broken `max_tokens: 0`); any candidate it rejects falls back to
 * the existing cached value instead of being stored verbatim.
 */
function normalizeMaxOutputTokens(
  candidate: unknown,
  current: number | undefined,
): number | undefined {
  const resolved = resolveMaxOutputTokens(typeof candidate === "number" ? candidate : null);
  return resolved ?? current;
}

export function saveCachedConfig(type: "ai" | "agent" | "embeddings" | "theme" | "fontScale", config: unknown): void {
  try {
    const filePath = getCachePath();
    if (!filePath) return;
    
    let current: CachedConfig = {};
    if (fs.existsSync(filePath)) {
      try {
        current = JSON.parse(fs.readFileSync(filePath, "utf-8"));
      } catch {
        // Ignore corrupt cache
      }
    }
    
    // Type-guard/assert type safe access
    const configRecord = config as Record<string, string | number | boolean | undefined> | null | undefined;

    // Only keychain reference tokens (`secret://…`) may be cached for an apiKey —
    // never a raw key. Resolve the cached value for an incoming apiKey field:
    //   - field absent            → keep the current cached value
    //   - a `secret://…` ref      → store the ref
    //   - anything else (incl "") → store "" (explicit clear; never a raw key)
    // (Local check rather than importing secure-store's isSecretRef, which pulls
    // in `electron` and would break the MCP runtime that also loads this module.)
    const isRef = (v: unknown): v is string => typeof v === "string" && v.startsWith("secret://");
    const resolveCachedKey = (incoming: unknown, current: string | undefined): string | undefined => {
      if (!("apiKey" in (configRecord as object))) return current; // omitted → preserve
      return isRef(incoming) ? incoming : "";                       // ref kept, else cleared
    };

    if (type === "ai" && configRecord) {
      current.aiConfig = {
        ...current.aiConfig,
        provider: normalizeProviderSlug(configRecord.provider) ?? normalizeProviderSlug(current.aiConfig?.provider),
        baseUrl: typeof configRecord.baseUrl === "string" ? configRecord.baseUrl : current.aiConfig?.baseUrl,
        model: typeof configRecord.model === "string" ? configRecord.model : current.aiConfig?.model,
        apiKey: resolveCachedKey(configRecord.apiKey, current.aiConfig?.apiKey),
        // Preserve behavioural fields too — omitting maxSteps here made the chat
        // tool-call limit reset to the default on the next hydrate.
        maxSteps: typeof configRecord.maxSteps === "number" ? configRecord.maxSteps : current.aiConfig?.maxSteps,
        temperature: typeof configRecord.temperature === "number" ? configRecord.temperature : current.aiConfig?.temperature,
        contextLimit: typeof configRecord.contextLimit === "number" ? configRecord.contextLimit : current.aiConfig?.contextLimit,
        aiEnabled: typeof configRecord.aiEnabled === "boolean" ? configRecord.aiEnabled : current.aiConfig?.aiEnabled,
        subagentsEnabled: typeof configRecord.subagentsEnabled === "boolean" ? configRecord.subagentsEnabled : current.aiConfig?.subagentsEnabled,
        maxOutputAuto: typeof configRecord.maxOutputAuto === "boolean" ? configRecord.maxOutputAuto : current.aiConfig?.maxOutputAuto,
        // Normalize the candidate through the same helper consumers use: only a
        // value resolveMaxOutputTokens honours (>= 1, floored) is persisted; an
        // invalid candidate (Auto sentinel, <1, fractional-down-to-0) preserves
        // the existing cached value rather than storing one that would be
        // silently ignored on read. maxOutputAuto is deliberately untouched.
        maxOutputTokens: normalizeMaxOutputTokens(configRecord.maxOutputTokens, current.aiConfig?.maxOutputTokens),
        // Reasoning effort + explicit API protocol must round-trip too, or they
        // revert to their defaults on the next hydrate (backend cache is layered
        // OVER localStorage). "off"|"low"|"medium"|"high" and the ApiMode strings.
        reasoningEffort: typeof configRecord.reasoningEffort === "string" ? configRecord.reasoningEffort : current.aiConfig?.reasoningEffort,
        apiMode: typeof configRecord.apiMode === "string" ? configRecord.apiMode : current.aiConfig?.apiMode,
        // Saved-provider switcher state (array + active id). Each provider's
        // apiKey is scrubbed to a ref (or dropped) so no raw key is cached.
        savedProviders: Array.isArray((config as { savedProviders?: unknown }).savedProviders)
          ? (config as { savedProviders: NonNullable<CachedConfig["aiConfig"]>["savedProviders"] }).savedProviders!.map(
              (p) => ({ ...p, apiKey: isRef(p.apiKey) ? p.apiKey : "" }),
            )
          : current.aiConfig?.savedProviders,
        activeProviderId: typeof configRecord.activeProviderId === "string" ? configRecord.activeProviderId : current.aiConfig?.activeProviderId,
        // Installed personalities + active selection. The prompt text is plain
        // (never a secret), so it is stored verbatim like savedProviders.
        installedPersonalities: Array.isArray((config as { installedPersonalities?: unknown }).installedPersonalities)
          ? (config as { installedPersonalities: NonNullable<CachedConfig["aiConfig"]>["installedPersonalities"] }).installedPersonalities
          : current.aiConfig?.installedPersonalities,
        // personalityId: a string is stored; an explicit null (the renderer's
        // "None" choice) CLEARS the cached value instead of keeping the old one
        // (which would resurrect the previous personality on the next hydrate).
        // Absent (a connection-only save) preserves the current value.
        personalityId: configRecord.personalityId === null
          ? undefined
          : typeof configRecord.personalityId === "string"
            ? configRecord.personalityId
            : current.aiConfig?.personalityId,
        chatApprovalPolicy: typeof configRecord.chatApprovalPolicy === "string" ? configRecord.chatApprovalPolicy : current.aiConfig?.chatApprovalPolicy,
      };
    } else if (type === "agent" && configRecord) {
      // Mode + autoApprove are co-persisted: writing one syncs the other so
      // old renderers reading `autoApprove` and new code reading `mode` stay aligned.
      const rawMode = (configRecord as Record<string, unknown>).mode;
      const incomingMode = typeof rawMode === "string" && ["discuss","plan","interactive","auto","custom"].includes(rawMode) ? rawMode as import("../../shared/agent/approval-mode").ApprovalMode : undefined;
      const incomingAuto = typeof configRecord.autoApprove === "boolean" ? configRecord.autoApprove : undefined;
      // If mode was sent explicitly, keep it and derive autoApprove from it.
      // If only autoApprove was sent, derive mode from it.
      let nextMode = incomingMode ?? current.agentConfig?.mode;
      let nextAuto = incomingAuto ?? current.agentConfig?.autoApprove;
      if (incomingMode !== undefined && incomingAuto === undefined) {
        nextAuto = incomingMode === "auto";
      } else if (incomingAuto !== undefined && incomingMode === undefined) {
        nextMode = incomingAuto ? "auto" : "interactive";
      }
      current.agentConfig = {
        ...current.agentConfig,
        baseUrl: typeof configRecord.baseUrl === "string" ? configRecord.baseUrl : current.agentConfig?.baseUrl,
        model: typeof configRecord.model === "string" ? configRecord.model : current.agentConfig?.model,
        apiKey: resolveCachedKey(configRecord.apiKey, current.agentConfig?.apiKey),
        maxSteps: typeof configRecord.maxSteps === "number" ? configRecord.maxSteps : current.agentConfig?.maxSteps,
        temperature: typeof configRecord.temperature === "number" ? configRecord.temperature : current.agentConfig?.temperature,
        maxTokens: typeof configRecord.maxTokens === "number" ? configRecord.maxTokens : current.agentConfig?.maxTokens,
        autoApprove: nextAuto,
        mode: nextMode as import("../../shared/agent/approval-mode").ApprovalMode | undefined,
        activeProviderId: typeof configRecord.activeProviderId === "string" ? configRecord.activeProviderId : current.agentConfig?.activeProviderId,
        scheduleEnabled: typeof configRecord.scheduleEnabled === "boolean" ? configRecord.scheduleEnabled : current.agentConfig?.scheduleEnabled,
        sandbox: configRecord.sandbox === "off" || configRecord.sandbox === "workspace-write" ? configRecord.sandbox : current.agentConfig?.sandbox,
        captureRequests: typeof configRecord.captureRequests === "boolean" ? configRecord.captureRequests : current.agentConfig?.captureRequests,
      };
    } else if (type === "embeddings" && configRecord) {
      current.embeddingsConfig = {
        ...current.embeddingsConfig,
        enabled: typeof configRecord.enabled === "boolean" ? configRecord.enabled : current.embeddingsConfig?.enabled,
        modelId: typeof configRecord.modelId === "string" ? configRecord.modelId : current.embeddingsConfig?.modelId,
      };
    } else if (type === "theme") {
      current.theme = String(config);
    } else if (type === "fontScale") {
      current.fontScale = Number(config);
    }
    
    fs.writeFileSync(filePath, JSON.stringify(current, null, 2), "utf-8");
  } catch (err) {
    console.error("[config-cache] Failed to save config:", err);
  }
}

/**
 * Max output tokens for a main-process run (automations, the tool builder),
 * with the chat loop's rule: Auto sends a generous cap (AUTO_OUTPUT_TOKEN_CAP,
 * bounded by the context window) rather than omitting the field, since an
 * omitted field lets the endpoint apply a tiny server-side default; a manual
 * value is sent as set, and one that fails to resolve falls back to the cap.
 */
export function cachedMaxOutputTokens(ai: CachedConfig["aiConfig"] | undefined): number {
  return ai?.maxOutputAuto === false
    ? (resolveMaxOutputTokens(ai?.maxOutputTokens) ?? AUTO_OUTPUT_TOKEN_CAP)
    : (resolveMaxOutputTokens(null, null, ai?.contextLimit) ?? AUTO_OUTPUT_TOKEN_CAP);
}

export function getCachedConfig(): CachedConfig {
  try {
    const filePath = getCachePath();
    if (filePath && fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8")) as CachedConfig;
      // Normalize on read too: files written by older builds may still carry
      // a retired slug, and headless readers never trigger a re-save.
      if (parsed.aiConfig && typeof parsed.aiConfig.provider === "string") {
        const normalized = normalizeProviderSlug(parsed.aiConfig.provider);
        if (normalized !== parsed.aiConfig.provider) {
          parsed.aiConfig = { ...parsed.aiConfig, provider: normalized };
        }
      }
      return parsed;
    }
  } catch (err) {
    console.error("[config-cache] Failed to read config:", err);
  }
  return {};
}

export function getEmbeddingsSettingsCached(): CachedEmbeddingsConfig {
  return getCachedConfig().embeddingsConfig ?? {};
}

/**
 * Persist an LLM connection to the cache from an IPC request config. Shared by
 * the chat / prd / flow / session handlers so the "cache only a keychain ref,
 * never a raw key" rule lives in one place. `saveCachedConfig` scrubs the apiKey
 * (a non-ref value is stored as an explicit clear), so callers can pass the
 * request config straight through without their own guard.
 */
export function cacheLlmConnection(
  type: "ai" | "agent",
  config: { provider?: string; baseUrl?: string; model?: string; apiKey?: string; maxSteps?: number; temperature?: number; maxTokens?: number; autoApprove?: boolean; mode?: import("../../shared/agent/approval-mode").ApprovalMode } | undefined,
): void {
  if (!config) return;
  if (config.baseUrl === undefined && config.model === undefined && config.apiKey === undefined) return;
  saveCachedConfig(type, config);
}

