"use client";

import { useState, useEffect, useSyncExternalStore } from "react";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { Plus, Pencil, Trash2, Check, Server, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { persist } from "@/lib/ipc/client";
import { secretsClient } from "@/lib/ipc/tools";
import { registryClient } from "@/lib/ipc/registry";
import type { SavedProvider, ApiMode } from "@/store/slices/ui";
import { dedupeProviders } from "@/store/slices/ui";
import { SettingsRow } from "./shared";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown";
import { ConnectorLogo } from "./tools/ConnectorLogo";
import { endpointLogoSlug } from "../../../shared/models/model-catalog";
import {
  getOrFetchLogoSvg,
  subscribeModelCatalog,
  getModelCatalogVersion,
} from "@/lib/models-dev";
import { Tooltip } from "@/components/ui/tooltip";
import { ProviderForm, saveNewProvider } from "./providers/ProviderForm";
import { ActiveModelRow } from "./providers/ActiveModelRow";

/** Normalize an endpoint URL for keyed matching (trailing slash + case). */
function normBaseUrl(url: string): string {
  return (url ?? "").trim().toLowerCase().replace(/\/+$/, "");
}

// A stable empty array so the selector never returns a fresh reference (which
// would break useShallow's snapshot caching and spin an infinite render loop).
const EMPTY_PROVIDERS: SavedProvider[] = [];

/**
 * Saved cloud/local API providers switcher. The provider LIST is a single
 * shared source of truth (stored on aiConfig.savedProviders) used by both the
 * AI Chat and the coding agent; each keeps its own active selection. Lets the
 * user switch the active one, or add/edit/delete entries. Selecting a provider
 * mirrors its connection into the relevant config so the rest of the app picks
 * it up unchanged.
 *
 * `kind` selects which config's ACTIVE provider this instance controls:
 *   - "ai"    → the AI Chat / inline-AI cloud provider (aiConfig)
 *   - "agent" → the coding agent's provider (agentConfig)
 */
export function ProviderManager({ kind = "ai" }: { kind?: "ai" | "agent" }) {
  const {
    savedProviders, activeProviderId, activeModel,
    addSavedProvider, updateSavedProvider, deleteSavedProvider, selectProvider,
    setAgentConfig, setAIConfig,
  } = useCairnStore(useShallow((s) => ({
    // The list is always shared — read it from aiConfig.
    savedProviders:      s.aiConfig.savedProviders,
    // Active id + the surface's chosen model depend on which config this drives.
    activeProviderId:    kind === "agent" ? s.agentConfig.activeProviderId : s.aiConfig.activeProviderId,
    activeModel:         kind === "agent" ? s.agentConfig.model : s.aiConfig.model,
    addSavedProvider:    s.addSavedProvider,
    updateSavedProvider: s.updateSavedProvider,
    deleteSavedProvider: s.deleteSavedProvider,
    selectProvider:      kind === "agent" ? s.selectAgentProvider : s.selectSavedProvider,
    // Select the STABLE store actions — never build new closures inside the
    // selector, or useShallow's snapshot never caches and we spin an infinite
    // render loop.
    setAgentConfig:      s.setAgentConfig,
    setAIConfig:         s.setAIConfig,
  })));

  // Model is a PER-SURFACE choice on the config, not the shared provider.
  // Build the wrapper OUTSIDE the selector against the stable actions above.
  const setModel = kind === "agent"
    ? (model: string) => setAgentConfig({ model })
    : (model: string) => setAIConfig({ model });

  // Defensive de-dup by id: guarantees unique React keys in the list below even
  // if a corrupted/doubled list is still in memory before hydration self-heals.
  const providers = dedupeProviders(savedProviders ?? EMPTY_PROVIDERS);
  const active = providers.find((p) => p.id === activeProviderId);

  // Re-render when lazily-fetched models.dev provider SVGs land (the saved-
  // provider rows fall back to a generic glyph and pop in once the logo SVG is
  // cached). The version bumps once per arrival; cheap.
  useSyncExternalStore(subscribeModelCatalog, getModelCatalogVersion);

  // null = form closed; "new" = adding; otherwise the id being edited.
  const [editing, setEditing] = useState<null | "new" | string>(null);
  const formOpen = editing !== null;

  const editingProvider = typeof editing === "string" && editing !== "new"
    ? providers.find((p) => p.id === editing)
    : undefined;

  // Community-provider brand logos keyed by communityId AND normalized
  // baseUrl, fetched once (cache-first) so saved community providers show
  // their real brand mark instead of the generic Server icon. The baseUrl key
  // also covers providers added manually (before they existed in the registry)
  // that happen to share an endpoint with a catalog entry. Manual providers
  // with a unique baseUrl fall back to Server.
  const [logoMap, setLogoMap] = useState<Record<string, { iconSvg?: string; brandColor?: string }>>({});
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { manifest } = await registryClient.fetchProviders();
        if (cancelled || !manifest) return;
        const map: Record<string, { iconSvg?: string; brandColor?: string }> = {};
        for (const e of manifest.providers) {
          map[e.id] = { iconSvg: e.iconSvg, brandColor: e.brandColor };
          if (e.definition.baseUrl) map[normBaseUrl(e.definition.baseUrl)] = { iconSvg: e.iconSvg, brandColor: e.brandColor };
        }
        setLogoMap(map);
      } catch {
        // offline / no registry — rows fall back to the generic Server icon
      }
    })();
    return () => { cancelled = true; };
  }, []);

  /** Brand-mark props for a saved provider — inline iconSvg from the community
   *  catalog, or inline SVG fetched from models.dev for a direct-vendor
   *  hostname. When the models.dev SVG hasn't loaded yet the row falls back to
   *  the generic glyph and re-renders once it arrives (the version subscription
   *  below powers that re-render). */
  const logoPropsFor = (p: SavedProvider): { iconSvg: string; brandColor?: string } | null => {
    const comm = (p.communityId ? logoMap[p.communityId] : undefined) ?? logoMap[normBaseUrl(p.baseUrl)];
    if (comm?.iconSvg) return { iconSvg: comm.iconSvg, brandColor: comm.brandColor };
    // Fall back to the direct vendor's models.dev logo when the community
    // catalog has no inline iconSvg for this hostname (e.g. openai/together/
    // groq/fireworks/neuralwatt) — renders on the SAME light chip as community
    // icons. Returns null + kicks off the fetch; re-renders on arrival.
    const slug = endpointLogoSlug(p.baseUrl);
    if (slug) {
      const svg = getOrFetchLogoSvg(slug);
      if (svg) return { iconSvg: svg };
    }
    return null;
  };

  return (
    <>
      <SettingsRow
        label="Provider"
        description={kind === "agent"
          ? "Which saved provider the coding agent uses. Saved providers are shared with Chat; add or edit them here."
          : "Which saved provider Chat uses. Saved providers are shared with the coding agent; add or edit them here."}
      >
        <div className="flex flex-col gap-1.5 items-end w-64">
          <div className="flex gap-1.5 w-full">
            <DropdownMenu>
              <Tooltip content="Finish or cancel the open provider form first" disabled={!formOpen} wrapperClassName="flex-1 min-w-0">
                <DropdownMenuTrigger asChild disabled={providers.length === 0 || formOpen}>
                  <button
                    disabled={formOpen}
                    className={cn(
                      "flex-1 flex items-center justify-between gap-2 pl-2.5 pr-2 py-1.5 text-xs rounded-md",
                      "bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text-primary)]",
                      "hover:border-[var(--muted)] focus:outline-none focus:border-[var(--accent)] transition-colors cursor-pointer",
                      (providers.length === 0 || formOpen) && "opacity-50 cursor-not-allowed",
                    )}
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      {active ? (
                        (() => {
                          const lp = logoPropsFor(active);
                          return lp ? (
                            <ConnectorLogo iconSvg={lp.iconSvg} kind="service" color={lp.brandColor} size={12} />
                          ) : (
                            <Server size={12} className="text-[var(--text-tertiary)] flex-shrink-0" />
                          );
                        })()
                      ) : (
                        <Server size={12} className="text-[var(--text-tertiary)] flex-shrink-0" />
                      )}
                      <span className="truncate">
                        {active ? active.name : "No saved providers"}
                      </span>
                    </span>
                    <ChevronDown size={11} className="text-[var(--text-tertiary)] flex-shrink-0" />
                  </button>
                </DropdownMenuTrigger>
              </Tooltip>
              <DropdownMenuContent align="start" className="w-[220px] max-h-64 overflow-y-auto">
                {providers.map((p) => (
                  <DropdownMenuItem
                    key={p.id}
                    onSelect={() => selectProvider(p.id)}
                    className={cn("text-xs", p.id === activeProviderId && "text-[var(--accent)]")}
                  >
                    <span className="w-3.5 flex-shrink-0 flex items-center justify-center">
                      {p.id === activeProviderId ? (
                        <Check size={12} />
                      ) : (() => {
                        const lp = logoPropsFor(p);
                        return lp ? (
                          <ConnectorLogo iconSvg={lp.iconSvg} kind="service" color={lp.brandColor} size={12} />
                        ) : null;
                      })()}
                    </span>
                    <span className="flex flex-col min-w-0">
                      <span className="truncate">{p.name}</span>
                      <span className="truncate text-xs text-[var(--text-tertiary)] font-mono">
                        {p.id === activeProviderId ? (activeModel || p.model) : p.model}
                      </span>
                    </span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <Tooltip content={formOpen ? "Finish or cancel the open provider form first" : "Add a provider"}>
              <button
                onClick={() => setEditing("new")}
                disabled={formOpen}
                aria-label="Add provider"
                className={cn(
                  "px-2 py-1.5 text-xs rounded-md border border-[var(--border)] text-[var(--text-tertiary)] hover:border-[var(--muted)] hover:text-[var(--text-secondary)] transition-colors flex items-center gap-1 cursor-pointer",
                  formOpen && "opacity-50 cursor-not-allowed hover:border-[var(--border)] hover:text-[var(--text-tertiary)]",
                )}
              >
                <Plus size={11} /> Add
              </button>
            </Tooltip>
          </div>

          {active && !formOpen && (
            <div className="flex gap-1.5">
              <button
                onClick={() => setEditing(active.id)}
                className="px-2 py-1 text-xs rounded border border-[var(--border)] text-[var(--text-tertiary)] hover:border-[var(--muted)] hover:text-[var(--text-secondary)] transition-colors flex items-center gap-1 cursor-pointer"
              >
                <Pencil size={10} /> Edit
              </button>
              <button
                onClick={() => {
                  persist(secretsClient.delete("llm", active.id, "apiKey"), "Couldn't remove the API key");
                  deleteSavedProvider(active.id);
                }}
                className="px-2 py-1 text-xs rounded border border-[var(--border)] text-[var(--text-tertiary)] hover:border-[var(--danger)] hover:text-[var(--danger)] transition-colors flex items-center gap-1 cursor-pointer"
              >
                <Trash2 size={10} /> Delete
              </button>
            </div>
          )}
        </div>
      </SettingsRow>

      {/* Quick model switch for THIS surface's active provider — writes to the
          config (aiConfig/agentConfig), not the shared provider, so chat and the
          agent can run different models on the same connection. */}
      {active && !formOpen && (
        <ActiveModelRow
          key={active.id}
          provider={active}
          model={activeModel || active.model}
          onModelChange={setModel}
        />
      )}

      {editing && (
        <ProviderForm
          key={editing}
          initial={editingProvider}
          defaultModel="gpt-5.6-luna"
          onCancel={() => setEditing(null)}
          onSave={async ({ name, baseUrl, model, rawKey, keyDirty, apiMode }) => {
            if (editing === "new") {
              await saveNewProvider({ name, baseUrl, model, rawKey, keyDirty, apiMode }, kind, { addSavedProvider, updateSavedProvider, deleteSavedProvider });
            } else {
              const patch: { name: string; baseUrl: string; model: string; apiKey?: string; apiMode: ApiMode } = { name, baseUrl, model, apiMode };
              if (keyDirty) {
                if (rawKey) {
                  const ref = await secretsClient.set("llm", editing, "apiKey", rawKey);
                  patch.apiKey = ref ?? "";
                } else {
                  await secretsClient.delete("llm", editing, "apiKey");
                  patch.apiKey = "";
                }
              }
              updateSavedProvider(editing, patch);
            }
            setEditing(null);
          }}
        />
      )}
    </>
  );
}



