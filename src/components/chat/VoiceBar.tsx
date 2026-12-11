"use client";

/**
 * Voice mode controls at the foot of the chat. Off: a Start voice button above
 * the text box. On: a dot-matrix pill takes the text box's place, with buttons
 * to type instead or end voice. Shown once voice is turned on in Settings → Voice.
 */
import React, { useEffect, useRef, useState } from "react";
import { AudioLines, Keyboard, Mic, MicOff, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { VoicePill } from "./VoicePill";
import { useVoiceSession } from "@/hooks/useVoiceSession";
import { useVoiceOverlay } from "@/hooks/useVoiceOverlay";
import { useVoiceSettings } from "@/lib/voice/settings";
import { voiceClient } from "@/lib/ipc/voice";
import { cn } from "@/lib/utils";
import { pillMood } from "../../../shared/voice/pill";
import type { VoicePhase } from "../../../shared/voice/session-machine";

const PHASE_LABEL: Record<VoicePhase, string> = {
  off: "Voice is off",
  listening: "Listening",
  hearing: "Hearing you",
  transcribing: "Writing down what you said",
  thinking: "Working on it",
  speaking: "Speaking",
};

export function VoiceBar({
  sessionId,
  onSend,
  onPillChange,
}: {
  sessionId: string | null;
  onSend: (text: string) => void;
  /** True while the pill stands in for the text box. */
  onPillChange?: (showing: boolean) => void;
}) {
  const settings = useVoiceSettings();
  const voice = useVoiceSession({ sessionId, send: onSend });
  const on = voice.phase !== "off";
  const pushToTalk = settings.mode === "push-to-talk";
  const { stop } = voice;
  /** Voice stays on, but the text box is back. */
  const [typing, setTyping] = useState(false);
  const showPill = on && !typing && settings.enabled;

  useEffect(() => {
    onPillChange?.(showPill);
    return () => onPillChange?.(false);
  }, [showPill, onPillChange]);

  const status = voice.error ?? PHASE_LABEL[voice.phase];
  const endVoice = () => {
    setTyping(false);
    voice.stop();
  };
  useVoiceOverlay(voice, status, endVoice);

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


  if (showPill) {
    const speaking = voice.phase === "speaking";
    const pillLabel = pushToTalk ? "Hold to talk" : speaking ? "Stop speaking" : status;
    return (
      <div data-testid="voice-bar" className="flex flex-col items-center gap-1 px-3 py-2">
        <div className="flex w-full items-center justify-center gap-2">
          <IconButton size="sm" variant="outline" label="Type instead" onClick={() => setTyping(true)}>
            <Keyboard size={12} />
          </IconButton>
          {/* eslint-disable-next-line cairn/icon-button-label -- the wide animated pill that stands in for the text box, not an icon button */}
          <button
            type="button"
            aria-label={pillLabel}
            className={cn(
              "relative h-8 w-full max-w-52 overflow-hidden rounded-full bg-[var(--voice-pill)] shadow-elev-1",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]",
              (pushToTalk || speaking) && "cursor-pointer",
            )}
            {...(pushToTalk ? hold : { onClick: voice.interrupt })}
          >
            <VoicePill mood={pillMood(voice.phase)} level={voice.level} />
          </button>
          <IconButton size="sm" variant="outline" label="End voice" onClick={endVoice}>
            <X size={12} />
          </IconButton>
        </div>
        <span className="max-w-full truncate text-xs text-[var(--text-secondary)]" aria-live="polite">
          {voice.error ?? (pushToTalk && voice.phase === "listening" ? "Hold the pill while you speak" : speaking && !pushToTalk ? "Speaking. Click to interrupt" : PHASE_LABEL[voice.phase])}
        </span>
      </div>
    );
  }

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
            <span className="truncate">{status}</span>
          </span>
          {pushToTalk && (
            <Button size="xs" variant={voice.phase === "hearing" ? "accent" : "default"} {...hold}>
              <Mic size={12} /> Hold to talk
            </Button>
          )}
          <IconButton size="sm" label="Show voice" onClick={() => setTyping(false)}>
            <AudioLines size={12} />
          </IconButton>
          <Button size="xs" variant="ghost" onClick={endVoice}>
            <MicOff size={12} /> Stop voice
          </Button>
        </>
      ) : (
        <>
          <span className="flex-1 min-w-0 text-xs text-[var(--text-tertiary)] truncate">
            {voice.error ?? (pushToTalk ? "Talk to Cairn: hold the button while you speak." : "Talk to Cairn hands-free.")}
          </span>
          <Button
            size="xs"
            variant="default"
            onClick={() => {
              setTyping(false);
              void voice.start();
            }}
          >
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
