/**
 * Moonshine speech to text through transformers.js, in the main process.
 *
 * The model is fetched into Cairn's own voice cache (`cache_dir` per call), so
 * this never touches the global transformers.js settings that the embeddings
 * server uses in its own process.
 */
import { MOONSHINE_MODEL, sttCacheDir } from "./assets";

type Recognizer = (audio: Float32Array) => Promise<{ text: string } | Array<{ text: string }>>;

let loading: Promise<Recognizer> | null = null;

export function loadRecognizer(onProgress?: (pct: number) => void): Promise<Recognizer> {
  if (loading) return loading;
  loading = (async () => {
    const { pipeline } = await import("@huggingface/transformers");
    const files = new Map<string, { loaded: number; total: number }>();
    const asr = await pipeline("automatic-speech-recognition", MOONSHINE_MODEL, {
      dtype: "q8",
      device: "cpu",
      cache_dir: sttCacheDir(),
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

/** Transcribe 16 kHz mono audio. Empty audio gives empty text. */
export function transcribe(pcm: Float32Array): Promise<string> {
  if (pcm.length < 1600) return Promise.resolve("");
  const job = queue.then(async () => {
    const asr = await loadRecognizer();
    const out = await asr(pcm);
    const first = Array.isArray(out) ? out[0] : out;
    return (first?.text ?? "").trim();
  });
  queue = job.catch(() => undefined);
  return job;
}

export function unloadRecognizer(): void {
  loading = null;
}
