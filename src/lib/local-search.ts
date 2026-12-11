/**
 * Turning local search (on-device embeddings) on in one step: save the setting,
 * download the model if it isn't there yet, then index the workspace's notes.
 * Settings → Embeddings has the same pieces as separate controls; onboarding
 * uses this so one switch leaves search working.
 *
 * Downloads and indexing run in the main process, so they carry on if the
 * caller goes away; `onPhase` only reports progress.
 */
import { embeddingsClient, runtimeClient } from "@/lib/ipc/runtime";
import { hasElectron } from "@/lib/ipc/client";
import type { EmbeddingModelManifestEntry } from "../../shared/types/embeddings";

export const DEFAULT_SEARCH_MODEL_ID = "Xenova/bge-small-en-v1.5";

export type LocalSearchPhase =
  | { kind: "off" }
  | { kind: "downloading"; percent: number }
  | { kind: "indexing" }
  | { kind: "ready" }
  | { kind: "error"; message: string };

/** Whether this build can run local search (the web build can't). */
export function localSearchAvailable(): boolean {
  return hasElectron("embeddings") && hasElectron("runtime");
}

/** The saved switch and the model it uses. */
export async function readLocalSearch(): Promise<{ enabled: boolean; modelId: string }> {
  const s = await embeddingsClient.getSettings().catch(() => null);
  return { enabled: !!s?.enabled, modelId: s?.modelId || DEFAULT_SEARCH_MODEL_ID };
}

/** The model local search would download, for showing its size before the switch is used. */
export async function localSearchModel(modelId: string): Promise<EmbeddingModelManifestEntry | null> {
  const res = await runtimeClient.embeddings.models().catch(() => null);
  const models = (res?.models ?? []) as unknown as EmbeddingModelManifestEntry[];
  return models.find((m) => m.id === modelId) ?? null;
}

export async function turnOffLocalSearch(modelId: string): Promise<void> {
  await embeddingsClient.saveSettings({ enabled: false, modelId });
}

/**
 * Turn local search on: save the switch, download the model when it isn't
 * installed, then index every note in `workspaceId` (when there is one; notes
 * saved later index themselves).
 */
export async function turnOnLocalSearch(
  workspaceId: string | null,
  modelId: string,
  onPhase: (phase: LocalSearchPhase) => void,
): Promise<void> {
  try {
    await embeddingsClient.saveSettings({ enabled: true, modelId });
    await runtimeClient.embeddings.ensureStarted();
    const model = await localSearchModel(modelId);
    if (model?.status !== "installed") {
      onPhase({ kind: "downloading", percent: 0 });
      const off = runtimeClient.embeddings.onProgress((ev) => {
        if (ev.modelId === modelId && typeof ev.progress === "number") {
          onPhase({ kind: "downloading", percent: Math.round(ev.progress) });
        }
      });
      try {
        await runtimeClient.embeddings.install(modelId);
      } finally {
        off();
      }
    }
    if (!workspaceId) return onPhase({ kind: "ready" });
    onPhase({ kind: "indexing" });
    await embeddingsClient.reindex(workspaceId, undefined, modelId);
    onPhase({ kind: "ready" });
  } catch (err) {
    onPhase({ kind: "error", message: err instanceof Error ? err.message : String(err) });
  }
}
