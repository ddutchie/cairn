"use client";

import { useState, useEffect } from "react";
import { Plus, Trash2, Star } from "lucide-react";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import type { CodingAgent } from "@/store/slices/coding-agents";
import { Tooltip } from "@/components/ui/tooltip";
import { AgentForm } from "./agent/AgentForm";
import { AgentModelSettings } from "./agent/AgentModelSettings";
import { CodingPreviewSection } from "./agent/CodingPreviewSection";

// ── AgentSettings ─────────────────────────────────────────────────────────────

/** The Coding agent settings tab: the Cairn agent's model settings, the external CLI list and the prompt preview. */
export function AgentSettings() {
  const { agents, fetchAgents, saveAgent, deleteAgent, setDefaultAgent } = useCairnStore(useShallow((s) => ({
    agents:          s.agents,
    fetchAgents:     s.fetchAgents,
    saveAgent:       s.saveAgent,
    deleteAgent:     s.deleteAgent,
    setDefaultAgent: s.setDefaultAgent,
  })));

  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  useEffect(() => { fetchAgents(); }, [fetchAgents]);

  async function handleSaveAgent(agent: Omit<CodingAgent, "createdAt" | "updatedAt">) {
    await saveAgent(agent);
    setAdding(false);
    setEditingId(null);
  }

  return (
    <div className="space-y-8">
      <AgentModelSettings />

      {/* Agent list */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-medium text-[var(--text-tertiary)]">
            External coding CLIs
          </h3>
          {!adding && (
            <Button variant="ghost" size="sm" onClick={() => setAdding(true)}>
              <Plus size={12} />
              Add CLI
            </Button>
          )}
        </div>

        {adding && (
          <AgentForm
            onSave={handleSaveAgent}
            onCancel={() => setAdding(false)}
          />
        )}

        {agents.length === 0 && !adding && (
          <EmptyState
            title="No external agents configured yet"
            description='Choose "Add CLI" to register one.'
          />
        )}

        {agents.map((agent) =>
          editingId === agent.id ? (
            <AgentForm
              key={agent.id}
              initial={agent}
              onSave={handleSaveAgent}
              onCancel={() => setEditingId(null)}
            />
          ) : (
            <div
              key={agent.id}
              className="flex items-center gap-3 rounded-lg border border-[var(--border)] px-4 py-3 bg-[var(--surface)]"
            >
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-[var(--text-primary)]">{agent.name}</span>
                  {agent.isDefault && (
                    <Badge size="xs" color="var(--accent)">
                      default
                    </Badge>
                  )}
                </div>
                <span className="text-xs font-mono text-[var(--text-tertiary)] truncate block">
                  {agent.binaryPath}{agent.args ? ` ${agent.args}` : ""}
                </span>
              </div>
              <div className="flex items-center gap-1 flex-shrink-0">
                {!agent.isDefault && (
                  <Tooltip content="Set as default">
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => setDefaultAgent(agent.id)}
                      className="text-[var(--text-tertiary)] hover:text-[var(--accent)]"
                    >
                      <Star size={11} />
                    </Button>
                  </Tooltip>
                )}
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => setEditingId(agent.id)}
                  className="text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
                >
                  Edit
                </Button>
                <Button
                  variant="danger"
                  size="xs"
                  onClick={() => deleteAgent(agent.id)}
                >
                  <Trash2 size={11} />
                </Button>
              </div>
            </div>
          )
        )}
      </div>

      {/* Coding prompt & tools preview */}
      <CodingPreviewSection />
    </div>
  );
}
