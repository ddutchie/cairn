/**
 * Where voice models live and how they get there.
 *
 * Everything is downloaded on first use into `<userData>/voice/`, never
 * bundled: Kokoro and its voices from Hugging Face, the pronunciation
 * dictionaries out of Misaki's wheel on PyPI (both pinned and hash-checked),
 * and Moonshine through transformers.js's own cache.
 */
import { app } from "electron";
import * as fs from "fs";
import * as path from "path";
import { downloadFile } from "../lib/download-file";
import { computeFileSha256 } from "../runtime/model-manager";
import {
  isKokoroFileSize,
  KOKORO_DOWNLOAD_MB,
  KOKORO_MODEL_FILE,
  KOKORO_REVISION,
  KOKORO_SHA256,
  KOKORO_VOICES,
  kokoroFileUrl,
  kokoroVoiceFile,
} from "../../shared/voice/kokoro";
import type { VoicePackId, VoicePackState, VoicePackStatus } from "../../shared/voice/types";
import { readZipEntry } from "./zip";

/** Misaki 0.7.4 wheel (Apache-2.0): the American English gold and silver dictionaries. */
const MISAKI_WHEEL = {
  url: "https://files.pythonhosted.org/packages/06/e9/f092172a37c0994bf1e57e0d2f3b16bd18f63b98744d6039f18a055c2ad5/misaki-0.7.4-py3-none-any.whl",
  sha256: "f9cf1afc0a2c0e77dadf02ae8203d3a7c312ee67b235d3b658c08367919b17c1",
  entries: { "misaki/data/us_gold.json": "us_gold.json", "misaki/data/us_silver.json": "us_silver.json" },
};

export const MOONSHINE_MODEL = "onnx-community/moonshine-base-ONNX";
/** The exact commit downloaded, so the model can't change under us. transformers.js checks nothing else. */
export const MOONSHINE_REVISION = "b1e9b6aae3c3c7298f10c3798393fdf38e8fbbad";
const MOONSHINE_APPROX_MB = 65;
/** What the listening marker holds once exactly this model is cached. */
const MOONSHINE_PIN = `${MOONSHINE_MODEL}@${MOONSHINE_REVISION}`;

export function voiceDir(): string {
  return path.join(app.getPath("userData"), "voice");
}

export function kokoroDir(): string {
  return path.join(voiceDir(), "kokoro");
}

export function dictionaryDir(): string {
  return path.join(voiceDir(), "dictionary");
}

/** transformers.js cache for Moonshine. */
export function sttCacheDir(): string {
  return path.join(voiceDir(), "stt");
}

function kokoroFiles(): string[] {
  return [KOKORO_MODEL_FILE, ...KOKORO_VOICES.map((v) => kokoroVoiceFile(v.id))];
}

function fileSize(file: string): number {
  try {
    return fs.statSync(file).size;
  } catch {
    return -1;
  }
}

function kokoroFileOk(f: string): boolean {
  return isKokoroFileSize(f, fileSize(path.join(kokoroDir(), f)));
}

/** Written once every Kokoro file has matched its checksum, so status checks don't hash 90 MB each time. */
function kokoroMarker(): string {
  return path.join(kokoroDir(), ".verified");
}

function markerHolds(file: string, pin: string): boolean {
  try {
    return fs.readFileSync(file, "utf8") === pin;
  } catch {
    return false;
  }
}

function speechReady(): boolean {
  const d = dictionaryDir();
  return (
    markerHolds(kokoroMarker(), KOKORO_REVISION) &&
    kokoroFiles().every(kokoroFileOk) &&
    Object.values(MISAKI_WHEEL.entries).every((f) => fs.existsSync(path.join(d, f)))
  );
}

function listeningReady(): boolean {
  // An older download is cached under another revision, which loading (offline) wouldn't find.
  return markerHolds(path.join(sttCacheDir(), ".ready"), MOONSHINE_PIN);
}

export function isPackReady(id: VoicePackId): boolean {
  return id === "speech" ? speechReady() : listeningReady();
}

interface Progress {
  state: VoicePackState;
  progress: number;
  error?: string;
}

const inFlight = new Map<VoicePackId, Progress>();

export function packStatus(id: VoicePackId): VoicePackStatus {
  const approxMb = id === "speech" ? KOKORO_DOWNLOAD_MB + 4 : MOONSHINE_APPROX_MB;
  const live = inFlight.get(id);
  if (live) return { id, approxMb, ...live };
  return { id, approxMb, state: isPackReady(id) ? "ready" : "missing", progress: isPackReady(id) ? 100 : 0 };
}

