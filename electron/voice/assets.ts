/**
 * Where voice models live and how they get there.
 *
 * Everything is downloaded on first use into `<userData>/voice/`, never
 * bundled. The natural voice is Phonon on Macs with Apple silicon (its model
 * from Phonon's release, as on iPhone) and Kokoro elsewhere (Kokoro and its
 * voices from Hugging Face, the pronunciation dictionaries out of Misaki's
 * wheel on PyPI); all pinned and hash-checked. Moonshine comes through
 * transformers.js's own cache.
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
  KOKORO_OLD_MODEL_FILES,
  KOKORO_REVISION,
  KOKORO_SHA256,
  KOKORO_VOICES,
  kokoroFileUrl,
  kokoroVoiceFile,
} from "../../shared/voice/kokoro";
import { G2P_GUESS_FILE } from "../../shared/voice/g2p-guess";
import { PHONON_MODEL_MB, PHONON_MODEL_SHA256, PHONON_MODEL_URL } from "../../shared/voice/phonon";
import type { NaturalVoiceEngine, VoicePackId, VoicePackState, VoicePackStatus } from "../../shared/voice/types";
import { extractZip, readZipEntry } from "./zip";
import { MOONSHINE_MODEL, MOONSHINE_REVISION } from "./moonshine-pin";

export { MOONSHINE_MODEL, MOONSHINE_REVISION };

/** Misaki 0.7.4 wheel (Apache-2.0): the American English gold and silver dictionaries. */
const MISAKI_WHEEL = {
  url: "https://files.pythonhosted.org/packages/06/e9/f092172a37c0994bf1e57e0d2f3b16bd18f63b98744d6039f18a055c2ad5/misaki-0.7.4-py3-none-any.whl",
  sha256: "f9cf1afc0a2c0e77dadf02ae8203d3a7c312ee67b235d3b658c08367919b17c1",
  entries: { "misaki/data/us_gold.json": "us_gold.json", "misaki/data/us_silver.json": "us_silver.json" },
};

/**
 * g2p_en 2.1.0 wheel (Apache-2.0): its small model guesses how to say words the
 * dictionaries lack, such as names, which would otherwise be spelled out.
 */
const G2P_EN_WHEEL = {
  url: "https://files.pythonhosted.org/packages/d7/d9/b77dc634a7a0c0c97716ba97dd0a28cbfa6267c96f359c4f27ed71cbd284/g2p_en-2.1.0-py3-none-any.whl",
  sha256: "2a7aabf1fc7f270fcc3349881407988c9245173c2413debbe5432f4a4f31319f",
  entry: "g2p_en/checkpoint20.npz",
};

const MOONSHINE_APPROX_MB = 65;
/** What the listening marker holds once exactly this model is cached. */
const MOONSHINE_PIN = `${MOONSHINE_MODEL}@${MOONSHINE_REVISION}`;

export function voiceDir(): string {
  return path.join(app.getPath("userData"), "voice");
}

/**
 * The cairn-phonon helper, built only for macOS on Apple silicon
 * (scripts/build-phonon-mac.js). Null where there is none.
 */
export function phononHelperPath(): string | null {
  if (process.platform !== "darwin" || process.arch !== "arm64") return null;
  // The helper is built for macOS 15 and won't start on older releases, which keep Kokoro.
  if (Number(process.getSystemVersion().split(".")[0]) < 15) return null;
  const file = app.isPackaged
    ? path.join(process.resourcesPath, "app.asar.unpacked", "electron-native", "arm64", "cairn-phonon")
    : path.join(__dirname, "..", "electron-native", "arm64", "cairn-phonon");
  return fs.existsSync(file) ? file : null;
}

/**
 * Which model the natural voice is on this computer: Phonon where its helper
 * runs (as on iPhone), Kokoro elsewhere. `CAIRN_VOICE_ENGINE=kokoro` forces
 * Kokoro, for comparing the two on a Mac.
 */
export function naturalEngine(): NaturalVoiceEngine {
  if (process.env.CAIRN_VOICE_ENGINE === "kokoro") return "kokoro";
  return phononHelperPath() ? "phonon" : "kokoro";
}

export function phononDir(): string {
  return path.join(voiceDir(), "phonon");
}

/** The unpacked Phonon model; compiled Core ML models are kept beside it. */
export function phononModelDir(): string {
  return path.join(phononDir(), "model");
}

