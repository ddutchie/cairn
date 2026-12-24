"use client";

import { useEffect } from "react";
import type { SavedProvider } from "@/store/slices/ui";
import { SettingsRow } from "../shared";
import { ModelPicker } from "@/components/ui/model-picker";
import { useEndpointConfig, CreditsBadge } from "../endpoint-components";

/**
 * A standalone "Model" settings row for the currently-active provider, so the
 * model can be changed without opening the full Add/Edit form. Fetches the
 * provider's model list (cache-first, via the main-process IPC that resolves the
 * key ref) and writes the chosen model to THIS surface's config — the coding
 * agent and chat keep independent models on the same shared provider.
 */
export function ActiveModelRow({
  provider,
  model,
  onModelChange,
}: {
  provider: SavedProvider;
  model: string;
  onModelChange: (model: string) => void;
}) {
  const { availableModels, fetchModels, ensureModels, modelsLoading, testState, keyInfo } = useEndpointConfig();
  useEffect(() => {
    ensureModels(provider.baseUrl, provider.apiKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider.id]);

  return (
    <SettingsRow label="Model" description="Model for the active provider. Chat and the coding agent keep separate models on the same provider.">
      <div className="flex flex-col gap-1.5 items-end w-64">
        <ModelPicker
          value={model}
          options={availableModels}
          loading={modelsLoading}
          errored={testState === "error"}
          placeholder={provider.model || "gpt-5.6-luna"}
          size="md"
          align="end"
          className="w-full"
          onChange={onModelChange}
          onRefresh={() => fetchModels(provider.baseUrl, provider.apiKey)}
        />
        <CreditsBadge info={keyInfo} />
      </div>
    </SettingsRow>
  );
}
