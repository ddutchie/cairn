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
  onDownloadProgress: (cb: (e: VoiceDownloadProgress) => void): (() => void) =>
    window.electron?.voice?.onDownloadProgress?.(cb) ?? (() => {}),
};
