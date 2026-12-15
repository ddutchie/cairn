/**
 * Text to speech for voice mode. Text comes in already speakable (numbers as
 * words, no markdown).
 *
 * The natural voice is Phonon on Macs with Apple silicon (its own helper
 * process, `phonon.ts`) and Kokoro elsewhere (the voice worker,
 * `voice-worker.ts`). Neither runs in the main process, so speaking never
 * freezes the app. Models load on the first sentence and stay loaded.
 */
import { DEFAULT_NATURAL_VOICE, isNaturalVoiceId } from "../../shared/voice/phonon";
import type { VoiceSpeakRequest, VoiceSpeakResult } from "../../shared/voice/types";
import { naturalEngine } from "./assets";
import { speakPhonon, stopPhonon } from "./phonon";
import { callWorker, workerRunning } from "./worker-client";

/** Synthesis runs one at a time. */
let queue: Promise<unknown> = Promise.resolve();
/** Removals run one at a time; no new work starts until every pending one has finished. */
let removals: Promise<unknown> = Promise.resolve();
let removing = 0;

export function speak(req: VoiceSpeakRequest): Promise<VoiceSpeakResult> {
  if (removing > 0) return Promise.reject(new Error("The natural voice is being removed."));
  const job = queue.then(() =>
    naturalEngine() === "phonon"
      ? // A Kokoro voice chosen before Phonon came to the Mac speaks as Phonon's default.
        speakPhonon(req.text, isNaturalVoiceId(req.voice) ? req.voice : DEFAULT_NATURAL_VOICE)
      : callWorker<VoiceSpeakResult>({ op: "speak", text: req.text, voice: req.voice, speed: req.speed }),
  );
  queue = job.catch(() => undefined);
  return job;
}

/**
 * Let running synthesis finish, drop the loaded model and free its memory, then
 * run `removeFiles` (if given) while new work is still refused. Windows won't
 * delete a file that's still open, so the model is closed first.
 */
export function unloadTts(removeFiles?: () => void | Promise<void>): Promise<void> {
  removing += 1;
  const run = removals.then(async () => {
    await queue;
    await stopPhonon();
    if (workerRunning()) await callWorker({ op: "unloadSpeech" }).catch(() => undefined);
    await removeFiles?.();
  });
  removals = run.catch(() => undefined);
  return run.finally(() => {
    removing -= 1;
  });
}
