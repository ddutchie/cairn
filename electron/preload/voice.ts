/** Voice mode bridge: model downloads, speech, transcription, mic and keep-awake. */

import { invokeContract, onIpcEvent } from "./ipc";
import type {
  VoiceDownloadProgress,
  VoicePackId,
  VoiceSpeakRequest,
  VoiceTranscribeRequest,
} from "../../shared/voice/types";

export const voiceApi = {
  voice: {
    status: () => invokeContract("voice:status"),
    install: (req: { pack: VoicePackId }) => invokeContract("voice:install", req),
    remove: (req: { pack: VoicePackId }) => invokeContract("voice:remove", req),
    speak: (req: VoiceSpeakRequest) => invokeContract("voice:speak", req),
    transcribe: (req: VoiceTranscribeRequest) => invokeContract("voice:transcribe", req),
    keepAwake: (req: { on: boolean }) => invokeContract("voice:keepAwake", req),
    requestMic: () => invokeContract("voice:requestMic"),
    onDownloadProgress: (cb: (e: VoiceDownloadProgress) => void) => onIpcEvent("voice:download-progress", cb),
  },
} as const;
