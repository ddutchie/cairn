"use client";

import React from "react";
import { Lock } from "lucide-react";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { Toggle } from "@/components/ui/form-row";
import { VIEW_OPTIONS } from "@/components/settings/ViewVisibilitySettings";
import { Shell, NavRow } from "./shared";

interface Props {
  onBack?: () => void;
  onNext: () => void;
}

/**
 * Onboarding: choose which views show in the sidebar. The same switches as
 * Settings → Sidebar & views, writing the same hidden-views setting, so a
 * choice here is a choice there.
 */
export function StepPanels({ onBack, onNext }: Props) {
  const { hiddenViews, toggleViewVisibility } = useCairnStore(useShallow((s) => ({
    hiddenViews: s.hiddenViews,
    toggleViewVisibility: s.toggleViewVisibility,
  })));

  return (
    <Shell step="panels">
      <div className="w-full max-w-md bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6 flex flex-col gap-5">
        <div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)] mb-0.5">Choose your views</h2>
          <p className="text-xs text-[var(--text-tertiary)]">
            Turn off what you won&apos;t use to keep the sidebar short. You can change this any time in Settings →
            Sidebar & views.
          </p>
        </div>

        <div className="flex flex-col">
          <div className="flex items-center gap-2.5 py-2 border-b border-[var(--border-subtle)]">
            <Lock size={12} className="text-[var(--text-tertiary)]" />
            <p className="text-xs text-[var(--text-tertiary)]">Overview and Notes are always on.</p>
          </div>
          {VIEW_OPTIONS.map(({ view, label, description, icon }) => (
            <div key={view} className="flex items-center justify-between gap-3 py-2 border-b border-[var(--border-subtle)] last:border-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-[var(--text-tertiary)] shrink-0">{icon}</span>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[var(--text-primary)]">{label}</p>
                  <p className="text-xs text-[var(--text-tertiary)]">{description}</p>
                </div>
              </div>
              <Toggle checked={!hiddenViews.has(view)} onChange={() => toggleViewVisibility(view)} label={`Show ${label}`} />
            </div>
          ))}
        </div>

        <NavRow onBack={onBack} onNext={onNext} />
      </div>
    </Shell>
  );
}