async function installSpeech(report: (p: number) => void, signal?: AbortSignal): Promise<void> {
  const k = kokoroDir();
  const files = kokoroFiles();
  // Weight progress by rough size: the model is nearly all of it.
  const weight = (f: string) => (f === KOKORO_MODEL_FILE ? 90 : 1);
  const total = files.reduce((n, f) => n + weight(f), 0) + 4;
  let done = 0;
  // The pack isn't verified while it's being checked or repaired: a failed replacement must not
  // leave the old marker vouching for the file it was replacing.
  fs.rmSync(kokoroMarker(), { force: true });
  for (const f of files) {
    const dest = path.join(k, f);
    // A file that's already here is kept only if it is the pinned one.
    if (!kokoroFileOk(f) || computeFileSha256(dest) !== KOKORO_SHA256[f]) {
      await downloadFile(kokoroFileUrl(f), dest, {
        signal,
        onProgress: (loaded, size) => {
          const frac = size > 0 ? loaded / size : 0;
          report(((done + frac * weight(f)) / total) * 100);
        },
      });
      if (!kokoroFileOk(f) || computeFileSha256(dest) !== KOKORO_SHA256[f]) {
        fs.rmSync(dest, { force: true });
        throw new Error(`The natural voice download for ${f} didn't match its checksum. Try again.`);
      }
    }
    done += weight(f);
    report((done / total) * 100);
  }
  fs.writeFileSync(kokoroMarker(), KOKORO_REVISION);

  const d = dictionaryDir();
  if (!Object.values(MISAKI_WHEEL.entries).every((f) => fs.existsSync(path.join(d, f)))) {
    const wheel = path.join(voiceDir(), "misaki.whl");
    await downloadFile(MISAKI_WHEEL.url, wheel, { signal });
    try {
      if (computeFileSha256(wheel) !== MISAKI_WHEEL.sha256) {
        throw new Error("The pronunciation dictionary download didn't match its checksum.");
      }
      const buf = fs.readFileSync(wheel);
      fs.mkdirSync(d, { recursive: true });
      for (const [entry, out] of Object.entries(MISAKI_WHEEL.entries)) {
        const data = readZipEntry(buf, entry);
        if (!data) throw new Error(`The dictionary package is missing ${entry}.`);
        JSON.parse(data.toString("utf8"));
        // Write beside, then rename: a failed write never leaves a half file that looks installed.
        const target = path.join(d, out);
        const temp = `${target}.part`;
        try {
          fs.writeFileSync(temp, data);
          fs.renameSync(temp, target);
        } finally {
          fs.rmSync(temp, { force: true });
        }
      }
    } finally {
      fs.rmSync(wheel, { force: true });
    }
  }
  report(100);
}

async function installListening(report: (p: number) => void): Promise<void> {
  const { loadRecognizer } = await import("./stt");
  await loadRecognizer(report, true);
  fs.writeFileSync(path.join(sttCacheDir(), ".ready"), MOONSHINE_PIN);
  report(100);
}

/** Download a pack; progress goes to `onProgress`. Safe to call twice (joins the first). */
const running = new Map<VoicePackId, Promise<void>>();

export function installPack(id: VoicePackId, onProgress: (p: Progress) => void): Promise<void> {
  const existing = running.get(id);
  if (existing) return existing;
  const set = (p: Progress) => {
    inFlight.set(id, p);
    onProgress(p);
  };
  let last = -1;
  const report = (pct: number) => {
    const rounded = Math.max(0, Math.min(100, Math.round(pct)));
    if (rounded === last) return;
    last = rounded;
    set({ state: "downloading", progress: rounded });
  };
  set({ state: "downloading", progress: 0 });
  const job = (id === "speech" ? installSpeech(report) : installListening(report))
    .then(() => {
      inFlight.delete(id);
      onProgress({ state: "ready", progress: 100 });
    })
    .catch((e: unknown) => {
      const error = e instanceof Error ? e.message : String(e);
      inFlight.set(id, { state: "error", progress: 0, error });
      onProgress({ state: "error", progress: 0, error });
      throw e;
    })
    .finally(() => running.delete(id));
  running.set(id, job);
  return job;
}

export function isInstalling(id: VoicePackId): boolean {
  return running.has(id);
}

export function removePack(id: VoicePackId): void {
  if (running.has(id)) throw new Error("That voice download is still running.");
  inFlight.delete(id);
  if (id === "speech") {
    fs.rmSync(kokoroDir(), { recursive: true, force: true });
    fs.rmSync(dictionaryDir(), { recursive: true, force: true });
  } else {
    fs.rmSync(sttCacheDir(), { recursive: true, force: true });
  }
}
