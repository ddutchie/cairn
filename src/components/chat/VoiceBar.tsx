"use client";

/**
 * Voice mode controls above the chat composer: start and stop, what Cairn is
 * doing, and the hold-to-talk button. Shown once voice is turned on in
 * Settings → Voice.
 */
import React, { useEffect, useRef } from "react";
import { Mic, MicOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useVoiceSession } from "@/hooks/useVoiceSession";
import { useVoiceSettings } from "@/lib/voice/settings";
import { voiceClient } from "@/lib/ipc/voice";
import { cn } from "@/lib/utils";
import type { VoicePhase } from "../../../shared/voice/session-machine";

const PHASE_LABEL: Record<VoicePhase, string> = {
  off: "Voice is off",
  listening: "Listening",
  hearing: "Hearing you",
  transcribing: "Writing down what you said",
  thinking: "Working on it",
  speaking: "Speaking",
};

export function VoiceBar({ sessionId, onSend }: { sessionId: string | null; onSend: (text: string) => void }) {
  const settings = useVoiceSettings();
  const voice = useVoiceSession({ sessionId, send: onSend });
  const on = voice.phase !== "off";
  const pushToTalk = settings.mode === "push-to-talk";
  const { stop } = voice;

  // Turning voice off in Settings ends a running session.
  useEffect(() => {
    if (!settings.enabled && on) stop();
  }, [settings.enabled, on, stop]);

  // Switching to another thread ends the session, so nothing said lands in the wrong thread.
  const lastSession = useRef(sessionId);
  useEffect(() => {
    if (lastSession.current === sessionId) return;
    lastSession.current = sessionId;
    stop();
  }, [sessionId, stop]);

  // Switching between hands-free and hold-to-talk finishes what was being said.
  const lastMode = useRef(settings.mode);
  const { releaseTalk } = voice;
  useEffect(() => {
    if (lastMode.current === settings.mode) return;
    lastMode.current = settings.mode;
    releaseTalk();
  }, [settings.mode, releaseTalk]);

  // A key held on the talk button ends if focus or the window goes elsewhere.
  useEffect(() => {
    if (!on || !pushToTalk) return;
    const onBlur = () => releaseTalk();
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [on, pushToTalk, releaseTalk]);

  // Keep the computer awake exactly while voice is on (and the setting allows it).
  const awake = on && settings.keepAwake;
  useEffect(() => {
    if (!awake || !voiceClient.isAvailable()) return;
    void voiceClient.keepAwake(true).catch(() => {});
    return () => {
      void voiceClient.keepAwake(false).catch(() => {});
    };
  }, [awake]);

  if (!settings.enabled || !voiceClient.isAvailable()) return null;

  const hold = {
    onPointerDown: (e: React.PointerEvent) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      voice.pressTalk();
    },
    onPointerUp: () => voice.releaseTalk(),
    onPointerCancel: () => voice.releaseTalk(),
    onBlur: () => voice.releaseTalk(),
    onKeyDown: (e: React.KeyboardEvent) => {
      if ((e.key === " " || e.key === "Enter") && !e.repeat) {
        e.preventDefault();
        voice.pressTalk();
      }
    },
    onKeyUp: (e: React.KeyboardEvent) => {
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        voice.releaseTalk();
      }
    },
  };

  return (
    <div data-testid="voice-bar" className="flex items-center gap-2 px-3 py-1.5 border-b border-[var(--border)]">
      {on ? (
        <>
          <span className="flex items-center gap-1.5 min-w-0 flex-1 text-xs text-[var(--text-secondary)]" aria-live="polite">
            <span
              aria-hidden
              className={cn(
                "size-2 rounded-full bg-[var(--text-tertiary)]",
                voice.phase === "hearing" && "bg-[var(--accent)] animate-pulse",
                voice.phase === "speaking" && "bg-[var(--success)]",
              )}
            />
            <span className="truncate">{voice.error ?? PHASE_LABEL[voice.phase]}</span>
          </span>
          {pushToTalk && (
            <Button size="xs" variant={voice.phase === "hearing" ? "accent" : "default"} {...hold}>
              <Mic size={12} /> Hold to talk
            </Button>
          )}
          <Button size="xs" variant="ghost" onClick={voice.stop}>
            <MicOff size={12} /> Stop voice
          </Button>
        </>
      ) : (
        <>
          <span className="flex-1 min-w-0 text-xs text-[var(--text-tertiary)] truncate">
            {voice.error ?? (pushToTalk ? "Talk to Cairn: hold the button while you speak." : "Talk to Cairn hands-free.")}
          </span>
          <Button size="xs" variant="default" onClick={() => void voice.start()}>
            <Mic size={12} /> Start voice
          </Button>
        </>
      )}
      {on && voice.error && (
        <span className="sr-only" role="status">
          {voice.error}
        </span>
      )}
    </div>
  );
}
