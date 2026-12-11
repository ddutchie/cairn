/**
 * The natural voice on iPhone: Kokoro, run on the phone with ONNX Runtime.
 *
 * It's downloaded from AI settings into the app's documents under
 * `voice/kokoro/`: the same model and voice file the desktop uses, and the
 * pronunciation dictionaries. Each file is pinned and checked against its
 * SHA-256. Until it's there the system voice speaks, which needs nothing.
 */
import { useSyncExternalStore } from "react";
import { Directory, File, Paths } from "expo-file-system";

import { KokoroTts } from "@modules/kokoro-tts";
import { EnglishG2P, mergeLexicons, type Lexicon } from "@cairn/shared/voice/g2p-en";
import {
  clampSpeed,
  DEFAULT_KOKORO_VOICE,
  isKokoroVoice,
  KOKORO_MODEL_FILE,
  KOKORO_SHA256,
  KOKORO_VOICE_BYTES,
  KOKORO_VOICES,
  kokoroFileUrl,
  kokoroVoiceFile,
  MISAKI_DICTIONARIES,
} from "@cairn/shared/voice/kokoro";
import { concatFloat32 } from "@cairn/shared/voice/pcm";

import { kokoroChunks, pcmFromBytes } from "./kokoro-chunks";

/** Rough size shown before downloading. */
export const NATURAL_VOICE_MB = 101;

function kokoroDir(): Directory {
  return new Directory(Paths.document, "voice", "kokoro");
}

