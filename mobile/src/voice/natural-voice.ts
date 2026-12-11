/**
 * The natural voice on iPhone: Kokoro, converted to Core ML, run on the phone.
 *
 * Nothing downloads it yet: Kokoro has no published Core ML build to pin, so
 * the model has to be converted with Xcode's tools and copied in. It's looked
 * for in the app's documents under `voice/kokoro/`:
 *
 *   Kokoro.mlmodelc/          the compiled model
 *   voices/<voice>.bin        the voice files the desktop downloads
 *   us_gold.json, us_silver.json   the pronunciation dictionaries
 *
 * Until those are there the system voice speaks, which needs nothing.
 */
import { Directory, File, Paths } from "expo-file-system";

import { KokoroTts } from "@modules/kokoro-tts";
import { EnglishG2P, mergeLexicons, type Lexicon } from "@cairn/shared/voice/g2p-en";
import { clampSpeed, DEFAULT_KOKORO_VOICE, isKokoroVoice, KOKORO_VOICE_BYTES, kokoroVoiceFile } from "@cairn/shared/voice/kokoro";
import { concatFloat32 } from "@cairn/shared/voice/pcm";

import { kokoroChunks, pcmFromBytes } from "./kokoro-chunks";

const MODEL = "Kokoro.mlmodelc";

function kokoroDir(): Directory {
  return new Directory(Paths.document, "voice", "kokoro");
}

/** Whether the model, the dictionaries and the default voice are all on the phone. */
export function isNaturalVoiceInstalled(): boolean {
  if (!KokoroTts) return false;
  try {
    const dir = kokoroDir();
    return (
      new Directory(dir, MODEL).exists &&
      new File(dir, "us_gold.json").exists &&
      new File(dir, "us_silver.json").exists &&
      new File(dir, kokoroVoiceFile(DEFAULT_KOKORO_VOICE)).exists
    );
  } catch {
    return false;
  }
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
    await KokoroTts!.load(decodeURIComponent(new Directory(dir, MODEL).uri.replace(/^file:\/\//, "")));
    // Ended while the model loaded: let it go again.
    if (gen !== generation) {
      KokoroTts!.unload();
      throw new Error(UNLOADED);
    }
  })().catch((e: unknown) => {
    loading = null;
    g2p = null;
    throw e;
  });
  await loading;
}

async function voiceData(id: string): Promise<Float32Array> {
  const voiceId = isKokoroVoice(id) ? id : DEFAULT_KOKORO_VOICE;
  const cached = voices.get(voiceId);
  if (cached) return cached;
  const buf = await new File(kokoroDir(), kokoroVoiceFile(voiceId)).arrayBuffer();
  if (buf.byteLength !== KOKORO_VOICE_BYTES) throw new Error(`Voice ${voiceId} looks damaged.`);
  const data = new Float32Array(buf);
  voices.set(voiceId, data);
  return data;
}

/** Synthesis runs one sentence at a time. */
let queue: Promise<unknown> = Promise.resolve();

/** Speak `text` with Kokoro: mono float32 PCM at 24 kHz. */
export function synthesizeNatural(text: string, voiceId: string, speed: number): Promise<Float32Array> {
  const gen = generation;
  const job = queue.then(async () => {
    if (gen !== generation) throw new Error(UNLOADED);
    await ensureLoaded();
    const voice = await voiceData(voiceId);
    const parts: Float32Array[] = [];
    for (const chunk of kokoroChunks(text, g2p!, voice)) {
      parts.push(pcmFromBytes(await KokoroTts!.synthesize(chunk.ids, chunk.style, clampSpeed(speed))));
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
