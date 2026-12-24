"use client";

import { useCairnStore } from "@/store";
import { useState } from "react";
import { Server } from "lucide-react";
import { SettingsRow } from "../shared";
import { aiClient } from "@/lib/ipc/ai";
import { hasElectron } from "@/lib/ipc/client";

// ── Local servers (BYO inference) ───────────────────────────────────────────
// Cairn no longer ships an inference engine. Run Ollama, LM Studio, or
// llama.cpp yourself and add it here as a saved provider — chat, agent, and
// automations treat it like any other OpenAI-compatible endpoint (no API key
// needed for localhost). Detection goes through the established
// window.electron.ai.fetchModels IPC (main-process fetch: no renderer CORS
// issues, 12s abort) instead of renderer fetch.

interface DetectedServer {
  key: string;
  name: string;
  baseUrl: string;
  models: string[];
}

const LOCAL_SERVER_CANDIDATES = [
  { key: "ollama", name: "Ollama", baseUrl: "http://127.0.0.1:11434/v1" },
  { key: "lmstudio", name: "LM Studio", baseUrl: "http://127.0.0.1:1234/v1" },
  { key: "llamacpp", name: "llama.cpp server", baseUrl: "http://127.0.0.1:8080/v1" },
];

async function probeLocalServer(baseUrl: string): Promise<{ ok: boolean; models: string[] }> {
  try {
    if (typeof window === "undefined" || !hasElectron("ai")) return { ok: false, models: [] };
    const models = await aiClient.fetchModels({ baseUrl });
    return { ok: true, models: (models ?? []).slice(0, 12) };
  } catch {
    return { ok: false, models: [] };
  }
}

// Stable fallback: a fresh `[]` per selector call makes useSyncExternalStore
// loop ("Maximum update depth exceeded") when no providers are saved yet.
const NO_PROVIDERS: NonNullable<ReturnType<typeof useCairnStore.getState>["aiConfig"]["savedProviders"]> = [];

/**
 * `selectFor` says which surfaces a detected server becomes active for. The
 * Models page adds it to the shared list only ("none"); onboarding makes it the
 * provider for Chat and the coding agent ("both").
 */
export function LocalServersCard({ selectFor = "none" }: { selectFor?: "none" | "both" } = {}) {
  const addSavedProvider = useCairnStore((s) => s.addSavedProvider);
  const savedProviders = useCairnStore((s) => s.aiConfig.savedProviders ?? NO_PROVIDERS);
  const [scanning, setScanning] = useState(false);
  const [scanned, setScanned] = useState(false);
  const [found, setFound] = useState<DetectedServer[]>([]);

  async function handleScan() {
    setScanning(true);
    try {
      const results = await Promise.all(
        LOCAL_SERVER_CANDIDATES.map(async (c) => {
          const probe = await probeLocalServer(c.baseUrl);
          // A server counts as detected when /v1/models answers — even with
          // an empty list (llama.cpp serves an empty list until a model is
          // loaded). Empty-list servers are shown but can't prefill a model.
          return probe.ok || probe.models.length > 0
            ? { ...c, models: probe.models }
            : null;
        }),
      );
      setFound(results.filter((r): r is DetectedServer => r !== null));
      setScanned(true);
    } finally {
      setScanning(false);
    }
  }

  function handleAdd(server: DetectedServer) {
    addSavedProvider(
      {
        name: `${server.name} (local)`,
        baseUrl: server.baseUrl,
        model: server.models[0] ?? "",
        apiKey: "",
        apiMode: "completions",
      },
      // Models page: add to the shared list without changing what Chat or the
      // coding agent currently uses. Onboarding selects it for both.
      selectFor,
    );
  }

  const addedUrls = new Set(savedProviders.map((p) => p.baseUrl.replace(/\/$/, "")));

  return (
    <SettingsRow
      label="Local servers"
      description="Running Ollama, LM Studio or llama.cpp? Detect it and add it as a provider. No API key needed."
      controlClassName="min-w-0 @sm:self-auto @sm:max-w-[62%]"
    >
      <div className="flex flex-col gap-2 min-w-0 w-full">
        <button
          onClick={handleScan}
          disabled={scanning}
          className="px-2.5 py-1.5 text-xs rounded-md border border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 self-start"
        >
          <Server size={12} />
          {scanning ? "Scanning localhost…" : scanned ? "Scan again" : "Detect local servers"}
        </button>
        {scanned && found.length === 0 && (
          <p className="text-xs text-[var(--text-tertiary)]">
            Nothing answering on the usual ports. Start Ollama (`ollama serve`), LM Studio (server tab), or
            `llama-server`, then scan again. To enter an endpoint by hand, use Add in the Provider row on the Chat or Coding agent page.
          </p>
        )}
        {found.map((server) => {
          const already = addedUrls.has(server.baseUrl.replace(/\/$/, ""));
          return (
            <div
              key={server.key}
              className="flex items-center justify-between gap-2 bg-[var(--surface-2)] border border-[var(--border)] rounded-lg px-2.5 py-2"
            >
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[var(--text-primary)]">
                  {server.name}
                  <span className="ml-1.5 font-mono font-normal text-[var(--text-tertiary)] break-all">{server.baseUrl}</span>
                </p>
                <p className="text-2xs text-[var(--text-tertiary)] truncate">
                  {server.models.length > 0 ? server.models.join(", ") : "reachable — no models listed yet"}
                </p>
              </div>
              <button
                onClick={() => handleAdd(server)}
                disabled={already}
                className="shrink-0 px-2.5 py-1 text-xs rounded-md border border-[var(--accent)] text-[var(--accent)] hover:bg-[var(--accent-dim)] transition-colors cursor-pointer disabled:opacity-40"
              >
                {already ? "Added" : "Add"}
              </button>
            </div>
          );
        })}
      </div>
    </SettingsRow>
  );
}
