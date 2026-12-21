"use client";

import { useState, useEffect, useRef, useSyncExternalStore } from "react";
import { Check, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { hasElectron } from "@/lib/ipc/client";
import { secretsClient } from "@/lib/ipc/tools";
import { aiClient } from "@/lib/ipc/ai";
import type { SavedProvider, ApiMode } from "@/store/slices/ui";
import { Select } from "@/components/ui/select";
import { ModelPicker } from "@/components/ui/model-picker";
import { useEndpointConfig, CreditsBadge, isLocalBaseUrl } from "../endpoint-components";
import {
  subscribeModelCatalog,
  getModelCatalogVersion,
  endpointProtocolFor,
} from "@/lib/models-dev";
import { opencodeSlugForBaseUrl, type WireProtocol } from "../../../../shared/models/model-catalog";
import type { ProbeProtocol, ProtocolAvailability } from "../../../../shared/chat/protocol-probe";

const PROTOCOL_LABEL: Record<WireProtocol, string> = {
  completions: "Chat Completions",
  responses: "Responses",
  "anthropic-messages": "Anthropic Messages",
  google: "Gemini",
};

const AVAILABILITY_TAG: Record<ProtocolAvailability, string | null> = {
  available: "available",
  unsupported: "not for this model",
  missing: "not offered",
  auth: null,
  unknown: null,
};

/**
 * Which wire protocols the endpoint offers for `model`, probed in main (stored
 * key resolved there) once base URL and model are set, debounced while typing.
 * null until a probe has answered for the current inputs.
 */
function useProtocolAvailability(baseUrl: string, apiKey: string, model: string, enabled: boolean) {
  const [result, setResult] = useState<{ key: string; value: Record<ProbeProtocol, ProtocolAvailability> } | null>(null);
  const [probing, setProbing] = useState(false);
  const key = `${baseUrl.trim()}|${model.trim()}|${apiKey}`;
  useEffect(() => {
    if (!enabled || !baseUrl.trim() || !model.trim() || !hasElectron("ai")) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setProbing(true);
      try {
        const value = await aiClient.probeProtocols({ baseUrl: baseUrl.trim(), apiKey, model: model.trim() });
        if (!cancelled) setResult({ key, value });
      } catch {
        // Best-effort: the picker just shows no availability tags.
      } finally {
        if (!cancelled) setProbing(false);
      }
    }, 800);
    // A cancelled probe won't clear this itself, and a disabled check won't start another that would.
    return () => { cancelled = true; clearTimeout(timer); setProbing(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);
  return { availability: result?.key === key ? result.value : null, probing };
}

/**
 * Create a provider from the form: store the row first (no key), then put the raw
 * key in the OS keychain and keep only the returned reference. The raw key never
 * lands in the store, localStorage, or the settings cache. Shared by Settings and
 * the chat's "Add an AI provider" dialog.
 */
export async function saveNewProvider(
  data: { name: string; baseUrl: string; model: string; rawKey: string; keyDirty: boolean; apiMode: ApiMode },
  kind: "ai" | "agent" | "both",
  actions: {
    addSavedProvider: (provider: Omit<SavedProvider, "id">, selectFor?: "ai" | "agent" | "both" | "none") => string;
    updateSavedProvider: (id: string, patch: Partial<Omit<SavedProvider, "id">>) => void;
    deleteSavedProvider: (id: string) => void;
  },
): Promise<string> {
  const { name, baseUrl, model, rawKey, keyDirty, apiMode } = data;
  const id = actions.addSavedProvider({ name, baseUrl, model, apiKey: "", apiMode }, kind);
  if (keyDirty && rawKey) {
    try {
      const ref = await secretsClient.set("llm", id, "apiKey", rawKey);
      actions.updateSavedProvider(id, { apiKey: ref ?? "" });
    } catch (e) {
      // Don't leave an orphaned empty-key provider on keychain failure.
      actions.deleteSavedProvider(id);
      throw e;
    }
  }
  return id;
}

export function ProviderForm({
  initial,
  defaultModel,
  onSave,
  onCancel,
}: {
  initial?: SavedProvider;
  defaultModel: string;
  onSave: (data: { name: string; baseUrl: string; model: string; rawKey: string; keyDirty: boolean; apiMode: ApiMode }) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(initial?.baseUrl ?? "https://api.openai.com");
  const [model, setModel] = useState(initial?.model ?? defaultModel);
  // Explicit wire protocol for this endpoint (Cairn never auto-probes). Default
  // "completions" — the universally-supported chat-completions surface.
  const [apiMode, setApiMode] = useState<ApiMode>(initial?.apiMode ?? "completions");
  // The stored key is a keychain reference, never shown. `keyInput` holds only a
  // newly-typed raw key; `keyDirty` marks that the user changed it.
  const [keyInput, setKeyInput] = useState("");
  const [keyDirty, setKeyDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Whether this provider already has a key stored (drives the placeholder).
  const hadKey = !!(initial?.apiKey && initial.apiKey.startsWith("secret://"));

  // Fetch this provider's own model list so the picker can offer real options +
  // Refresh. Hydrate from cache (or fetch once) on open — no hardcoded
  // fallbacks. The key passed is the stored ref (resolved in main) or, once the
  // user types a new one, the raw key.
  const { availableModels, fetchModels, ensureModels, resetModels, modelsLoading, testState, keyInfo } = useEndpointConfig();
  const keyForFetch = keyDirty ? keyInput : (initial?.apiKey ?? "");
  // A brand new form has no key yet: asking a cloud endpoint now would only earn a
  // 401, and greet the user with an error before they have typed anything.
  const canCheckEndpoint = !!initial || !!keyForFetch || isLocalBaseUrl(baseUrl);
  const hasOpened = useRef(false);
  useEffect(() => {
    // The list belongs to the previous endpoint or key: drop it, and any request still
    // running for it, so the effect below can't pick a model this endpoint doesn't have.
    if (hasOpened.current) resetModels();
    if (!canCheckEndpoint) return;
    // On open straight away; after that wait for the user to stop typing.
    const delay = hasOpened.current ? 600 : 0;
    hasOpened.current = true;
    const timer = setTimeout(() => ensureModels(baseUrl, keyForFetch), delay);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseUrl, keyForFetch]);

  // The placeholder model rarely exists on the endpoint the user just entered, so
  // take a real one from its list, unless they chose a model themselves.
  const modelChosen = useRef(false);
  useEffect(() => {
    if (initial || modelChosen.current || availableModels.length === 0 || availableModels.includes(model)) return;
    setModel(availableModels[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availableModels]);

  const canSave = name.trim().length > 0 && baseUrl.trim().length > 0 && !saving;

  // OpenCode serves each model over one protocol and main mounts that one
  // whatever apiMode says (wireApiFor), so the picker shows the per-model choice
  // instead of a setting that has no effect. Re-read when models.dev lands.
  useSyncExternalStore(subscribeModelCatalog, getModelCatalogVersion);
  const perModelEndpoint = opencodeSlugForBaseUrl(baseUrl) !== null;
  const dictated = perModelEndpoint ? endpointProtocolFor(baseUrl, model) : null;
  const { availability, probing } = useProtocolAvailability(baseUrl, keyForFetch, model, !perModelEndpoint && canCheckEndpoint);
  const tagFor = (p: ProbeProtocol) => (availability ? AVAILABILITY_TAG[availability[p]] : null);
  const selectedOffline = availability && availability[apiMode] !== "available" && availability[apiMode] !== "unknown" && availability[apiMode] !== "auth";
  const better = selectedOffline
    ? (["completions", "responses", "anthropic-messages"] as const).find((p) => availability?.[p] === "available")
    : undefined;

  async function handleSave() {
    if (!canSave) return;
    setSaving(true);
    setSaveError(null);
    try {
      await onSave({ name: name.trim(), baseUrl: baseUrl.trim(), model: model.trim(), rawKey: keyInput.trim(), keyDirty, apiMode });
      // onSave closes the form on success.
    } catch (e) {
      // Keychain (or persistence) failure — keep the form open so the user can
      // retry; the caller has already cleaned up any half-created provider.
      setSaveError(e instanceof Error ? e.message : "Couldn't save the provider — please try again.");
      setSaving(false);
    }
  }

  const inputCls = "px-2.5 py-1.5 text-xs w-full rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none focus:border-[var(--accent)]";

  return (
    <div className="rounded-md border border-[var(--border)] bg-[var(--surface-1)] p-3 space-y-2.5">
      <div className="text-xs font-medium text-[var(--text-secondary)]">
        {initial ? "Edit provider" : "New provider"}
      </div>
      <div className="grid grid-cols-1 @sm:grid-cols-2 gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-[var(--text-tertiary)]">Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="OpenAI" className={inputCls} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-[var(--text-tertiary)]">Base URL</span>
          <input
            type="url"
            value={baseUrl}
            onChange={(e) => { setBaseUrl(e.target.value); resetModels(); }}
            placeholder="https://api.openai.com"
            className={inputCls}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-[var(--text-tertiary)]">API Key</span>
          <input
            type="password"
            value={keyInput}
            onChange={(e) => { setKeyInput(e.target.value); setKeyDirty(true); resetModels(); }}
            placeholder={hadKey ? "•••••••• stored — type to replace" : "sk-… (optional for local)"}
            className={inputCls}
          />
          <span className="text-2xs text-[var(--text-tertiary)]">Stored in your OS keychain, never synced.</span>
        </label>
        <div className="flex flex-col gap-1">
          <span className="text-xs text-[var(--text-tertiary)]">Default model</span>
          <ModelPicker
            value={model}
            options={availableModels}
            loading={modelsLoading}
            errored={testState === "error"}
            placeholder={defaultModel}
            size="md"
            onChange={(value) => { modelChosen.current = true; setModel(value); }}
            onRefresh={() => fetchModels(baseUrl, keyForFetch)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs text-[var(--text-tertiary)]">API protocol</span>
          {perModelEndpoint ? (
            <>
              <div className="px-2.5 py-1.5 text-xs w-full rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text-secondary)]">
                Automatic — {dictated ? PROTOCOL_LABEL[dictated] : "picked per model"}
              </div>
              <span className="text-2xs text-[var(--text-tertiary)]">
                OpenCode serves each model over one API, so Cairn picks it per model{dictated && model.trim() ? ` (${model.trim()} uses ${PROTOCOL_LABEL[dictated]})` : ""}.
              </span>
            </>
          ) : (
            <>
              <Select<ApiMode>
                value={apiMode}
                onChange={setApiMode}
                size="md"
                ariaLabel="API protocol"
                className="w-full"
                options={([
                  ["completions", "Chat Completions (/v1/chat/completions)"],
                  ["responses", "Responses (/v1/responses)"],
                  ["anthropic-messages", "Anthropic Messages (/v1/messages)"],
                ] as const).map(([value, label]) => ({
                  value,
                  label: (
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate">{label}</span>
                      {tagFor(value) && (
                        <span className={cn("shrink-0 text-2xs", availability?.[value] === "available" ? "text-[var(--success)]" : "text-[var(--text-tertiary)]")}>
                          {tagFor(value)}
                        </span>
                      )}
                    </span>
                  ),
                }))}
              />
              <span className="text-2xs text-[var(--text-tertiary)]">
                {probing
                  ? "Checking which APIs this endpoint offers…"
                  : availability?.[apiMode] === "auth"
                    ? "Couldn't check the APIs — the endpoint refused the key."
                    : better
                      ? (
                        <>
                          {model.trim()} isn&apos;t available over {PROTOCOL_LABEL[apiMode]} here.{" "}
                          <button type="button" onClick={() => setApiMode(better)} className="text-[var(--accent)] hover:underline cursor-pointer">
                            Use {PROTOCOL_LABEL[better]}
                          </button>
                        </>
                      )
                      : "Wire protocol this endpoint speaks. Pinned per provider; checked against the model above."}
              </span>
            </>
          )}
        </div>
      </div>
      {keyInfo && (
        <div className="flex items-center gap-1.5">
          <CreditsBadge info={keyInfo} />
        </div>
      )}
      {saveError && (
        <p className="text-xs text-[var(--danger)]">{saveError}</p>
      )}
      <div className="flex justify-end gap-1.5 pt-0.5">
        <button
          onClick={onCancel}
          className="px-2.5 py-1 text-xs rounded border border-[var(--border)] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] transition-colors flex items-center gap-1 cursor-pointer"
        >
          <X size={11} /> Cancel
        </button>
        <button
          onClick={handleSave}
          disabled={!canSave}
          className={cn(
            "px-2.5 py-1 text-xs rounded border transition-colors flex items-center gap-1",
            canSave
              ? "border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-dim)] hover:bg-[var(--accent-dim)] cursor-pointer"
              : "border-[var(--border)] text-[var(--text-tertiary)] opacity-50 cursor-not-allowed",
          )}
        >
          <Check size={11} /> {saving ? "Saving…" : initial ? "Save" : "Add"}
        </button>
      </div>
    </div>
  );
}
