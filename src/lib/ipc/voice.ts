/**
 * Typed renderer client for voice mode (`voice:*`).
 */

import type {
  VoiceDownloadProgress,
  VoicePackId,
  VoiceSpeakRequest,
  VoiceSpeakResult,
  VoiceStatus,
} from "../../../shared/voice/types";
import type { VoiceOverlayAction, VoiceOverlayState } from "../../../shared/voice/overlay";
import { domainCall, hasElectron, type ElectronApi } from "./client";

type VoiceApi = NonNullable<ElectronApi["voice"]>;
const voice = <T>(fn: (api: VoiceApi) => Promise<T>) => domainCall("voice", fn);

export const voiceClient = {
  isAvailable: () => hasElectron("voice"),
  status: (): Promise<VoiceStatus> => voice((v) => v.status()),
  install: (pack: VoicePackId) => voice((v) => v.install({ pack })),
  remove: (pack: VoicePackId) => voice((v) => v.remove({ pack })),
  speak: (req: VoiceSpeakRequest): Promise<VoiceSpeakResult> => voice((v) => v.speak(req)),
  transcribe: (pcm: Float32Array): Promise<string> => voice((v) => v.transcribe({ pcm })).then((r) => r.text),
  keepAwake: (on: boolean) => voice((v) => v.keepAwake({ on })),
  requestMic: (): Promise<boolean> => voice((v) => v.requestMic()).then((r) => r.granted),
  // The floating window (see electron/voice-overlay.ts). All of these are optional
  // niceties, so a missing bridge or a failed call is ignored.
  overlayState: (state: VoiceOverlayState | null): void => {
    void window.electron?.voice?.overlayState?.({ state })?.catch?.(() => {});
  },
  overlayReady: (): Promise<VoiceOverlayState | null> => voice((v) => v.overlayReady()).then((r) => r.state),
  overlayAction: (action: VoiceOverlayAction): void => {
    void window.electron?.voice?.overlayAction?.({ action })?.catch?.(() => {});
  },
  onOverlayState: (cb: (state: VoiceOverlayState) => void): (() => void) => window.electron?.voice?.onOverlayState?.(cb) ?? (() => {}),
  onOverlayAction: (cb: (action: "interrupt" | "end") => void): (() => void) => window.electron?.voice?.onOverlayAction?.(cb) ?? (() => {}),
  onDownloadProgress: (cb: (e: VoiceDownloadProgress) => void): (() => void) =>
    window.electron?.voice?.onDownloadProgress?.(cb) ?? (() => {}),
};
