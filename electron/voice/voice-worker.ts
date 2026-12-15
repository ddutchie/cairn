/**
 * Kokoro speech and Moonshine listening, in their own process.
 *
 * ONNX Runtime's Node binding runs a model on the calling thread, so in the
 * main process each sentence froze the whole app (seconds per sentence on
 * Windows). Here it only holds up this utility process. Started and spoken to
 * by `worker-client.ts`; it has no `app`, so the folders arrive as an argument.
 *
 * Kokoro runs on WebGPU where it can (the GPU, through Dawn), else on the CPU.
 */
import * as fs from "fs";
import * as path from "path";
import type * as Ort from "onnxruntime-node";
import { EnglishG2P, mergeLexicons, type Lexicon } from "../../shared/voice/g2p-en";
import { G2P_GUESS_FILE, guessWeightsFrom, makeGuesser } from "../../shared/voice/g2p-guess";
import {
  chunkPhonemes,
  clampSpeed,
  DEFAULT_KOKORO_VOICE,
  isKokoroVoice,
  KOKORO_MODEL_FILE,
  KOKORO_SAMPLE_RATE,
  KOKORO_STYLE_DIM,
  KOKORO_VOICE_BYTES,
  kokoroTokenIds,
  kokoroVoiceFile,
  styleVector,
} from "../../shared/voice/kokoro";
import { concatFloat32 } from "../../shared/voice/pcm";
import { MOONSHINE_MODEL, MOONSHINE_REVISION } from "./moonshine-pin";
import { readZipEntry } from "./zip";
import type { VoiceWorkerDirs, VoiceWorkerReply, VoiceWorkerRequest } from "./worker-protocol";

const dirs = JSON.parse(process.argv[2] ?? "{}") as VoiceWorkerDirs;
const port = process.parentPort;

function send(msg: VoiceWorkerReply): void {
  port.postMessage(msg);
}

function log(message: string): void {
  send({ kind: "log", message });
}

// ---------------------------------------------------------------- Kokoro

interface LoadedTts {
  ort: typeof Ort;
  session: Ort.InferenceSession;
  provider: "webgpu" | "cpu";
  g2p: EnglishG2P;
  voices: Map<string, Float32Array>;
}

let tts: Promise<LoadedTts> | null = null;

/** g2p_en's model, to say words the dictionaries lack (most names). Spelled out without it. */
function loadGuesser(): ((word: string) => string | null) | undefined {
  try {
    const npz = fs.readFileSync(path.join(dirs.dictionary, G2P_GUESS_FILE));
    return makeGuesser(guessWeightsFrom((name) => readZipEntry(npz, name)));
  } catch (e) {
    log(`unknown words will be spelled out: ${e instanceof Error ? e.message : String(e)}`);
    return undefined;
  }
}

function readLexicon(file: string): Lexicon {
  return JSON.parse(fs.readFileSync(path.join(dirs.dictionary, file), "utf8")) as Lexicon;
}

/** WebGPU first unless turned off; ORT still runs the few ops WebGPU lacks on the CPU. */
function providers(): ("webgpu" | "cpu")[] {
  return process.env.CAIRN_VOICE_CPU === "1" ? ["cpu"] : ["webgpu", "cpu"];
}

async function createSession(ort: typeof Ort, provider: "webgpu" | "cpu"): Promise<Ort.InferenceSession> {
  return ort.InferenceSession.create(path.join(dirs.kokoro, KOKORO_MODEL_FILE), {
    executionProviders: provider === "cpu" ? ["cpu"] : [provider, "cpu"],
    graphOptimizationLevel: "all",
  });
}

