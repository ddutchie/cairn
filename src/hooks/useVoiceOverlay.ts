/**
 * Keeps the floating voice window up to date while a conversation is on. The
 * main process shows that window only while this one is minimised or hidden.
 */
import { useEffect, useRef } from "react";
import type { VoiceSessionApi } from "@/hooks/useVoiceSession";
import { voiceClient } from "@/lib/ipc/voice";
import { resolveCssVar } from "@/lib/viz/color";
import { pillMood } from "../../shared/voice/pill";

/** Often enough for the dots to follow the sound. */
const SEND_MS = 66;

export function useVoiceOverlay(voice: VoiceSessionApi, status: string, onEnd: () => void): void {
  const on = voice.phase !== "off";
  const latest = useRef({ voice, status, onEnd });
  useEffect(() => {
    latest.current = { voice, status, onEnd };
  });

  useEffect(() => {
    if (!on) return;
    const send = () => {
      const { voice: v, status: s } = latest.current;
      voiceClient.overlayState({
        mood: pillMood(v.phase),
        level: v.level(),
        status: s,
        lines: v.lines(),
        theme: document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark",
        accent: resolveCssVar("--accent"),
      });
    };
    send();
    const timer = setInterval(send, SEND_MS);
    const off = voiceClient.onOverlayAction((action) => {
      if (action === "interrupt") latest.current.voice.interrupt();
      else latest.current.onEnd();
    });
    return () => {
      clearInterval(timer);
      off();
      voiceClient.overlayState(null);
    };
  }, [on]);
}
