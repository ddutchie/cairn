/** Voice mode bridge: model downloads, speech, transcription, mic and keep-awake. */

import { invokeContract, onIpcEvent } from "./ipc";
import type {
  VoiceDownloadProgress,
  VoicePackId,
  VoiceSpeakRequest,
  VoiceTranscribeRequest,
} from "../../shared/voice/types";
import type { VoiceOverlayAction, VoiceOverlayState } from "../../shared/voice/overlay";

export const voiceApi = {
  voice: {
    status: () => invokeContract("voice:status"),
    install: (req: { pack: VoicePackId }) => invokeContract("voice:install", req),
    remove: (req: { pack: VoicePackId }) => invokeContract("voice:remove", req),
    speak: (req: VoiceSpeakRequest) => invokeContract("voice:speak", req),
    transcribe: (req: VoiceTranscribeRequest) => invokeContract("voice:transcribe", req),
    keepAwake: (req: { on: boolean }) => invokeContract("voice:keepAwake", req),
    requestMic: () => invokeContract("voice:requestMic"),
    overlayState: (req: { state: VoiceOverlayState | null }) => invokeContract("voice:overlayState", req),
    overlayReady: () => invokeContract("voice:overlayReady"),
    overlayAction: (req: { action: VoiceOverlayAction }) => invokeContract("voice:overlayAction", req),
    onOverlayState: (cb: (state: VoiceOverlayState) => void) => onIpcEvent("voice:overlay-state", cb),
    onOverlayAction: (cb: (action: "interrupt" | "end") => void) => onIpcEvent("voice:overlay-action", cb),
    onDownloadProgress: (cb: (e: VoiceDownloadProgress) => void) => onIpcEvent("voice:download-progress", cb),
  },
} as const;
