"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Toggle } from "@/components/ui/form-row";
import { PackRow } from "@/components/settings/VoiceSettings";
import { voiceClient } from "@/lib/ipc/voice";
import { errorMessage } from "@/lib/ipc/client";
import { updateVoiceSettings, useVoiceSettings } from "@/lib/voice/settings";
import type { VoicePackStatus } from "../../../shared/voice/types";
import { Shell, NavRow } from "./shared";

interface Props {
  onBack?: () => void;
  onNext: () => void;
}

/**
 * Onboarding: turn on voice mode. Off by default, and nothing downloads until
 * the user presses Download on a model, which shows its size first. The
 * switch and download rows are the ones in Settings → Voice; downloads run in
 * the main process, so they carry on after the wizard moves on.
 */
export function StepVoice({ onBack, onNext }: Props) {
  const settings = useVoiceSettings();
  const [packs, setPacks] = useState<VoicePackStatus[]>([]);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    if (!voiceClient.isAvailable()) return;
    voiceClient.status().then((s) => { setPacks(s.packs); setError(null); }, (e) => setError(errorMessage(e)));
  }, []);

  useEffect(() => {
    refresh();
    return voiceClient.onDownloadProgress((p) => {
      setPacks((prev) => prev.map((x) => (x.id === p.pack ? { ...x, state: p.state, progress: p.progress, error: p.error } : x)));
    });
  }, [refresh]);

  const listeningReady = packs.find((p) => p.id === "listening")?.state === "ready";

  return (
    <Shell step="voice">
      <div className="w-full max-w-md bg-[var(--surface)] border border-[var(--border)] rounded-xl p-6 flex flex-col gap-5">
        <div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)] mb-0.5">Talk to Cairn</h2>
          <p className="text-xs text-[var(--text-tertiary)]">
            Voice mode lets you speak to the chat and hear the answer. It&apos;s optional, and you can turn it on later
            in Settings → Voice.
          </p>
        </div>

        <div className="flex items-start justify-between gap-4 px-4 py-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]">
          <div className="flex flex-col gap-0.5 min-w-0">
            <p className="text-xs font-medium text-[var(--text-primary)]">Turn on voice mode</p>
            <p className="text-2xs text-[var(--text-tertiary)] leading-relaxed">
              Adds voice controls above the chat box and a read aloud button on replies.
            </p>
          </div>
          <Toggle
            checked={settings.enabled}
            onChange={(enabled) => updateVoiceSettings({ enabled })}
            label="Turn on voice mode"
          />
        </div>

        {settings.enabled && (
          <div className="flex flex-col gap-1">
            <p className="text-xs font-medium text-[var(--text-secondary)]">Voice models</p>
            {packs.map((pack) => <PackRow key={pack.id} pack={pack} onChange={refresh} />)}
            {error && <p className="text-xs text-[var(--danger)]">{error}</p>}
            <p className="text-2xs text-[var(--text-tertiary)] leading-relaxed">
              {listeningReady
                ? "Downloads carry on in the background if you continue."
                : "Talking to Cairn needs the listening model. Without the natural voice, replies use your system voice. Downloads carry on in the background if you continue."}
            </p>
          </div>
        )}

        <p className="flex items-start gap-2 text-2xs text-[var(--text-tertiary)] leading-relaxed">
          <ShieldCheck size={12} className="mt-0.5 shrink-0 text-[var(--accent)]" />
          Listening and the voice run on this computer. Only the words you say go to your AI provider, as a chat message.
        </p>

        <NavRow onBack={onBack} onNext={onNext} nextLabel={settings.enabled ? "Continue" : "Skip for now"} />
      </div>
    </Shell>
  );
}
