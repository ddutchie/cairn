/**
 * Moonshine speech to text, run in the voice worker (`voice-worker.ts`) so
 * transcribing never holds up the main process.
 *
 * The model is fetched into Cairn's own voice cache, so this never touches the
 * global transformers.js settings that the embeddings server uses in its own
 * process. Only the download in Settings may fetch it (`installRecognizer`);
 * otherwise it loads from the local cache or fails, so talking never starts a
 * 65 MB download on its own.
 */
import { isPackReady } from "./assets";
import { callWorker, workerRunning } from "./worker-client";

/** Download (or repair) Moonshine and load it, reporting progress 0–99. */
export function installRecognizer(onProgress: (pct: number) => void): Promise<void> {
  return callWorker({ op: "installListening" }, onProgress).then(() => undefined);
}

let queue: Promise<unknown> = Promise.resolve();
/** Removals run one at a time; no new work starts until every pending one has finished. */
let removals: Promise<unknown> = Promise.resolve();
let removing = 0;

/** Transcribe 16 kHz mono audio. Empty audio gives empty text. */
export function transcribe(pcm: Float32Array): Promise<string> {
  if (pcm.length < 1600) return Promise.resolve("");
  if (removing > 0) return Promise.reject(new Error("Listening is being removed."));
  if (!isPackReady("listening")) return Promise.reject(new Error("Listening isn't downloaded yet. Get it in Settings, Voice."));
  const job = queue.then(async () => (await callWorker<{ text: string }>({ op: "transcribe", pcm })).text);
  queue = job.catch(() => undefined);
  return job;
}

/**
 * Let running work finish, drop the loaded model and free its memory, then run
 * `removeFiles` (if given) while new work is still refused.
 */
export function unloadRecognizer(removeFiles?: () => void | Promise<void>): Promise<void> {
  removing += 1;
  const run = removals.then(async () => {
    await queue;
    if (workerRunning()) await callWorker({ op: "unloadListening" }).catch(() => undefined);
    await removeFiles?.();
  });
  removals = run.catch(() => undefined);
  return run.finally(() => {
    removing -= 1;
  });
}
