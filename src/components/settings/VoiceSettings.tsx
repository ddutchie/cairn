"use client";

/**
 * Settings → Voice: turn voice mode on, pick a voice, and download the models
 * it runs on (all on this machine; nothing is sent anywhere to speak or listen).
 */
import React, { useCallback, useEffect, useState } from "react";
import { Download, Play, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { IconButton } from "@/components/ui/icon-button";
import { SettingsGroup, SettingsRow, Toggle } from "./shared";
import { voiceClient } from "@/lib/ipc/voice";
import { errorMessage, reportIpcError } from "@/lib/ipc/client";
import { updateVoiceSettings, useVoiceSettings, type VoiceEngine } from "@/lib/voice/settings";
import { readAloud } from "@/lib/voice/read-aloud";
import { DEFAULT_KOKORO_VOICE, KOKORO_SAMPLE_TEXT, KOKORO_VOICES, kokoroVoiceName } from "../../../shared/voice/kokoro";
import { DEFAULT_NATURAL_VOICE, NATURAL_VOICES } from "../../../shared/voice/phonon";
import type { VoiceMode } from "../../../shared/voice/session-machine";
import type { NaturalVoiceEngine, VoicePackStatus } from "../../../shared/voice/types";

function packText(pack: VoicePackStatus): { label: string; description: string } {
  if (pack.id === "listening") {
    return { label: "Listening", description: "Moonshine, a small open speech recognition model. Needed to talk to Cairn." };
  }
  return pack.engine === "phonon"
    ? { label: "Natural voice", description: "Phonon, a small voice model that runs on this Mac's Neural Engine. The same voices as Cairn on iPhone." }
    : { label: "Natural voice", description: "Kokoro, a small open voice model, plus an English pronunciation dictionary." };
}

/** The voices of the natural voice on this computer, as select options. */
function voiceOptions(engine: NaturalVoiceEngine): { value: string; label: string }[] {
  return engine === "phonon"
    ? NATURAL_VOICES.map((v) => ({ value: v.id, label: `${v.id} (${v.gender}, ${v.accent})` }))
    : KOKORO_VOICES.map((v) => ({ value: v.id, label: kokoroVoiceName(v) }));
}

const SPEEDS = [0.8, 0.9, 1, 1.1, 1.25].map((v) => ({ value: v, label: v === 1 ? "Normal" : `${v}×` }));

/** One downloadable voice model with its Download / Remove control. Also used in onboarding. */
export function PackRow({ pack, onChange }: { pack: VoicePackStatus; onChange: () => void }) {
  const text = packText(pack);
  const [busy, setBusy] = useState(false);
  const install = () => {
    setBusy(true);
    voiceClient.install(pack.id).catch((e) => reportIpcError(e, "voice install")).finally(() => setBusy(false));
    onChange();
  };
  const remove = () => {
    voiceClient.remove(pack.id).then(onChange, (e) => reportIpcError(e, "voice remove"));
  };
  const status =
    pack.state === "ready" ? "Downloaded" :
    pack.state === "downloading" ? `Downloading, ${pack.progress}%` :
    pack.state === "error" ? `Download failed: ${pack.error ?? "unknown error"}` :
    pack.update ? `A faster version is ready to download, about ${pack.approxMb} MB` :
    `About ${pack.approxMb} MB`;
  return (
    <SettingsRow label={text.label} description={`${text.description} ${status}.`}>
      {pack.state === "ready" ? (
        <IconButton label={`Remove ${text.label.toLowerCase()}`} onClick={remove}>
          <Trash2 size={14} />
        </IconButton>
      ) : (
        <Button size="sm" variant="default" disabled={busy || pack.state === "downloading"} onClick={install}>
          <Download size={12} /> {pack.state === "error" ? "Try again" : pack.update ? "Update" : "Download"}
        </Button>
      )}
    </SettingsRow>
  );
}

export function VoiceSettings() {
  const settings = useVoiceSettings();
  const [packs, setPacks] = useState<VoicePackStatus[]>([]);
  const [error, setError] = useState<string | null>(null);
  const available = voiceClient.isAvailable();

  const refresh = useCallback(() => {
    if (!voiceClient.isAvailable()) return;
    voiceClient.status().then((s) => setPacks(s.packs), (e) => setError(errorMessage(e)));
  }, []);

  useEffect(() => {
    refresh();
    return voiceClient.onDownloadProgress((p) => {
      setPacks((prev) => prev.map((x) => (x.id === p.pack ? { ...x, state: p.state, progress: p.progress, error: p.error } : x)));
    });
  }, [refresh]);

  if (!available) {
    return <p className="text-sm text-[var(--text-tertiary)]">Voice mode needs the Cairn desktop app.</p>;
  }

  const speechPack = packs.find((p) => p.id === "speech");
  const speechReady = speechPack?.state === "ready";
  const engine: NaturalVoiceEngine = speechPack?.engine ?? "kokoro";
  const voices = voiceOptions(engine);
  const fallbackVoice = engine === "phonon" ? DEFAULT_NATURAL_VOICE : DEFAULT_KOKORO_VOICE;
  const voice = voices.some((v) => v.value === settings.voice) ? settings.voice : fallbackVoice;
  // Phonon speaks at one speed, as on iPhone; the system voice still follows the setting.
  const fixedSpeed = settings.engine === "natural" && engine === "phonon";

  return (
    <div className="space-y-8">
      <SettingsGroup title="Voice mode" description="Talk to Cairn in the chat panel and hear the answer. Speech and listening run on this computer.">
        <SettingsRow label="Enable voice mode" description="Adds voice controls above the chat box and a read aloud button on replies.">
          <Toggle checked={settings.enabled} onChange={(enabled) => updateVoiceSettings({ enabled })} />
        </SettingsRow>
        <SettingsRow label="How to talk" description="Hands-free listens for when you start and stop speaking; headphones help. Hold to talk suits noisy rooms.">
          <Select<VoiceMode>
            ariaLabel="How to talk"
            value={settings.mode}
            options={[{ value: "hands-free", label: "Hands-free" }, { value: "push-to-talk", label: "Hold to talk" }]}
            onChange={(mode) => updateVoiceSettings({ mode })}
          />
        </SettingsRow>
        <SettingsRow label="Keep the computer awake" description="Stops the computer from sleeping while voice mode is on. The screen can still turn off.">
          <Toggle checked={settings.keepAwake} onChange={(keepAwake) => updateVoiceSettings({ keepAwake })} />
        </SettingsRow>
        <SettingsRow label="Say what Cairn is doing" description="Short spoken updates such as searching your notes while a reply is on its way.">
          <Toggle checked={settings.statusLines} onChange={(statusLines) => updateVoiceSettings({ statusLines })} />
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title="Voice" description="Which voice reads replies aloud.">
        <SettingsRow label="Voice engine" description="The natural voice sounds like a person once downloaded. The system voice is built in.">
          <Select<VoiceEngine>
            ariaLabel="Voice engine"
            value={settings.engine}
            options={[{ value: "natural", label: "Natural voice" }, { value: "system", label: "System voice" }]}
            onChange={(engine) => updateVoiceSettings({ engine })}
          />
        </SettingsRow>
        <SettingsRow label="Natural voice" description="American and British English voices.">
          <div className="flex items-center gap-1">
            <Select<string>
              ariaLabel="Natural voice"
              value={voice}
              options={voices}
              onChange={(voice) => updateVoiceSettings({ voice })}
              disabled={settings.engine !== "natural"}
            />
            <IconButton
              label="Play a sample"
              disabled={settings.engine === "natural" && !speechReady}
              onClick={() => readAloud("voice-settings-sample", KOKORO_SAMPLE_TEXT)}
            >
              <Play size={14} />
            </IconButton>
          </div>
        </SettingsRow>
        <SettingsRow label="Speaking speed" description={fixedSpeed ? "The natural voice on this Mac speaks at one speed." : undefined}>
          <Select<number>
            ariaLabel="Speaking speed"
            value={fixedSpeed ? 1 : settings.speed}
            options={SPEEDS}
            onChange={(speed) => updateVoiceSettings({ speed })}
            disabled={fixedSpeed}
          />
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup
        title="Voice downloads"
        description={engine === "phonon" ? "Downloaded once from GitHub and Hugging Face, then used offline." : "Downloaded once from Hugging Face and PyPI, then used offline."}
      >
        {packs.map((pack) => <PackRow key={pack.id} pack={pack} onChange={refresh} />)}
        {error && <p className="text-xs text-[var(--danger)]">{error}</p>}
        <p className="text-2xs text-[var(--text-tertiary)]">
          {engine === "phonon" ? "Phonon 31m and its code are Apache-2.0 licensed by Gradium (the code also MIT)." : "Kokoro-82M and Misaki are Apache-2.0 licensed by hexgrad."} Moonshine is MIT licensed by Useful Sensors.
        </p>
      </SettingsGroup>
    </div>
  );
}
