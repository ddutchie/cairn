/**
 * The natural voice on iPhone: Phonon, run on the phone's Neural Engine.
 *
 * It's downloaded from AI settings into the app's documents under
 * `voice/phonon/`: one archive from Phonon's own release, pinned and checked
 * against its SHA-256, then unpacked. Until it's there the system voice speaks,
 * which needs nothing.
 */
import { useSyncExternalStore } from "react";
import { Directory, File, Paths } from "expo-file-system";

import { PhononTts } from "@modules/phonon-tts";

import { pcmFromBytes } from "./pcm-bytes";
import { DEFAULT_NATURAL_VOICE, isNaturalVoiceId, NATURAL_SAMPLE_RATE } from "./phonon-voices";

/** Rough size shown before downloading. */
export const NATURAL_VOICE_MB = 94;

const MODEL_URL = "https://github.com/gradium-ai/xn-ptts/releases/download/v0.8.4/phonon-31m-en-coreml.zip";
const MODEL_SHA256 = "843f9b39bed2068861777b121f12b9a233c2595d0175317ed2f12c55ea78217f";

const modelDir = (): Directory => new Directory(Paths.document, "voice", "phonon");

/** A `file://` URI as the plain path native code wants. */
const pathOf = (entry: File | Directory): string => decodeURIComponent(entry.uri.replace(/^file:\/\//, "")).replace(/\/$/, "");

/** Whether the model is on the phone and ready to use. */
export function isNaturalVoiceInstalled(): boolean {
  // The folder is there before the download has finished loading it for the first
  // time, and unloading afterwards would pull it out from under a conversation.
  if (!PhononTts || download?.state === "downloading") return false;
  try {
    // The folder only gets its name once the archive has been checked and fully unpacked.
    return new File(modelDir(), "bundle.json").exists;
  } catch {
    return false;
  }
}

/** The voice this replaced left about 100 MB behind on phones that had it. */
function deleteOldVoice(): void {
  try {
    const old = new Directory(Paths.document, "voice", "kokoro");
    if (old.exists) old.delete();
  } catch {
    /* nothing depends on it going */
  }
}

deleteOldVoice();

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

/** Download the voice and get it ready. Resolves true once it can be used. */
export async function downloadNaturalVoice(): Promise<boolean> {
  if (!PhononTts || current().state === "downloading") return false;
  publish({ state: "downloading", progress: 0 });
  const archive = new File(Paths.cache, "natural-voice.zip");
  try {
    deleteOldVoice();
    let shown = 0;
    await File.downloadFileAsync(MODEL_URL, archive, {
      idempotent: true,
      onProgress: ({ bytesWritten, totalBytes }) => {
        const progress = totalBytes > 0 ? Math.floor((bytesWritten / totalBytes) * 90) : 0;
        if (progress > shown) publish({ state: "downloading", progress: (shown = progress) });
      },
    });
    new Directory(Paths.document, "voice").create({ intermediates: true, idempotent: true });
    await PhononTts.install(pathOf(archive), MODEL_SHA256, pathOf(modelDir()));
    publish({ state: "downloading", progress: 95 });
    // The first load compiles the models for this phone, which takes a while: do it now,
    // not in front of the first sentence.
    try {
      await PhononTts.load(pathOf(modelDir()));
      await PhononTts.unload();
    } catch (e) {
      modelDir().delete();
      throw e;
    }
    publish({ state: "ready", progress: 100 });
    return true;
  } catch (e) {
    publish({ state: "error", progress: 0, error: e instanceof Error ? e.message : String(e) });
    return false;
  } finally {
    // Tidying up mustn't turn a finished download into a failure.
    try {
      if (archive.exists) archive.delete();
    } catch {
      /* it's in the cache folder; iOS clears that */
    }
  }
}

/** Delete the downloaded voice; the system voice takes over. */
export function removeNaturalVoice(): void {
  if (current().state === "downloading") return;
  unloadNaturalVoice();
  deleteOldVoice();
  const dir = modelDir();
  if (dir.exists) dir.delete();
  publish({ state: "missing", progress: 0 });
}

let loading: Promise<void> | null = null;
/** The latest unload. A load started before it finishes would be thrown away by it. */
let unloading: Promise<unknown> = Promise.resolve();
/** Bumped when the session ends: sentences queued before that are dropped rather than loading the model again. */
let generation = 0;

const UNLOADED = "The natural voice was unloaded.";

async function ensureLoaded(): Promise<void> {
  if (!PhononTts) throw new Error("The natural voice isn't in this build.");
  // The load's promise is the record of readiness: it's cleared on unload and when a load fails.
  const gen = generation;
  const native = PhononTts;
  loading ??= unloading
    .then(() => native.load(pathOf(modelDir())))
    .catch((e: unknown) => {
      // A stale load's failure mustn't clear what a newer one has set up.
      if (gen === generation) loading = null;
      throw e;
    });
  await loading;
}

/** Synthesis runs one sentence at a time. */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Speak `text`: mono float32 PCM at 24 kHz. A sentence nobody will hear
 * (`unwanted`, once the reply is interrupted) is skipped, so the next reply
 * doesn't wait behind it. `onMade` hears how long the sentence took to make
 * (from its turn in the queue) and how long it lasts.
 */
export function synthesizeNatural(
  text: string,
  voiceId: string,
  unwanted?: () => boolean,
  onMade?: (audioMs: number, madeMs: number) => void,
): Promise<Float32Array> {
  const gen = generation;
  const stopIfUnwanted = () => {
    if (gen !== generation) throw new Error(UNLOADED);
    if (unwanted?.()) throw new Error("The reply was interrupted.");
  };
  const job = queue.then(async () => {
    stopIfUnwanted();
    await ensureLoaded();
    stopIfUnwanted();
    const voice = isNaturalVoiceId(voiceId) ? voiceId : DEFAULT_NATURAL_VOICE;
    const startedAt = Date.now();
    const bytes = await PhononTts!.synthesize(text, voice);
    // End or an interruption may have come while the sentence was being made.
    stopIfUnwanted();
    const pcm = pcmFromBytes(bytes);
    onMade?.((pcm.length / NATURAL_SAMPLE_RATE) * 1000, Date.now() - startedAt);
    return pcm;
  });
  queue = job.catch(() => undefined);
  return job;
}

/** Free the model's memory when the voice session ends. */
export function unloadNaturalVoice(): void {
  generation += 1;
  queue = Promise.resolve();
  loading = null;
  unloading = PhononTts?.unload().catch(() => {}) ?? Promise.resolve();
}
