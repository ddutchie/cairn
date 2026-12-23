"use client";

import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { SettingsGroup, SettingsRow, Toggle } from "./shared";
import { ChatModelSettings } from "./ai/ChatModelSettings";
import { PersonalitySettings } from "./ai/PersonalitySettings";
import { ChatPreviewSection } from "./ai/ChatPreviewSection";

/** The AI settings tab: chat model, personality, the inline-AI switch and the prompt preview. */
export function AISettings() {
  const { aiConfig, setAIConfig } = useCairnStore(useShallow((s) => ({
    aiConfig:    s.aiConfig,
    setAIConfig: s.setAIConfig,
  })));

  return (
    <div className="space-y-8">
      <ChatModelSettings />

      <PersonalitySettings />

      {/* ── Inline AI ── */}
      <SettingsGroup
        title="Inline AI"
        description="AI actions inside the editor. To hide the Agent or Chat views, use Sidebar & views."
      >
        <SettingsRow
          label="Enable inline AI"
          description="Text actions, the PRD generator, task spawning and Idea Flow summaries."
        >
          <Toggle
            checked={aiConfig.aiEnabled ?? true}
            onChange={(v) => setAIConfig({ aiEnabled: v })}
            label="Enable inline AI"
          />
        </SettingsRow>
      </SettingsGroup>

      {/* ── Chat prompt & tools ── */}
      <ChatPreviewSection />
    </div>
  );
}
