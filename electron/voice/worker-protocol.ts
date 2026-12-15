/** Messages between the main process (`worker-client.ts`) and the voice worker (`voice-worker.ts`). */

/** Where the models are; the worker has no `app` to ask. */
export interface VoiceWorkerDirs {
  kokoro: string;
  dictionary: string;
  stt: string;
}

export type VoiceWorkerRequest =
  | { id: number; op: "speak"; text: string; voice: string; speed: number }
  | { id: number; op: "transcribe"; pcm: Float32Array }
  | { id: number; op: "installListening" }
  | { id: number; op: "unloadSpeech" }
  | { id: number; op: "unloadListening" };

/** A request without its id, as callers write it. */
export type VoiceWorkerCall = VoiceWorkerRequest extends infer R ? (R extends { id: number } ? Omit<R, "id"> : never) : never;

export type VoiceWorkerReply =
  | { kind: "result"; id: number; ok: true; result: unknown }
  | { kind: "result"; id: number; ok: false; error: string }
  | { kind: "progress"; id: number; progress: number }
  | { kind: "log"; message: string };
