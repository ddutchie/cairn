"use client";

import React, { useState } from "react";
import { Check, KeyRound, Plus } from "lucide-react";
import { useCairnStore } from "@/store";
import { Button } from "@/components/ui/button";
import { AIProviderModal } from "@/components/chat/AIProviderModal";
import { LocalServersCard } from "@/components/settings/ai/LocalServersCard";
import { localSearchAvailable } from "@/lib/local-search";
import { Shell, NavRow } from "./shared";
import { LocalSearchCard } from "./LocalSearchCard";

interface Props {
  /** Omitted when going back would create a second project. */
  onBack?: () => void;
  onNext: () => void;
  /** Told when "Let chat search your notes" changes. */
  onLocalSearchChange?: (enabled: boolean) => void;
}

/** The provider Chat uses right now, as "Name · model", or null when none is set. */
export function activeProviderLabel(config: {
  savedProviders?: { id: string; name: string; model: string }[];
  activeProviderId?: string | null;
  model?: string;
}): string | null {
  const active = config.savedProviders?.find((p) => p.id === config.activeProviderId);
  if (!active) return null;
  const model = (config.model || active.model).trim();
  return model ? `${active.name} · ${model}` : active.name;
}

/**
 * Onboarding: connect an AI provider for Chat and the coding agent. Reuses the
 * chat's "Add an AI provider" dialog (same form, community catalog and keychain
 * storage as Settings) and the Models page's local server detection, then offers
 * local search so chat can find and cite notes. Skippable; the chat keeps
 * prompting until a provider is set.
 */
export function StepAI({ onBack, onNext, onLocalSearchChange }: Props) {
  const label = useCairnStore((s) => activeProviderLabel(s.aiConfig));
  const [adding, setAdding] = useState(false);

  return (
    <Shell step="ai">
      <div className="w-full max-w-md bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6 flex flex-col gap-5">
        <div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)] mb-0.5">Connect an AI model</h2>
          <p className="text-xs text-[var(--text-tertiary)]">
            Chat, the editor&apos;s AI actions and the coding agent use a provider you choose. Your API key is kept in
            this computer&apos;s keychain.
          </p>
        </div>

        {label ? (
          <div className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)]">
            <span className="flex items-center gap-2 min-w-0">
              <Check size={13} className="shrink-0 text-[var(--success)]" />
              <span className="text-xs text-[var(--text-primary)] truncate">{label}</span>
            </span>
            <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
              Change
            </Button>
          </div>
        ) : (
          <Button variant="outline" size="md" onClick={() => setAdding(true)} className="self-start">
            <Plus size={13} /> Add a provider
          </Button>
        )}

        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium text-[var(--text-secondary)]">Or use a model on this computer</p>
          <LocalServersCard selectFor="both" />
        </div>

        {localSearchAvailable() && <LocalSearchCard onChange={onLocalSearchChange} />}

        <p className="flex items-start gap-2 text-2xs text-[var(--text-tertiary)] leading-relaxed">
          <KeyRound size={12} className="mt-0.5 shrink-0" />
          Add more providers later in Settings → Models. The coding agent can use a different one, chosen in Settings → Coding agent.
        </p>

        <NavRow onBack={onBack} onNext={onNext} nextLabel={label ? "Continue" : "Skip for now"} />
      </div>

      {adding && <AIProviderModal kind="both" onClose={() => setAdding(false)} />}
    </Shell>
  );
}
