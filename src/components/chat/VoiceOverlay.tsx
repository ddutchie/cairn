"use client";

/**
 * What the floating voice window shows: the voice pill in the corner, and what
 * is being said sliding up above it and fading away. Everything but the pill and
 * its buttons is see-through and lets clicks pass.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Maximize2, X } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { voiceClient } from "@/lib/ipc/voice";
import { cn } from "@/lib/utils";
import { overlayLineOpacity, type VoiceOverlayState } from "../../../shared/voice/overlay";
import { VoicePill } from "./VoicePill";

const clickable = {
  onMouseEnter: () => voiceClient.overlayAction("pointer-in"),
  onMouseLeave: () => voiceClient.overlayAction("pointer-out"),
};

export function VoiceOverlay() {
  const [view, setView] = useState<{ state: VoiceOverlayState; opacity: number[] } | null>(null);
  const level = useRef(0);
  /** When each line first appeared here, to fade it out later. */
  const seen = useRef(new Map<number, number>());

  const receive = useCallback((next: VoiceOverlayState) => {
    level.current = next.level;
    const time = Date.now();
    const opacity = next.lines.map((line, i) => {
      const since = seen.current.get(line.id) ?? time;
      seen.current.set(line.id, since);
      return overlayLineOpacity(next.lines.length - 1 - i, time - since);
    });
    document.documentElement.setAttribute("data-theme", next.theme);
    if (next.accent) document.documentElement.style.setProperty("--accent", next.accent);
    setView({ state: next, opacity });
  }, []);

  useEffect(() => {
    const off = voiceClient.onOverlayState(receive);
    // Asking also tells the main process this page is ready to be shown.
    void voiceClient.overlayReady().then((s) => s && receive(s), () => {});
    return off;
  }, [receive]);

  const getLevel = useCallback(() => level.current, []);

  if (!view) return null;
  const { state, opacity } = view;
  const speaking = state.mood === "cairn";

  return (
    <div data-testid="voice-overlay" className="flex h-screen select-none flex-col items-end justify-end gap-2 overflow-hidden p-3">
      {/* Older messages drift up and thin out towards the top. */}
      <ol aria-live="polite" className="flex min-h-0 w-full flex-col items-end justify-end gap-1.5 [mask-image:linear-gradient(to_bottom,transparent,black_35%)]">
        {state.lines.map((line, i) => (
          <li
            key={line.id}
            className={cn("voice-overlay-line max-w-[85%] flex-shrink-0 rounded-2xl px-3 py-1.5 text-sm leading-snug transition-opacity duration-700", line.from === "you" ? "voice-overlay-you" : "voice-overlay-cairn")}
            style={{ opacity: opacity[i] }}
          >
            <span className="line-clamp-3">{line.text}</span>
          </li>
        ))}
      </ol>
      <div className="group flex items-center gap-1.5" {...clickable}>
        <span className="flex gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          <IconButton size="sm" variant="outline" className="bg-[var(--surface)]" label="Open Cairn" tooltipSide="top" onClick={() => voiceClient.overlayAction("open")}>
            <Maximize2 size={12} />
          </IconButton>
          <IconButton size="sm" variant="outline" className="bg-[var(--surface)]" label="End voice" tooltipSide="top" onClick={() => voiceClient.overlayAction("end")}>
            <X size={12} />
          </IconButton>
        </span>
        {/* eslint-disable-next-line cairn/icon-button-label -- the wide animated pill, not an icon button */}
        <button
          type="button"
          aria-label={speaking ? "Stop speaking" : `${state.status}. Open Cairn`}
          className="voice-overlay-pill relative h-9 w-48 cursor-pointer overflow-hidden rounded-full"
          onClick={() => voiceClient.overlayAction(speaking ? "interrupt" : "open")}
        >
          <VoicePill mood={state.mood} level={getLevel} />
        </button>
      </div>
    </div>
  );
}