function loadTts(): Promise<LoadedTts> {
  if (tts) return tts;
  tts = (async () => {
    const ort = await import("onnxruntime-node");
    let lastError: unknown = null;
    for (const provider of providers()) {
      try {
        const session = await createSession(ort, provider);
        const g2p = new EnglishG2P(mergeLexicons(readLexicon("us_gold.json"), readLexicon("us_silver.json")), loadGuesser());
        log(`natural voice loaded on ${provider}`);
        return { ort, session, provider, g2p, voices: new Map() };
      } catch (e) {
        lastError = e;
        log(`natural voice couldn't start on ${provider}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    throw lastError instanceof Error ? lastError : new Error("The natural voice couldn't start.");
  })().catch((e: unknown) => {
    tts = null;
    throw e;
  });
  return tts;
}

function voiceData(loaded: LoadedTts, id: string): Float32Array {
  const voiceId = isKokoroVoice(id) ? id : DEFAULT_KOKORO_VOICE;
  const cached = loaded.voices.get(voiceId);
  if (cached) return cached;
  const buf = fs.readFileSync(path.join(dirs.kokoro, kokoroVoiceFile(voiceId)));
  if (buf.byteLength !== KOKORO_VOICE_BYTES) throw new Error(`Voice ${voiceId} looks damaged.`);
  const data = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  loaded.voices.set(voiceId, data);
  return data;
}

async function runChunks(loaded: LoadedTts, text: string, voice: Float32Array, speed: number): Promise<Float32Array> {
  const parts: Float32Array[] = [];
  for (const chunk of chunkPhonemes(loaded.g2p.phonemize(text))) {
    const ids = kokoroTokenIds(chunk);
    if (ids.length <= 2) continue;
    const feeds = {
      input_ids: new loaded.ort.Tensor("int64", BigInt64Array.from(ids.map((n) => BigInt(n))), [1, ids.length]),
      style: new loaded.ort.Tensor("float32", styleVector(voice, ids.length), [1, KOKORO_STYLE_DIM]),
      speed: new loaded.ort.Tensor("float32", Float32Array.of(speed), [1]),
    };
    const out = await loaded.session.run(feeds);
    const wave = out.waveform ?? out[loaded.session.outputNames[0]!];
    if (!wave) continue;
    const samples = wave.data as Float32Array;
    if (!samples.every(Number.isFinite)) {
      // Seen with half-precision models: on the GPU that's a reason to move to the CPU.
      if (loaded.provider !== "cpu") throw new Error("the model returned invalid audio");
      samples.forEach((x, i) => {
        if (!Number.isFinite(x)) samples[i] = 0;
      });
    }
    parts.push(samples);
  }
  return concatFloat32(parts);
}

async function speak(text: string, voiceId: string, speedRaw: number): Promise<{ sampleRate: number; pcm: Float32Array }> {
  let loaded = await loadTts();
  const voice = voiceData(loaded, voiceId);
  const speed = clampSpeed(speedRaw);
  try {
    return { sampleRate: KOKORO_SAMPLE_RATE, pcm: await runChunks(loaded, text, voice, speed) };
  } catch (e) {
    if (loaded.provider === "cpu") throw e;
    // A GPU that starts but can't run the model (old driver, lost device): carry on on the CPU.
    log(`natural voice failed on ${loaded.provider}, moving to the CPU: ${e instanceof Error ? e.message : String(e)}`);
    await loaded.session.release().catch(() => undefined);
    const session = await createSession(loaded.ort, "cpu");
    loaded = { ...loaded, session, provider: "cpu" };
    tts = Promise.resolve(loaded);
    return { sampleRate: KOKORO_SAMPLE_RATE, pcm: await runChunks(loaded, text, voice, speed) };
  }
}

async function unloadTts(): Promise<void> {
  const current = tts;
  tts = null;
  if (!current) return;
  try {
    await (await current).session.release();
  } catch {
    /* never loaded, or already closed */
  }
}

// ---------------------------------------------------------------- Moonshine

type Recognizer = ((audio: Float32Array) => Promise<{ text: string } | Array<{ text: string }>>) & {
  dispose?: () => Promise<unknown>;
};

let recognizer: Promise<Recognizer> | null = null;

/** Only an install may download (`onProgress` given); otherwise it loads from the cache or fails. */
function loadRecognizer(onProgress?: (pct: number) => void): Promise<Recognizer> {
  if (recognizer) return recognizer;
  recognizer = (async () => {
    const { pipeline } = await import("@huggingface/transformers");
    const files = new Map<string, { loaded: number; total: number }>();
    const asr = await pipeline("automatic-speech-recognition", MOONSHINE_MODEL, {
      revision: MOONSHINE_REVISION,
      dtype: "q8",
      device: "cpu",
      cache_dir: dirs.stt,
      local_files_only: !onProgress,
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
    recognizer = null;
    throw e;
  });
  return recognizer;
}

async function transcribe(pcm: Float32Array): Promise<string> {
  const asr = await loadRecognizer();
  const out = await asr(pcm);
  const first = Array.isArray(out) ? out[0] : out;
  return (first?.text ?? "").trim();
}

async function unloadRecognizer(): Promise<void> {
  const current = recognizer;
  recognizer = null;
  if (!current) return;
  try {
    await (await current).dispose?.();
  } catch {
    /* never loaded, or already closed */
  }
}

// ---------------------------------------------------------------- messages

async function handle(req: VoiceWorkerRequest): Promise<unknown> {
  switch (req.op) {
    case "speak":
      return speak(req.text, req.voice, req.speed);
    case "transcribe":
      return { text: await transcribe(req.pcm) };
    case "installListening":
      await unloadRecognizer();
      await loadRecognizer((pct) => send({ kind: "progress", id: req.id, progress: pct }));
      return { ok: true };
    case "unloadSpeech":
      await unloadTts();
      return { ok: true };
    case "unloadListening":
      await unloadRecognizer();
      return { ok: true };
  }
}

// One request at a time: ORT sessions aren't meant for parallel runs, and each run holds this thread anyway.
let chain: Promise<unknown> = Promise.resolve();

port.on("message", (e: Electron.MessageEvent) => {
  const req = e.data as VoiceWorkerRequest;
  chain = chain.then(() =>
    handle(req).then(
      (result) => send({ kind: "result", id: req.id, ok: true, result }),
      (err: unknown) => send({ kind: "result", id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) }),
    ),
  );
});
