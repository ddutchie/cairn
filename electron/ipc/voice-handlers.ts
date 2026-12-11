/**
 * Cairn — voice mode (`voice:*`): model downloads, speech synthesis,
 * transcription, microphone access and keep-awake. The conversation itself
 * runs in the renderer against the existing chat session.
 */
import { registerContractHandle, broadcastIpcEvent } from "./registry";
import { handle } from "./result-helpers";
import { installPack, isInstalling, packStatus, removePack } from "../voice/assets";
import { micAccess, requestMic, setKeepAwake } from "../voice/system";
import { MAX_UTTERANCE_SECONDS, type VoicePackId } from "../../shared/voice/types";

const PACKS: VoicePackId[] = ["speech", "listening"];

function checkPack(id: unknown): VoicePackId {
  if (id === "speech" || id === "listening") return id;
  throw new Error("Unknown voice pack.");
}

export function registerVoiceHandlers(): void {
  registerContractHandle("voice:status", () =>
    handle(() => ({ packs: PACKS.map(packStatus), mic: micAccess() })),
  );

  registerContractHandle("voice:install", (_e, req) =>
    handle(async () => {
      const pack = checkPack(req?.pack);
      // Progress streams on its own channel; the call returns once the download starts.
      void installPack(pack, (p) => broadcastIpcEvent("voice:download-progress", { pack, ...p })).catch(() => {
        /* reported through the progress event */
      });
      return { ok: true as const };
    }),
  );

  registerContractHandle("voice:remove", (_e, req) =>
    handle(async () => {
      const pack = checkPack(req?.pack);
      if (isInstalling(pack)) throw new Error("That voice download is still running.");
      // Close the model first (Windows won't delete files that are still open),
      // and delete while new voice work is still refused.
      const remove = () => removePack(pack);
      if (pack === "speech") await (await import("../voice/tts")).unloadTts(remove);
      else await (await import("../voice/stt")).unloadRecognizer(remove);
      return { ok: true as const };
    }),
  );

  registerContractHandle("voice:speak", (_e, req) =>
    handle(async () => {
      if (typeof req?.text !== "string" || !req.text.trim()) throw new Error("Nothing to say.");
      const text = req.text.slice(0, 2000);
      const { speak } = await import("../voice/tts");
      return speak({ text, voice: String(req.voice ?? ""), speed: Number(req.speed ?? 1) });
    }),
  );

  registerContractHandle("voice:transcribe", (_e, req) =>
    handle(async () => {
      if (!(req?.pcm instanceof Float32Array)) throw new Error("Audio must be 16 kHz float samples.");
      // The recorder stops at this length, so anything longer isn't from voice mode.
      if (req.pcm.length > 16_000 * MAX_UTTERANCE_SECONDS) throw new Error("That recording is too long to write down.");
      const pcm = req.pcm;
      const { transcribe } = await import("../voice/stt");
      return { text: await transcribe(pcm) };
    }),
  );

  registerContractHandle("voice:keepAwake", (e, req) =>
    handle(() => {
      setKeepAwake(e.sender, req?.on === true);
      return { ok: true as const };
    }),
  );

  registerContractHandle("voice:requestMic", () => handle(async () => ({ granted: await requestMic() })));
}
