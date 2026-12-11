/**
 * Moonshine speech to text through transformers.js, in the main process.
 *
 * The model is fetched into Cairn's own voice cache (`cache_dir` per call), so
 * this never touches the global transformers.js settings that the embeddings
 * server uses in its own process.
 */
import { isPackReady, MOONSHINE_MODEL, MOONSHINE_REVISION, sttCacheDir } from "./assets";

type Recognizer = ((audio: Float32Array) => Promise<{ text: string } | Array<{ text: string }>>) & {
  dispose?: () => Promise<unknown>;
};

let loading: Promise<Recognizer> | null = null;

/**
 * Load Moonshine. Only the download in Settings may fetch it
 * (`allowDownload`); otherwise it loads from the local cache or fails, so
 * talking never starts a 65 MB download on its own.
 */
export function loadRecognizer(onProgress?: (pct: number) => void, allowDownload = false): Promise<Recognizer> {
  if (loading) return loading;
  loading = (async () => {
    const { pipeline } = await import("@huggingface/transformers");
    const files = new Map<string, { loaded: number; total: number }>();
    const asr = await pipeline("automatic-speech-recognition", MOONSHINE_MODEL, {
      revision: MOONSHINE_REVISION,
      dtype: "q8",
      device: "cpu",
      cache_dir: sttCacheDir(),
      local_files_only: !allowDownload,
      progress_callback: (data: unknown) => {
        if (!onProgress || !data || typeof data !== "object") return;
        const d = data as { status?: string; file?: string; loaded?: number; total?: number };
        if (d.status !== "progress" || !d.file) return;
        files.set(d.file, { loaded: d.loaded ?? 0, total: d.total ?? 0 });
        let loaded = 0;
        let total = 0;
        for (const f of files.values()) {
          loaded += f.loaded;
          total += f.total;
        }
        if (total > 0) onProgress(Math.min(99, (loaded / total) * 100));
      },
    });
    return asr as unknown as Recognizer;
  })().catch((e: unknown) => {
    loading = null;
    throw e;
  });
  return loading;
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
  const job = queue.then(async () => {
    const asr = await loadRecognizer();
    const out = await asr(pcm);
    const first = Array.isArray(out) ? out[0] : out;
    return (first?.text ?? "").trim();
  });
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
    const current = loading;
    loading = null;
    if (current) {
      try {
        await (await current).dispose?.();
      } catch {
        /* never loaded, or already closed */
      }
    }
    await removeFiles?.();
  });
  removals = run.catch(() => undefined);
  return run.finally(() => {
    removing -= 1;
  });
}