/** A `file://` URI as the plain path native code wants. */
const pathOf = (file: File): string => decodeURIComponent(file.uri.replace(/^file:\/\//, ""));

/** What the download fetches: where from, where to, its checksum and its share of the progress bar. */
function downloads(): { url: string; name: string; sha256: string; weight: number }[] {
  // Every voice: they're half a megabyte each, so switching never waits on a download.
  const voices = KOKORO_VOICES.map((v) => kokoroVoiceFile(v.id));
  return [
    { url: kokoroFileUrl(KOKORO_MODEL_FILE), name: KOKORO_MODEL_FILE, sha256: KOKORO_SHA256[KOKORO_MODEL_FILE]!, weight: 92 },
    ...voices.map((name) => ({ url: kokoroFileUrl(name), name, sha256: KOKORO_SHA256[name]!, weight: 0.5 })),
    ...MISAKI_DICTIONARIES.map((d) => ({ url: d.url, name: d.file, sha256: d.sha256, weight: 3 })),
  ];
}

/** Whether the model, the dictionaries and the voices are all on the phone. */
export function isNaturalVoiceInstalled(): boolean {
  if (!KokoroTts) return false;
  try {
    // A file only gets its name once its checksum has passed.
    return downloads().every((d) => new File(kokoroDir(), d.name).exists);
  } catch {
    return false;
  }
}

export interface NaturalVoiceDownload {
  state: "missing" | "downloading" | "ready" | "error";
  /** 0–100 while downloading. */
  progress: number;
  error?: string;
}

let download: NaturalVoiceDownload | null = null;
const watchers = new Set<() => void>();

function current(): NaturalVoiceDownload {
  download ??= isNaturalVoiceInstalled() ? { state: "ready", progress: 100 } : { state: "missing", progress: 0 };
  return download;
}

function publish(next: NaturalVoiceDownload): void {
  download = next;
  watchers.forEach((w) => w());
}

export function useNaturalVoiceDownload(): NaturalVoiceDownload {
  return useSyncExternalStore(
    (w) => {
      watchers.add(w);
      return () => {
        watchers.delete(w);
      };
    },
    current,
    current,
  );
}

/** Download whatever is missing. Resolves true once the voice is ready to use. */
export async function downloadNaturalVoice(): Promise<boolean> {
  if (!KokoroTts || current().state === "downloading") return false;
  publish({ state: "downloading", progress: 0 });
  try {
    const files = downloads();
    const total = files.reduce((n, f) => n + f.weight, 0);
    let done = 0;
    let shown = 0;
    const report = (units: number) => {
      const progress = Math.min(99, Math.floor((units / total) * 100));
      if (progress > shown) publish({ state: "downloading", progress: (shown = progress) });
    };
    for (const f of files) {
      const dest = new File(kokoroDir(), f.name);
      if (!dest.exists) {
        dest.parentDirectory.create({ intermediates: true, idempotent: true });
        const part = new File(kokoroDir(), `${f.name}.part`);
        try {
          await File.downloadFileAsync(f.url, part, {
            idempotent: true,
            onProgress: ({ bytesWritten, totalBytes }) => {
              if (totalBytes > 0) report(done + (bytesWritten / totalBytes) * f.weight);
            },
          });
          if ((await KokoroTts.sha256(pathOf(part))) !== f.sha256) {
            throw new Error("The download didn't match its checksum.");
          }
          await part.move(dest);
        } finally {
          const leftover = new File(kokoroDir(), `${f.name}.part`);
          if (leftover.exists) leftover.delete();
        }
      }
      done += f.weight;
      report(done);
    }
    publish({ state: "ready", progress: 100 });
    return true;
  } catch (e) {
    publish({ state: "error", progress: 0, error: e instanceof Error ? e.message : String(e) });
    return false;
  }
}

/** Delete the downloaded voice; the system voice takes over. */
export function removeNaturalVoice(): void {
  if (current().state === "downloading") return;
  unloadNaturalVoice();
  const dir = kokoroDir();
  if (dir.exists) dir.delete();
  publish({ state: "missing", progress: 0 });
}

let g2p: EnglishG2P | null = null;
let loading: Promise<void> | null = null;
/** Bumped when the session ends: sentences queued before that are dropped rather than loading the model again. */
let generation = 0;

const UNLOADED = "The natural voice was unloaded.";
const voices = new Map<string, Float32Array>();

async function ensureLoaded(): Promise<void> {
  if (!KokoroTts) throw new Error("The natural voice isn't in this build.");
  if (g2p && KokoroTts.isLoaded()) return;
  const gen = generation;
  loading ??= (async () => {
    const dir = kokoroDir();
    const read = async (name: string) => JSON.parse(await new File(dir, name).text()) as Lexicon;
    const lexicon = mergeLexicons(await read("us_gold.json"), await read("us_silver.json"));
    if (gen !== generation) throw new Error(UNLOADED);
    g2p = new EnglishG2P(lexicon);
    await KokoroTts!.load(pathOf(new File(dir, KOKORO_MODEL_FILE)));
    // Ended while the model loaded. The unload End asked for runs after this load on the module's
    // queue, so there's nothing to free here, and a newer session's model must be left alone.
    if (gen !== generation) throw new Error(UNLOADED);
  })().catch((e: unknown) => {
    // A stale load's failure mustn't clear what a newer one has set up.
    if (gen === generation) {
      loading = null;
      g2p = null;
    }
    throw e;
  });
  await loading;
}

async function voiceData(id: string): Promise<Float32Array> {
  const voiceId = isKokoroVoice(id) ? id : DEFAULT_KOKORO_VOICE;
  const gen = generation;
  const cached = voices.get(voiceId);
  if (cached) return cached;
  const buf = await new File(kokoroDir(), kokoroVoiceFile(voiceId)).arrayBuffer();
  if (buf.byteLength !== KOKORO_VOICE_BYTES) throw new Error(`Voice ${voiceId} looks damaged.`);
  const data = new Float32Array(buf);
  // Unloaded while it was being read: don't put it back in the cache.
  if (gen === generation) voices.set(voiceId, data);
  return data;
}

/** Synthesis runs one sentence at a time. */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Speak `text` with Kokoro: mono float32 PCM at 24 kHz. A sentence nobody will
 * hear (`unwanted`, once the reply is interrupted) is skipped, so the next
 * reply doesn't wait behind it.
 */
export function synthesizeNatural(text: string, voiceId: string, speed: number, unwanted?: () => boolean): Promise<Float32Array> {
  const gen = generation;
  const stopIfUnwanted = () => {
    if (gen !== generation) throw new Error(UNLOADED);
    if (unwanted?.()) throw new Error("The reply was interrupted.");
  };
  const job = queue.then(async () => {
    stopIfUnwanted();
    await ensureLoaded();
    stopIfUnwanted();
    const voice = await voiceData(voiceId);
    // End may have run during the read and cleared the phonemizer.
    stopIfUnwanted();
    const parts: Float32Array[] = [];
    for (const chunk of kokoroChunks(text, g2p!, voice)) {
      // Checked before each piece: an interrupted reply mustn't hold up the next one.
      stopIfUnwanted();
      const bytes = await KokoroTts!.synthesize(chunk.ids, chunk.style, clampSpeed(speed));
      stopIfUnwanted();
      parts.push(pcmFromBytes(bytes));
    }
    return concatFloat32(parts);
  });
  queue = job.catch(() => undefined);
  return job;
}

/** Free the model's memory when the voice session ends. */
export function unloadNaturalVoice(): void {
  generation += 1;
  queue = Promise.resolve();
  KokoroTts?.unload();
  loading = null;
  g2p = null;
  voices.clear();
}
