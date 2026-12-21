"use client";

import { useState } from "react";
import { BookOpen } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAgentPreviews } from "../tools/useAgentPreviews";
import { PromptPreview, SharedSectionsList, SurfaceToolsPanel, ToolsLegend } from "../tools/preview-components";
import { PromptPreviewPanel } from "../PromptPreviewPanel";

/**
 * Coding-agent prompt (board-tracking workflow) and the tools the coding
 * surfaces expose. Chat lives on the Chat tab, MCP on the MCP tab — this
 * section shows coding + automation-dev only, in the same card style.
 */
export function CodingPreviewSection() {
  const previews = useAgentPreviews();
  const { workspacePath, codingPrompt, inventory, sections, skillNames, loading, error, reload } = previews;
  const [activeSurface, setActiveSurface] = useState<"coding" | "automation-dev">("coding");

  const codingTools = inventory?.coding ?? [];
  const automationDevTools = inventory?.["automation-dev"] ?? [];
  const shownTools = activeSurface === "coding" ? codingTools : automationDevTools;

  return (
    <PromptPreviewPanel
      title="Coding prompt and tools"
      description="The coding prompt carries Cairn's workflow (board tracking, PRD checklists, session summaries). Below are the tools the coding surfaces expose."
      workspacePath={workspacePath}
      error={error}
      loading={loading}
      reload={reload}
    >
      {codingPrompt !== null ? (
        <div className="space-y-3">
          {/* Same shared global assembly as the Chat tab — only the identity
              section below (the coding prompt) differs per surface. */}
          {sections && sections.length > 0 && (
            <SharedSectionsList sections={sections} skillsCount={skillNames.length} toolsCount={codingTools.length} />
          )}
          <PromptPreview systemPrompt={codingPrompt} />
          {/* Workspace skills load on the coding agent (chat neither resolves
              the skill tool nor receives the catalog). */}
          {skillNames.length > 0 && (
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
              <div className="flex items-center gap-2 px-3.5 py-2.5 border-b border-[var(--border)] bg-[var(--surface-2)]">
                <BookOpen size={12} className="text-[var(--text-tertiary)]" />
                <span className="text-xs font-medium text-[var(--text-secondary)]">Skills ({skillNames.length})</span>
              </div>
              <div className="p-2 space-y-1">
                {skillNames.map((sk) => (
                  <div key={sk.name} className="px-2 py-1.5 rounded hover:bg-[var(--surface-2)]">
                    <div className="text-xs font-mono text-[var(--accent)]">{sk.name}</div>
                    <div className="text-xs text-[var(--text-tertiary)]">{sk.description}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        !loading && (
          <p className="text-xs text-[var(--text-tertiary)] py-4 text-center border border-dashed border-[var(--border)] rounded-lg">
            Coding prompt unavailable — refresh to retry.
          </p>
        )
      )}

      {/* Surface tabs: coding vs automation-dev (file-tools only) */}
      {inventory && (
        <div className="space-y-3">
          <div className="flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-0.5 w-fit">
            {(["coding", "automation-dev"] as const).map((surface) => (
              <button
                key={surface}
                type="button"
                onClick={() => setActiveSurface(surface)}
                className={cn(
                  "px-2 py-0.5 text-xs rounded",
                  activeSurface === surface
                    ? "bg-[var(--surface)] text-[var(--text-primary)] font-medium"
                    : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                )}
              >
                {surface === "coding" ? `Coding (${codingTools.length})` : `Automation-dev (${automationDevTools.length})`}
              </button>
            ))}
          </div>
          <SurfaceToolsPanel
            tools={shownTools}
            footnote={
              activeSurface === "coding"
                ? "Filesystem, shell, and orchestration tools mount per coding turn — chat never sees them."
                : "Automation-dev authors scripts only: file tools, no shell, no Cairn data tools."
            }
          />
          <ToolsLegend />
        </div>
      )}
    </PromptPreviewPanel>
  );
}
