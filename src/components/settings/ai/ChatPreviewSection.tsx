"use client";

import { useAgentPreviews } from "../tools/useAgentPreviews";
import { PromptPreview, SharedSectionsList, SurfaceToolsPanel, ToolsLegend } from "../tools/preview-components";
import { PromptPreviewPanel } from "../PromptPreviewPanel";

/**
 * Chat system prompt (assembled engine sections + skills) and the tools the chat
 * surface exposes. Same card style as the Coding Agents and MCP tabs.
 */
export function ChatPreviewSection() {
  const previews = useAgentPreviews();
  const { workspacePath, systemPrompt, sections, inventory, loading, error, reload } = previews;
  const chatTools = inventory?.chat ?? [];

  return (
    <PromptPreviewPanel
      title="Chat prompt and tools"
      description="What chat sends with every message: workspace SKILL.md files, the shared context sections, and its tools (none of which touch the filesystem)."
      workspacePath={workspacePath}
      error={error}
      loading={loading}
      reload={reload}
    >
      {systemPrompt !== null && (
        <div className="space-y-3">
          {sections && sections.length > 0 && (
            <SharedSectionsList sections={sections} toolsCount={chatTools.length} />
          )}
          <PromptPreview systemPrompt={systemPrompt} />
          {/* Skills are a coding-agent capability — chat neither resolves the
              skill tool nor receives the catalog. Listed on Coding Agents. */}
          <p className="text-2xs text-[var(--text-tertiary)]">
            Workspace skills load on the coding agent only — see the Coding Agents tab.
          </p>
        </div>
      )}

      {inventory && (
        <div className="space-y-3">
          <SurfaceToolsPanel
            tools={chatTools}
            footnote="What chat asks before running is set by the approvals picker under the chat input. Filesystem tools (read/edit/bash) live on the coding agent."
          />
          <ToolsLegend />
        </div>
      )}
    </PromptPreviewPanel>
  );
}
