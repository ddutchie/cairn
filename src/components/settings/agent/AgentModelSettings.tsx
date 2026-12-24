"use client";

import { useState, useEffect } from "react";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { contextLimitForModel, modelInfoForModel } from "@/lib/models-dev";
import { OutputBudgetWarning } from "../OutputBudgetWarning";
import { effectiveOutputTokens } from "../../../../shared/models/model-catalog";
import { SettingsGroup, SettingsRow, StepperSettingsRow } from "../shared";
import { ProviderManager } from "../ProviderManager";
import { runtimeClient } from "@/lib/ipc/runtime";

/** The Cairn coding agent's endpoint, sampling knobs, sandbox and capture settings. */
export function AgentModelSettings() {
  const { agentConfig, setAgentConfig } = useCairnStore(useShallow((s) => ({
    agentConfig:    s.agentConfig,
    setAgentConfig: s.setAgentConfig,
  })));

  // Whether the sandbox is really confining commands here (it can be on in settings yet unable to start).
  const [sandboxNote, setSandboxNote] = useState("");
  useEffect(() => {
    void runtimeClient.sandboxStatus().then((st) => {
      if (st && agentConfig.sandbox !== "off" && !st.active) setSandboxNote(st.supported ? `Currently unavailable: ${st.reason}. Shell commands will ask before running.` : `${st.reason}; commands run unconfined.`);
      else setSandboxNote("");
    }).catch(() => { setSandboxNote(""); });
  }, [agentConfig.sandbox]);

  // Connection fields (baseUrl/apiKey/model) are managed by the ProviderManager
  // switcher below; here we only need `model` (context lookup) + behavioural fields.
  // No auto-approve toggle: coding sessions follow engine — the per-session
  // permission preset (workspace-write / danger-full-access, picked in the
  // session header) is the guard, and only sandbox escalations ask.
  const { model: modelAgent, maxSteps: maxStepsAgent, temperature: temperatureAgent, contextLimit: contextLimitAgent } = agentConfig;

  function updateAgent(patch: Partial<typeof agentConfig>) {
    setAgentConfig(patch);
  }

  // Look up the agent model's context window from models.dev (cached). When Auto
  // is enabled, the detected value is applied to contextLimit automatically as
  // the model changes; a manual value or preset turns Auto off. Cloud only.
  const contextAutoAgent = agentConfig.contextAuto ?? true;
  const [detectedContextAgent, setDetectedContextAgent] = useState<number | null>(null);
  const [autoStateAgent, setAutoStateAgent] = useState<"idle" | "loading" | "detected" | "not_found">("idle");
  useEffect(() => {
    let cancelled = false;
    const mid = (modelAgent ?? "").trim();
    if (!mid) { setDetectedContextAgent(null); setAutoStateAgent("idle"); return; } // eslint-disable-line react-hooks/set-state-in-effect
    setAutoStateAgent("loading");
    contextLimitForModel(mid, 0).then((n) => {
      if (cancelled) return;
      const found = n > 0 ? n : null;
      setDetectedContextAgent(found);
      setAutoStateAgent(found ? "detected" : "not_found");
      // Auto-apply when Auto mode is on. Read the LATEST config from the store to
      // avoid stale-closure races when switching models quickly.
      if (found) {
        const cur = useCairnStore.getState().agentConfig;
        if ((cur.contextAuto ?? true) && cur.contextLimit !== found) {
          setAgentConfig({ contextLimit: found });
        }
      }
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelAgent, contextAutoAgent]);

  // Max output tokens — Auto (default) sends a generous 32K cap (bounded by the
  // model's advertised limit.output) so the model finishes naturally; a manual
  // value is a deliberate cost/latency ceiling. Same rationale as AI Chat.
  const maxOutputAutoAgent = agentConfig.maxOutputAuto ?? true;
  const [advertisedMaxOutputAgent, setAdvertisedMaxOutputAgent] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    const mid = (modelAgent ?? "").trim();
    if (!mid) { setAdvertisedMaxOutputAgent(null); return; } // eslint-disable-line react-hooks/set-state-in-effect
    modelInfoForModel(mid).then((info) => {
      if (cancelled) return;
      setAdvertisedMaxOutputAgent(info?.maxOutput ?? null);
    });
    return () => { cancelled = true; };
  }, [modelAgent]);

  // Whether the agent model supports temperature control (models.dev `temperature`).
  // false = vendor manages sampling internally; nothing is sent.
  const [temperatureCapabilityAgent, setTemperatureCapabilityAgent] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    const mid = (modelAgent ?? "").trim();
    if (!mid) { setTemperatureCapabilityAgent(null); return; } // eslint-disable-line react-hooks/set-state-in-effect
    modelInfoForModel(mid).then((info) => {
      if (cancelled) return;
      setTemperatureCapabilityAgent(info?.temperature ?? null);
    });
    return () => { cancelled = true; };
  }, [modelAgent]);

  return (
    <SettingsGroup
      title="Cairn coding agent"
      description="Needs a capable model with function calling. Add providers on the Models page."
    >

      {/* Saved providers switcher (base URL, key, model all live in the form) */}
      <ProviderManager kind="agent" />

      {/* Max steps */}
      <StepperSettingsRow
        label="Max steps"
        description="Tool-call rounds the agent can take per message. Use ∞ for complex multi-file tasks — but watch API costs."
        value={maxStepsAgent ?? 30}
        onChange={(v) => updateAgent({ maxSteps: v })}
        presets={[10, 20, 30, 50, 1000]}
        min={1}
        max={1000}
        formatPreset={(n) => (n === 1000 ? "∞" : String(n))}
      />

      {/* Temperature */}
      <StepperSettingsRow
        label="Temperature"
        description={
          temperatureAgent == null
            ? temperatureCapabilityAgent === false
              ? `None: no temperature is sent for "${modelAgent}" — models.dev reports it doesn't support temperature control. Plan mode always uses 0.1 regardless of this setting.`
              : `None: no temperature is sent, so "${modelAgent}" uses its own default. Plan mode always uses 0.1 regardless of this setting. Set a value to override for models that support it.`
            : temperatureCapabilityAgent === false
              ? `"${modelAgent}" doesn't support temperature control (per models.dev) — this value is ignored and nothing is sent. Plan mode always uses 0.1 regardless of this setting.`
              : `Sampling temperature for the agent (0–1). Lower = more deterministic. Plan mode always uses 0.1 regardless of this setting. Tap None to omit the parameter and let the model use its own default.`
        }
        value={temperatureAgent ?? 0.3}
        onChange={(v) => updateAgent({ temperature: v })}
        presets={[0.1, 0.3, 0.5, 0.7, 1.0]}
        min={0}
        max={1}
        step={0.05}
        autoActive={temperatureAgent == null}
        onAuto={() => updateAgent({ temperature: undefined })}
        autoLabel="None"
        autoTooltip="No temperature is sent; the model uses its own default."
        autoSuppressesValue
        suppressedPlaceholder="None"
      />

      {/* Context window */}
      <StepperSettingsRow
        label="Context window"
        description={
          contextAutoAgent && autoStateAgent === "detected" && detectedContextAgent
            ? `Auto: using ${detectedContextAgent.toLocaleString()} tokens detected from models.dev for "${modelAgent}". Set a value to override. Displays the context usage ring — does not truncate API calls.`
            : contextAutoAgent && autoStateAgent === "not_found"
              ? `"${modelAgent}" isn't in the models.dev catalog, so Auto can't detect its size. Set the context size manually.`
              : autoStateAgent === "detected" && detectedContextAgent
                ? `Manual override. models.dev reports ${detectedContextAgent.toLocaleString()} tokens for "${modelAgent}" — tap Auto to use it.`
                : "Token limit of your model. Used to display the context usage ring in the coding agent — does not truncate or limit API calls. Tap Auto to detect it from models.dev."
        }
        value={contextLimitAgent ?? 128000}
        onChange={(v) => updateAgent({ contextLimit: v, contextAuto: false })}
        presets={[8000, 32000, 128000, 200000]}
        min={1000}
        max={2000000}
        step={1000}
        inputWidth="w-28"
        formatPreset={(n) => (n >= 1000 ? `${n / 1000}k` : String(n))}
        autoValue={detectedContextAgent ?? undefined}
        autoState={contextAutoAgent ? autoStateAgent : "idle"}
        autoActive={contextAutoAgent}
        onAuto={() =>
          updateAgent({
            contextAuto: true,
            contextLimit: detectedContextAgent ?? contextLimitAgent ?? 128000,
          })
        }
      />

      {/* Max output tokens — Auto (default) sends a bounded 32K cap (clamped to
          the model's limit.output) so the model finishes naturally; a manual
          value is a deliberate cost/latency ceiling. */}
      <StepperSettingsRow
        label="Max output tokens"
        description={
          maxOutputAutoAgent
            ? advertisedMaxOutputAgent
              ? `Auto: up to 32K, clamped to "${modelAgent}"'s ${advertisedMaxOutputAgent.toLocaleString()} output tokens (models.dev) and to a quarter of your context window. The model finishes on its own unless its limit is lower. Recommended, especially for reasoning models. Set a value only to cap cost.`
              : "Auto: up to 32K, limited to a quarter of your context window (and the model's output limit when models.dev knows it). Recommended, especially for reasoning models, which need room to think before acting. Set a value only to cap cost per turn."
            : advertisedMaxOutputAgent
              ? `Manual cap per turn. Reasoning models count their thinking against this, so too low a value can stall them before they act. "${modelAgent}" supports up to ${advertisedMaxOutputAgent.toLocaleString()} tokens (models.dev). Tap Auto for the bounded 32K cap.`
              : "Manual cap on output tokens per turn. Reasoning models count their thinking against this, so too low a value can stall them. Tap Auto for the bounded 32K cap."
        }
        value={agentConfig.maxOutputTokens ?? 8192}
        onChange={(v) => updateAgent({ maxOutputTokens: v, maxOutputAuto: false })}
        presets={[4096, 8192, 16384, 32768, 65536]}
        min={256}
        max={advertisedMaxOutputAgent ?? 384000}
        step={256}
        inputWidth="w-28"
        formatPreset={(n) => (n >= 1000 ? `${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}k` : String(n))}
        autoState={maxOutputAutoAgent ? "detected" : "idle"}
        autoActive={maxOutputAutoAgent}
        autoSuppressesValue
        suppressedPlaceholder="Auto"
        onAuto={() => updateAgent({ maxOutputAuto: true })}
      />
      <OutputBudgetWarning
        contextWindow={contextLimitAgent ?? 128000}
        outputTokens={effectiveOutputTokens({
          auto: maxOutputAutoAgent,
          manual: agentConfig.maxOutputTokens,
          modelMaxOutput: advertisedMaxOutputAgent,
          contextWindow: contextLimitAgent ?? 128000,
        })}
      />

      {/* Session reminders (opt-in) */}
      <SettingsRow
        label="Session reminders"
        description="Let the agent set session-local reminders (schedule_create / schedule_list / schedule_cancel) with an alarm pill in the chat header. Off by default; takes effect after an app restart. This is not Cairn's background heartbeat."
      >
        <input
          id="scheduleEnabled"
          type="checkbox"
          checked={agentConfig.scheduleEnabled ?? false}
          onChange={(e) => updateAgent({ scheduleEnabled: e.target.checked })}
          className="w-4 h-4 rounded border-[var(--border)] bg-[var(--surface-2)] text-[var(--accent)] accent-[var(--accent)] cursor-pointer"
        />
      </SettingsRow>

      {/* Shell sandbox */}
      <SettingsRow
        label="Sandbox shell commands"
        description={`Confine the agent's shell commands to writing inside the working directory and temp folders (macOS seatbelt, Linux bubblewrap; not available on Windows). The agent can ask to run a command outside it; you are asked every time. Applies to new sessions.${sandboxNote ? ` ${sandboxNote}` : ""}`}
      >
        <input
          id="sandboxEnabled"
          type="checkbox"
          checked={(agentConfig.sandbox ?? "workspace-write") === "workspace-write"}
          onChange={(e) => updateAgent({ sandbox: e.target.checked ? "workspace-write" : "off" })}
          className="w-4 h-4 rounded border-[var(--border)] bg-[var(--surface-2)] text-[var(--accent)] accent-[var(--accent)] cursor-pointer"
        />
      </SettingsRow>

      {/* Request capture (debugging) */}
      <SettingsRow
        label="Save model requests"
        description="Save each request sent to the model (system prompt, tool definitions, messages) as a JSON file in the session's folder, to see what fills the context. The newest 25 per session are kept; the API key is never included. Open the latest from the context ring with Show last request. Applies from the next request."
      >
        <input
          id="captureRequests"
          type="checkbox"
          checked={agentConfig.captureRequests ?? false}
          onChange={(e) => updateAgent({ captureRequests: e.target.checked })}
          className="w-4 h-4 rounded border-[var(--border)] bg-[var(--surface-2)] text-[var(--accent)] accent-[var(--accent)] cursor-pointer"
        />
      </SettingsRow>
    </SettingsGroup>
  );
}
