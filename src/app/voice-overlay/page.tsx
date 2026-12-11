"use client";

import { VoiceOverlay } from "@/components/chat/VoiceOverlay";

/** The floating voice window's page (see electron/voice-overlay.ts). */
export default function VoiceOverlayPage() {
  return (
    <>
      {/* In the page's own HTML, so the app's solid background is never painted, not even before scripts run. */}
      <style>{"html, body { background: transparent !important; }"}</style>
      <VoiceOverlay />
    </>
  );
}
