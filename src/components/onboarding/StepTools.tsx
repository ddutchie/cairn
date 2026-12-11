"use client";

import React, { useEffect, useState } from "react";
import { Download, Globe, Server } from "lucide-react";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { Button } from "@/components/ui/button";
import { Toggle } from "@/components/ui/form-row";
import { BrowseCommunityModal } from "@/components/settings/tools/BrowseCommunityModal";
import { Shell, NavRow } from "./shared";

interface Props {
  onBack?: () => void;
  onNext: () => void;
}

/**
 * Onboarding: connect tools the AI can use. Opens the same Browse community
 * installer as Settings → Tools (keys it asks for go to the keychain there),
 * then lists what's installed with the same on/off switch. Community installs
 * arrive switched off, so turning one on here is the review step.
 */
export function StepTools({ onBack, onNext }: Props) {
  const { activeWorkspaceId, mcpServers, customServices, fetchTools, saveMcpServer, saveCustomService } = useCairnStore(
    useShallow((s) => ({
      activeWorkspaceId: s.activeWorkspaceId,
      mcpServers: s.mcpServers,
      customServices: s.customServices,
      fetchTools: s.fetchTools,
      saveMcpServer: s.saveMcpServer,
      saveCustomService: s.saveCustomService,
    }))
  );
  const [browseOpen, setBrowseOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (activeWorkspaceId) void fetchTools(activeWorkspaceId);
  }, [activeWorkspaceId, fetchTools]);

  const onToggleError = (e: unknown) => setError(e instanceof Error ? e.message : "Couldn't update that connection.");
  const rows = [
    ...mcpServers.map((s) => ({
      key: `mcp:${s.id}`,
      name: s.name,
      icon: <Server size={13} />,
      enabled: s.enabled,
      toggle: (v: boolean) => { void saveMcpServer({ ...s, enabled: v }).catch(onToggleError); },
    })),
    ...customServices.map((s) => ({
      key: `svc:${s.id}`,
      name: s.name,
      icon: <Globe size={13} />,
      enabled: s.enabled,
      toggle: (v: boolean) => { void saveCustomService({ ...s, enabled: v }).catch(onToggleError); },
    })),
  ];
  const anyOn = rows.some((r) => r.enabled);

  return (
    <Shell step="tools">
      <div className="w-full max-w-md bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6 flex flex-col gap-5">
        <div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)] mb-0.5">Connect your tools</h2>
          <p className="text-xs text-[var(--text-tertiary)]">
            Give the AI access to apps like GitHub, Linear or Notion through MCP servers and connectors.
          </p>
        </div>

        <Button size="sm" variant="outline" onClick={() => setBrowseOpen(true)} disabled={!activeWorkspaceId} className="self-start">
          <Download size={12} /> Browse connectors
        </Button>

        {rows.length > 0 && (
          <div className="flex flex-col" aria-label="Connections">
            {rows.map((r) => (
              <div key={r.key} className="flex items-center justify-between gap-3 py-2 border-b border-[var(--border-subtle)] last:border-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="text-[var(--text-tertiary)] shrink-0">{r.icon}</span>
                  <p className="text-xs font-medium text-[var(--text-primary)] truncate">{r.name}</p>
                </div>
                <Toggle checked={r.enabled} onChange={() => r.toggle(!r.enabled)} label={`Use ${r.name}`} />
              </div>
            ))}
          </div>
        )}

        {error && <p className="text-xs text-[var(--danger)]">{error}</p>}

        <p className="text-xs text-[var(--text-tertiary)]">
          New connections start switched off, so turn on the ones you want. Add your own server, or attach one to a
          project, from Settings → Tools.
        </p>

        <NavRow onBack={onBack} onNext={onNext} nextLabel={anyOn ? "Continue" : "Skip for now"} />
      </div>

      {browseOpen && (
        <BrowseCommunityModal
          onClose={() => {
            setBrowseOpen(false);
            if (activeWorkspaceId) void fetchTools(activeWorkspaceId);
          }}
        />
      )}
    </Shell>
  );
}