/** Written once the Phonon archive matched its checksum and was fully unpacked. */
function phononMarker(): string {
  return path.join(phononDir(), ".verified");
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

/** What the Kokoro marker holds: the revision and the model file, so an older model isn't taken for this one. */
const KOKORO_PIN = `${KOKORO_REVISION}:${KOKORO_MODEL_FILE}`;

function kokoroReady(): boolean {
  const d = dictionaryDir();
  return (
    markerHolds(kokoroMarker(), KOKORO_PIN) &&
    kokoroFiles().every(kokoroFileOk) &&
    [...Object.values(MISAKI_WHEEL.entries), G2P_GUESS_FILE].every((f) => fs.existsSync(path.join(d, f)))
  );
}

function phononReady(): boolean {
  return markerHolds(phononMarker(), PHONON_MODEL_SHA256) && fs.existsSync(path.join(phononModelDir(), "bundle.json"));
}

function speechReady(): boolean {
  return naturalEngine() === "phonon" ? phononReady() : kokoroReady();
}

/** A Kokoro model from an earlier version is still here (shown as an update, not a fresh download). */
function hasOldKokoro(): boolean {
  return KOKORO_OLD_MODEL_FILES.some((f) => fs.existsSync(path.join(kokoroDir(), f)));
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
  if (id === "listening") {
    const live = inFlight.get(id);
    const base = { id, approxMb: MOONSHINE_APPROX_MB };
    if (live) return { ...base, ...live };
    const ready = isPackReady(id);
    return { ...base, state: ready ? "ready" : "missing", progress: ready ? 100 : 0 };
  }
  const engine = naturalEngine();
  const approxMb = engine === "phonon" ? PHONON_MODEL_MB : KOKORO_DOWNLOAD_MB + 7; // + dictionaries and the guesser
  const base = { id, approxMb, engine };
  const live = inFlight.get(id);
  if (live) return { ...base, ...live };
  const ready = speechReady();
  const update = !ready && engine === "kokoro" && hasOldKokoro();
  return { ...base, state: ready ? "ready" : "missing", progress: ready ? 100 : 0, ...(update ? { update } : {}) };
}

function installSpeech(report: (p: number) => void, signal?: AbortSignal): Promise<void> {
  return naturalEngine() === "phonon" ? installPhonon(report, signal) : installKokoro(report, signal);
}

async function installPhonon(report: (p: number) => void, signal?: AbortSignal): Promise<void> {
  const dir = phononDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.rmSync(phononMarker(), { force: true });
  const zip = path.join(dir, "model.zip");
  const staging = path.join(dir, "model.partial");
  try {
    await downloadFile(PHONON_MODEL_URL, zip, {
      signal,
      onProgress: (loaded, size) => report(size > 0 ? (loaded / size) * 85 : 0),
    });
    if (computeFileSha256(zip) !== PHONON_MODEL_SHA256) {
      throw new Error("The natural voice download didn't match its checksum. Try again.");
    }
    // Unpacked beside the destination and renamed, so a half-unpacked model never looks installed.
    fs.rmSync(staging, { recursive: true, force: true });
    extractZip(fs.readFileSync(zip), staging, { stripTopFolder: true });
    report(90);
    // Speech is held off from here until the new model is in place and loaded: the helper
    // lets the old model go first, and nothing can reload it while the folder is swapped.
    const { unloadTts } = await import("./tts");
    const { loadPhonon } = await import("./phonon");
    await unloadTts(async () => {
      fs.rmSync(phononModelDir(), { recursive: true, force: true });
      fs.renameSync(staging, phononModelDir());
      // Compile the Core ML models for this Mac now (a few seconds), not in the first conversation.
      await loadPhonon();
    });
  } finally {
    fs.rmSync(zip, { force: true });
    fs.rmSync(staging, { recursive: true, force: true });
  }
  fs.writeFileSync(phononMarker(), PHONON_MODEL_SHA256);
  // Kokoro from before Phonon came to the Mac is no longer used here.
  fs.rmSync(kokoroDir(), { recursive: true, force: true });
  fs.rmSync(dictionaryDir(), { recursive: true, force: true });
  report(100);
}

async function installKokoro(report: (p: number) => void, signal?: AbortSignal): Promise<void> {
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
  fs.writeFileSync(kokoroMarker(), KOKORO_PIN);
  for (const old of KOKORO_OLD_MODEL_FILES) fs.rmSync(path.join(k, old), { force: true });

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
  if (!fs.existsSync(path.join(d, G2P_GUESS_FILE))) {
    const wheel = path.join(voiceDir(), "g2p_en.whl");
    await downloadFile(G2P_EN_WHEEL.url, wheel, { signal });
    try {
      if (computeFileSha256(wheel) !== G2P_EN_WHEEL.sha256) {
        throw new Error("The pronunciation model download didn't match its checksum.");
      }
      const data = readZipEntry(fs.readFileSync(wheel), G2P_EN_WHEEL.entry);
      if (!data) throw new Error(`The pronunciation package is missing ${G2P_EN_WHEEL.entry}.`);
      fs.mkdirSync(d, { recursive: true });
      const target = path.join(d, G2P_GUESS_FILE);
      const temp = `${target}.part`;
      try {
        fs.writeFileSync(temp, data);
        fs.renameSync(temp, target);
      } finally {
        fs.rmSync(temp, { force: true });
      }
    } finally {
      fs.rmSync(wheel, { force: true });
    }
  }
  report(100);
}

async function installListening(report: (p: number) => void): Promise<void> {
  const { installRecognizer } = await import("./stt");
  await installRecognizer(report);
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
    fs.rmSync(phononDir(), { recursive: true, force: true });
    fs.rmSync(kokoroDir(), { recursive: true, force: true });
    fs.rmSync(dictionaryDir(), { recursive: true, force: true });
  } else {
    fs.rmSync(sttCacheDir(), { recursive: true, force: true });
  }
}
