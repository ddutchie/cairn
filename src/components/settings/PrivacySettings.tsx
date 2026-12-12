"use client";

/**
 * Settings → AI → Privacy: whether Cairn asks before it first sends your notes
 * to a cloud provider (like the iPhone app does), which providers you've
 * allowed, and how to keep a note away from AI entirely (#no-ai).
 */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { BotOff, X } from "lucide-react";
import { useCairnStore } from "@/store";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { SettingsGroup, SettingsRow, Toggle } from "./shared";
import { aiClient } from "@/lib/ipc/ai";
import { hasElectron, reportIpcError } from "@/lib/ipc/client";
import { endpointHost, isLocalHost, NO_AI_TAG, type AiConsentState } from "../../../shared/agent/ai-privacy";

const NO_PROVIDERS: ReadonlyArray<{ id: string; name: string; baseUrl: string }> = [];

interface HostRow {
  host: string;
  /** Saved provider names that use this host. */
  names: string[];
  local: boolean;
  allowed: boolean;
}

/** Saved providers grouped by host, plus any allowed host no provider uses any more. */
export function privacyHostRows(
  providers: ReadonlyArray<{ name: string; baseUrl: string }>,
  state: AiConsentState,
): HostRow[] {
  const rows = new Map<string, HostRow>();
  for (const p of providers) {
    const host = endpointHost(p.baseUrl);
    if (!host) continue;
    const row = rows.get(host) ?? { host, names: [], local: isLocalHost(host), allowed: state.allowedHosts.includes(host) };
    if (p.name && !row.names.includes(p.name)) row.names.push(p.name);
    rows.set(host, row);
  }
  for (const host of state.allowedHosts) {
    if (!rows.has(host)) rows.set(host, { host, names: [], local: isLocalHost(host), allowed: true });
  }
  return [...rows.values()];
}

export function PrivacySettings() {
  const providers = useCairnStore((s) => s.aiConfig.savedProviders ?? NO_PROVIDERS);
  const [state, setState] = useState<AiConsentState | null>(null);
  const available = hasElectron("ai");

  useEffect(() => {
    if (!available) return;
    aiClient.privacyGet().then(setState).catch((e) => reportIpcError(e, "AI privacy"));
  }, [available]);

  const run = useCallback((p: Promise<AiConsentState>) => {
    p.then(setState).catch((e) => reportIpcError(e, "AI privacy"));
  }, []);

  const rows = useMemo(() => (state ? privacyHostRows(providers, state) : []), [providers, state]);

  return (
    <div className="space-y-10">
      <SettingsGroup
        title="Cloud providers"
        description="Cloud AI providers get the notes, tasks and messages a request needs. Local servers on this computer or network never leave it."
      >
        <SettingsRow
          label="Ask before sending notes"
          description="The first time Cairn would send your data to a new cloud provider, it asks you. Automations that run while you're away can only use providers you've allowed."
        >
          <Toggle
            checked={state?.askBeforeSending ?? true}
            disabled={!state}
            onChange={(on) => run(aiClient.privacySetAsk(on))}
          />
        </SettingsRow>
        <SettingsRow
          label="Allowed providers"
          description={rows.length === 0 ? "Add a provider on the Models page and it shows up here." : "Remove one and Cairn asks again next time."}
          controlClassName="min-w-0 @sm:self-auto @sm:max-w-[62%]"
        >
          <ul className="flex flex-col gap-1.5">
            {rows.map((row) => (
              <li key={row.host} className="flex items-center justify-end gap-2 text-xs">
                <span className="min-w-0 truncate text-[var(--text-secondary)]" title={row.host}>
                  {row.names.length > 0 ? `${row.names.join(", ")} (${row.host})` : row.host}
                </span>
                {row.local ? (
                  <span className="text-[var(--text-tertiary)]">On your network</span>
                ) : row.allowed ? (
                  <>
                    <span className="text-[var(--text-tertiary)]">Allowed</span>
                    <IconButton label={`Remove ${row.host}`} size="sm" onClick={() => run(aiClient.privacyRevokeHost(row.host))}>
                      <X size={12} />
                    </IconButton>
                  </>
                ) : (
                  <Button size="xs" variant="outline" onClick={() => run(aiClient.privacyAllowHost(row.host))}>
                    Allow
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title="Never send to AI" description="Keep a note away from every model, local ones included.">
        <SettingsRow
          label="Notes tagged #no-ai"
          description={`Use the AI-off button in a note's toolbar, or tag the note #${NO_AI_TAG}. Chat, the coding agent, text actions, automations, the Today brief and the MCP server for other agents all leave it out. Search on this computer still finds it. The mark applies from now on: chats that already read the note keep that text.`}
        >
          <BotOff size={16} className="text-[var(--text-tertiary)]" aria-hidden />
        </SettingsRow>
      </SettingsGroup>
    </div>
  );
}
