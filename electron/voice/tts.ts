/**
 * Kokoro-82M text to speech on onnxruntime-node, in the main process.
 *
 * Text comes in already speakable (numbers as words, no markdown). The
 * dictionary turns it into phonemes, Kokoro's own vocabulary turns those into
 * ids, and each chunk is synthesised with the voice's style vector for its
 * length. Loaded lazily on the first sentence and kept for the session.
 */
import * as fs from "fs";
import * as path from "path";
import type * as Ort from "onnxruntime-node";
import { EnglishG2P, mergeLexicons, type Lexicon } from "../../shared/voice/g2p-en";
import {
  chunkPhonemes,
  clampSpeed,
  isKokoroVoice,
  KOKORO_MODEL_FILE,
  KOKORO_SAMPLE_RATE,
  KOKORO_STYLE_DIM,
  KOKORO_VOICE_BYTES,
  kokoroTokenIds,
  kokoroVoiceFile,
  styleVector,
  DEFAULT_KOKORO_VOICE,
} from "../../shared/voice/kokoro";
import { concatFloat32 } from "../../shared/voice/pcm";
import type { VoiceSpeakRequest, VoiceSpeakResult } from "../../shared/voice/types";
import { dictionaryDir, isPackReady, kokoroDir } from "./assets";

interface LoadedTts {
  ort: typeof Ort;
  session: Ort.InferenceSession;
  g2p: EnglishG2P;
  voices: Map<string, Float32Array>;
}

let loading: Promise<LoadedTts> | null = null;

function readLexicon(file: string): Lexicon {
  return JSON.parse(fs.readFileSync(path.join(dictionaryDir(), file), "utf8")) as Lexicon;
}

function loadTts(): Promise<LoadedTts> {
  if (loading) return loading;
  loading = (async () => {
    if (!isPackReady("speech")) throw new Error("The natural voice isn't downloaded yet.");
    const ort = await import("onnxruntime-node");
    const session = await ort.InferenceSession.create(path.join(kokoroDir(), KOKORO_MODEL_FILE), {
      executionProviders: ["cpu"],
      graphOptimizationLevel: "all",
    });
    const g2p = new EnglishG2P(mergeLexicons(readLexicon("us_gold.json"), readLexicon("us_silver.json")));
    return { ort, session, g2p, voices: new Map() };
  })().catch((e: unknown) => {
    loading = null;
    throw e;
  });
  return loading;
}

function voiceData(tts: LoadedTts, id: string): Float32Array {
  const voiceId = isKokoroVoice(id) ? id : DEFAULT_KOKORO_VOICE;
  const cached = tts.voices.get(voiceId);
  if (cached) return cached;
  const buf = fs.readFileSync(path.join(kokoroDir(), kokoroVoiceFile(voiceId)));
  if (buf.byteLength !== KOKORO_VOICE_BYTES) throw new Error(`Voice ${voiceId} looks damaged.`);
  const data = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  tts.voices.set(voiceId, data);
  return data;
}

/** Synthesis runs one at a time; ORT sessions aren't meant for parallel runs here. */
let queue: Promise<unknown> = Promise.resolve();
/** Removals run one at a time; no new work starts until every pending one has finished. */
let removals: Promise<unknown> = Promise.resolve();
let removing = 0;

export function speak(req: VoiceSpeakRequest): Promise<VoiceSpeakResult> {
  if (removing > 0) return Promise.reject(new Error("The natural voice is being removed."));
  const job = queue.then(async () => {
    const tts = await loadTts();
    const voice = voiceData(tts, req.voice);
    const speed = clampSpeed(req.speed);
    const parts: Float32Array[] = [];
    for (const chunk of chunkPhonemes(tts.g2p.phonemize(req.text))) {
      const ids = kokoroTokenIds(chunk);
      if (ids.length <= 2) continue;
      const feeds = {
        input_ids: new tts.ort.Tensor("int64", BigInt64Array.from(ids.map((n) => BigInt(n))), [1, ids.length]),
        style: new tts.ort.Tensor("float32", styleVector(voice, ids.length), [1, KOKORO_STYLE_DIM]),
        speed: new tts.ort.Tensor("float32", Float32Array.of(speed), [1]),
      };
      const out = await tts.session.run(feeds);
      const wave = out.waveform ?? out[tts.session.outputNames[0]!];
      if (wave) parts.push(wave.data as Float32Array);
    }
    return { sampleRate: KOKORO_SAMPLE_RATE, pcm: concatFloat32(parts) };
  });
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
    const current = loading;
    loading = null;
    if (current) {
      try {
        await (await current).session.release();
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
