"use client";

import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { useEffect, useState } from "react";
import { contextLimitForModel, modelInfoForModel } from "@/lib/models-dev";
import { OutputBudgetWarning } from "../OutputBudgetWarning";
import { effectiveOutputTokens, usesCompactChatTools } from "../../../../shared/models/model-catalog";
import { SettingsGroup, SettingsRow, Toggle, StepperSettingsRow } from "../shared";
import { ProviderManager } from "../ProviderManager";

/** Chat model settings: provider switcher, sampling knobs and context/output limits. */
export function ChatModelSettings() {
  const { aiConfig, setAIConfig } = useCairnStore(useShallow((s) => ({
    aiConfig:    s.aiConfig,
    setAIConfig: s.setAIConfig,
  })));

  // General config destructuring. Connection fields (baseUrl/apiKey/model) are
  // now managed entirely by the ProviderManager switcher below; here we only
  // need `model` (for the context lookup) and the behavioural fields.
  const { model } = aiConfig;

  function updateAIConfig(patch: Partial<typeof aiConfig>) {
    setAIConfig(patch);
  }

  // Look up the current model's context window from models.dev (cached). When
  // Auto is enabled, the detected value is applied to contextLimit automatically
  // as the model changes; the user can still override with a manual value or
  // preset (which turns Auto off). Best-effort — null when not in the catalog.
  const contextAuto = aiConfig.contextAuto ?? true;
  const [detectedContext, setDetectedContext] = useState<number | null>(null);
  const [autoState, setAutoState] = useState<"idle" | "loading" | "detected" | "not_found">("idle");
  useEffect(() => {
    let cancelled = false;
    const id = (model ?? "").trim();
    if (!id) { setDetectedContext(null); setAutoState("idle"); return; } // eslint-disable-line react-hooks/set-state-in-effect
    setAutoState("loading");
    contextLimitForModel(id, 0).then((n) => {
      if (cancelled) return;
      const found = n > 0 ? n : null;
      setDetectedContext(found);
      setAutoState(found ? "detected" : "not_found");
      // Auto-apply the detected value when Auto mode is on. Read the LATEST config
      // from the store (not the captured render value) to avoid stale-closure
      // races when switching models quickly, and only write when it differs.
      if (found) {
        const cur = useCairnStore.getState().aiConfig;
        if ((cur.contextAuto ?? true) && cur.contextLimit !== found) {
          setAIConfig({ contextLimit: found });
        }
      }
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, contextAuto]);

  // Max output tokens. Auto (default) sends a generous 32K cap (bounded by the
  // model's advertised limit.output) so the model finishes naturally without
  // hitting a tiny endpoint default; a manual value is a deliberate ceiling.
  // We surface the model's limit.output (when known) as guidance next to the field.
  const maxOutputAuto = aiConfig.maxOutputAuto ?? true;
  const [advertisedMaxOutput, setAdvertisedMaxOutput] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    const id = (model ?? "").trim();
    if (!id) { setAdvertisedMaxOutput(null); return; } // eslint-disable-line react-hooks/set-state-in-effect
    modelInfoForModel(id).then((info) => {
      if (cancelled) return;
      setAdvertisedMaxOutput(info?.maxOutput ?? null);
    });
    return () => { cancelled = true; };
  }, [model]);

  // Whether the selected model supports temperature control (models.dev
  // `temperature`). false = the vendor manages sampling internally, so a
  // client-forced value is ignored and nothing is sent. null/undefined = unknown.
  const [temperatureCapability, setTemperatureCapability] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    const id = (model ?? "").trim();
    if (!id) { setTemperatureCapability(null); return; } // eslint-disable-line react-hooks/set-state-in-effect
    modelInfoForModel(id).then((info) => {
      if (cancelled) return;
      setTemperatureCapability(info?.temperature ?? null);
    });
    return () => { cancelled = true; };
  }, [model]);

  // Shared Max-steps control — rendered after the provider blocks.
  const maxStepsRow = (
    <StepperSettingsRow
      label="Max steps"
      description="Tool-call rounds the chat can take per message. Increase for complex multi-tool tasks."
      value={aiConfig.maxSteps ?? 30}
      onChange={(v) => updateAIConfig({ maxSteps: v })}
      presets={[10, 20, 30, 50, 1000]}
      min={1}
      max={1000}
      formatPreset={(n) => (n === 1000 ? "∞" : String(n))}
    />
  );

  return (
    <SettingsGroup
      title="Chat model"
      description="Used by Chat, the editor's AI actions, the PRD writer and summaries. Add providers on the Models page."
    >
      <>
        <ProviderManager kind="ai" />

        {/* Max Steps — applies to all providers */}
        {maxStepsRow}

        {/* Temperature */}
        <StepperSettingsRow
          label="Temperature"
          description={
            aiConfig.temperature == null
              ? temperatureCapability === false
                ? `None: no temperature is sent for "${model}" — models.dev reports it doesn't support temperature control, so the model manages sampling itself.`
                : `None: no temperature is sent, so "${model}" uses its own default (e.g. GLM defaults to 1.0). Set a value to override for models that support it.`
              : temperatureCapability === false
                ? `"${model}" doesn't support temperature control (per models.dev) — this value is ignored and nothing is sent.`
                : `Sent to "${model}" when it supports temperature. Lower = more deterministic, higher = more creative. Tap None to omit the parameter and let the model use its own default.`
          }
          value={aiConfig.temperature ?? 0.3}
          onChange={(v) => updateAIConfig({ temperature: v })}
          presets={[0.1, 0.3, 0.5, 0.7, 1.0]}
          min={0}
          max={1}
          step={0.05}
          autoActive={aiConfig.temperature == null}
          onAuto={() => updateAIConfig({ temperature: undefined })}
          autoLabel="None"
          autoTooltip="No temperature is sent; the model uses its own default."
          autoSuppressesValue
          suppressedPlaceholder="None"
        />

        {/* Context window — auto-detected from models.dev, with manual override */}
        <StepperSettingsRow
          label="Context window"
          description={
            contextAuto && autoState === "detected" && detectedContext
              ? `Auto: using ${detectedContext.toLocaleString()} tokens detected from models.dev for "${model}". Set a value to override.`
              : contextAuto && autoState === "not_found"
                ? `"${model}" isn't in the models.dev catalog, so Auto can't detect its size. Set the context size manually.`
                : autoState === "detected" && detectedContext
                  ? `Manual override. models.dev reports ${detectedContext.toLocaleString()} tokens for "${model}" — tap Auto to use it.`
                  : "Token limit used to render the chat context ring. Tap Auto to detect it from models.dev, or set a value."
          }
          value={aiConfig.contextLimit ?? 128000}
          onChange={(v) => updateAIConfig({ contextLimit: v, contextAuto: false })}
          presets={[8000, 32000, 128000, 200000]}
          min={1000}
          max={2000000}
          step={1000}
          inputWidth="w-28"
          formatPreset={(n) => (n >= 1000 ? `${n / 1000}k` : String(n))}
          autoValue={detectedContext ?? undefined}
          autoState={contextAuto ? autoState : "idle"}
          autoActive={contextAuto}
          onAuto={() =>
            updateAIConfig({
              contextAuto: true,
              contextLimit: detectedContext ?? aiConfig.contextLimit ?? 128000,
            })
          }
        />

        {usesCompactChatTools(aiConfig.contextLimit ?? 128000) && (
          <p className="text-xs text-[var(--text-tertiary)]">
            With a context window this small, chat uses a shorter set of tools. It can find and edit notes and tasks and look up projects, but it can&apos;t change projects or people, or use idea flows or earlier conversations.
          </p>
        )}

        {/* Max output tokens — Auto (default) sends a bounded 32K cap (clamped to
            the model's limit.output) so the model finishes naturally; a
            manual value is a deliberate cost/latency ceiling. */}
        <StepperSettingsRow
          label="Max output tokens"
          description={
            maxOutputAuto
              ? advertisedMaxOutput
                ? `Auto: up to 32K, clamped to "${model}"'s ${advertisedMaxOutput.toLocaleString()} output tokens (per models.dev) and to a quarter of your context window. The model finishes on its own unless its limit is lower. Recommended, especially for reasoning models. Set a value only to cap cost.`
                : "Auto: up to 32K, limited to a quarter of your context window (and the model's output limit when models.dev knows it) so small local models keep room for the conversation. Recommended, especially for reasoning models, which need room to think before answering. Set a value only to cap cost per reply."
              : advertisedMaxOutput
                ? `Manual cap on a single reply. Reasoning models count their thinking against this, so too low a value can cut them off before they answer. "${model}" supports up to ${advertisedMaxOutput.toLocaleString()} tokens (models.dev). Tap Auto for the bounded 32K cap.`
                : "Manual cap on a single reply's length. Reasoning models count their thinking against this, so too low a value can cut them off before they answer. Tap Auto for the bounded 32K cap."
          }
          value={aiConfig.maxOutputTokens ?? 8192}
          onChange={(v) => updateAIConfig({ maxOutputTokens: v, maxOutputAuto: false })}
          presets={[4096, 8192, 16384, 32768, 65536]}
          min={256}
          max={advertisedMaxOutput ?? 384000}
          step={256}
          inputWidth="w-28"
          formatPreset={(n) => (n >= 1000 ? `${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}k` : String(n))}
          autoState={maxOutputAuto ? "detected" : "idle"}
          autoActive={maxOutputAuto}
          autoSuppressesValue
          suppressedPlaceholder="Auto"
          onAuto={() => updateAIConfig({ maxOutputAuto: true })}
        />
        <OutputBudgetWarning
          contextWindow={aiConfig.contextLimit ?? 128000}
          outputTokens={effectiveOutputTokens({
            auto: maxOutputAuto,
            manual: aiConfig.maxOutputTokens,
            modelMaxOutput: advertisedMaxOutput,
            contextWindow: aiConfig.contextLimit ?? 128000,
          })}
        />

        {/* Subagents — dispatch → research/write architecture. */}
        <SettingsRow
          label="Subagents"
          description="Route chat through a dispatcher that delegates research and writing to focused sub-agents. Cheaper on long, tool-heavy tasks; adds overhead on quick questions."
        >
          <Toggle
            checked={aiConfig.subagentsEnabled ?? false}
            onChange={(v) => updateAIConfig({ subagentsEnabled: v })}
            label="Enable subagents"
          />
        </SettingsRow>
      </>
    </SettingsGroup>
  );
}
