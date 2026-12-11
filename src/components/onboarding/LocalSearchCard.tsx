"use client";

import React, { useEffect, useRef, useState } from "react";
import { Toggle } from "@/components/ui/form-row";
import { useCairnStore } from "@/store";
import { formatMegabytes } from "../../../shared/format/number";
import {
  DEFAULT_SEARCH_MODEL_ID,
  localSearchModel,
  readLocalSearch,
  turnOffLocalSearch,
  turnOnLocalSearch,
  type LocalSearchPhase,
} from "@/lib/local-search";

interface Props {
  /** Told when the switch changes, so the last step can say whether search is on. */
  onChange?: (enabled: boolean) => void;
}

/**
 * Onboarding: let chat search the user's notes by meaning. One switch saves the
 * setting, downloads the small search model (its size is shown first) and
 * indexes the workspace, all on this computer. Off by default, like Settings →
 * Embeddings, which has the finer controls.
 */
export function LocalSearchCard({ onChange }: Props) {
  const workspaceId = useCairnStore((s) => s.activeWorkspaceId);
  const [enabled, setEnabled] = useState(false);
  const [modelId, setModelId] = useState(DEFAULT_SEARCH_MODEL_ID);
  const [sizeBytes, setSizeBytes] = useState<number | null>(null);
  const [phase, setPhase] = useState<LocalSearchPhase>({ kind: "off" });
  // A late progress event from an earlier "on" must not overwrite "off".
  const run = useRef(0);

  useEffect(() => {
    let live = true;
    void (async () => {
      const saved = await readLocalSearch();
      const model = await localSearchModel(saved.modelId);
      if (!live) return;
      setModelId(saved.modelId);
      setEnabled(saved.enabled);
      setSizeBytes(model?.sizeBytes ?? null);
      if (saved.enabled) setPhase({ kind: "ready" });
    })();
    return () => { live = false; };
  }, []);

  function toggle(next: boolean) {
    const id = ++run.current;
    setEnabled(next);
    onChange?.(next);
    if (!next) {
      setPhase({ kind: "off" });
      void turnOffLocalSearch(modelId);
      return;
    }
    setPhase({ kind: "downloading", percent: 0 });
    void turnOnLocalSearch(workspaceId, modelId, (p) => { if (run.current === id) setPhase(p); });
  }

  const size = sizeBytes ? `a ${formatMegabytes(sizeBytes)} model` : "a small model";

  return (
    <div className="flex flex-col gap-2 px-4 py-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-0.5 min-w-0">
          <p className="text-xs font-medium text-[var(--text-primary)]">Let chat search your notes</p>
          <p className="text-2xs text-[var(--text-tertiary)] leading-relaxed">
            Chat finds notes by meaning, not only exact words, and links the passages it used. Downloads {size} once;
            your notes are indexed on this computer.
          </p>
        </div>
        <Toggle checked={enabled} onChange={toggle} label="Let chat search your notes" />
      </div>
      {enabled && <PhaseLine phase={phase} />}
    </div>
  );
}

function PhaseLine({ phase }: { phase: LocalSearchPhase }) {
  const text =
    phase.kind === "downloading" ? `Downloading the search model… ${phase.percent}%`
      : phase.kind === "indexing" ? "Indexing your notes…"
        : phase.kind === "ready" ? "Ready. Notes you write from now on are indexed as you save them."
          : phase.kind === "error" ? `Couldn't set up search: ${phase.message}. Try again in Settings → Embeddings.`
            : null;
  if (!text) return null;
  return (
    <p
      role="status"
      className={phase.kind === "error" ? "text-2xs text-[var(--danger)]" : "text-2xs text-[var(--text-secondary)]"}
    >
      {text}
      {(phase.kind === "downloading" || phase.kind === "indexing") && " This carries on if you continue."}
    </p>
  );
}
