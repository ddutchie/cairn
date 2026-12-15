/**
 * Voice mode benchmark: Kokoro speech and Moonshine listening, run the way the
 * app runs them (same models, same G2P, same chunking), across model variants,
 * ONNX Runtime thread settings and execution providers.
 *
 * It also measures how long the Node event loop is blocked while each model
 * runs. In the app that loop is Electron's main process, so a long block is a
 * frozen window. "worker" mode runs the app's current setup in a worker thread
 * to show what moving it off the main thread buys.
 *
 * Bundled and launched by `scripts/bench-voice.mjs`; see `npm run bench:voice -- --help`.
 */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { execFileSync } from "child_process";
import { monitorEventLoopDelay, performance } from "perf_hooks";
import { isMainThread, parentPort, Worker, workerData } from "worker_threads";
import type * as Ort from "onnxruntime-node";
import {
  EnglishG2P,
  mergeLexicons,
  type Lexicon,
} from "../../shared/voice/g2p-en";
import {
  chunkPhonemes,
  DEFAULT_KOKORO_VOICE,
  KOKORO_MODEL_FILE,
  KOKORO_REVISION,
  KOKORO_SAMPLE_RATE,
  KOKORO_STYLE_DIM,
  kokoroFileUrl,
  kokoroTokenIds,
  kokoroVoiceFile,
  styleVector,
} from "../../shared/voice/kokoro";
import { concatFloat32, resample } from "../../shared/voice/pcm";

// Kept in step with electron/voice/assets.ts (that module imports electron, so it can't load here).
const MOONSHINE_MODEL = "onnx-community/moonshine-base-ONNX";
const MOONSHINE_REVISION = "b1e9b6aae3c3c7298f10c3798393fdf38e8fbbad";

/** Kokoro exports at the pinned revision. q8 is what the app ships. */
const KOKORO_VARIANTS: Record<string, string> = {
  q8: KOKORO_MODEL_FILE,
  fp16: "onnx/model_fp16.onnx",
  fp32: "onnx/model.onnx",
};

/** Sentences shaped like spoken replies: short acknowledgements up to long explanations. */
const SENTENCES = [
  "Sure, I can do that.",
  "I moved the card to review and left a note on what changed.",
  "The build failed because the type checker found two errors in the settings view.",
  "You have three meetings today, and the first one starts at half past nine with the design team.",
  "Done.",
  "I looked through the project notes, and the decision to drop the old dashboard was made in October, mostly because nobody opened it after the Today view arrived.",
  "Want me to open a pull request for it?",
  "The slowest part is the graph layout, which spends most of its time measuring labels before it draws anything on screen.",
];

// ---------------------------------------------------------------- options

interface Options {
  voiceDir: string;
  modelsDir: string;
  outDir: string;
  variants: string[];
  threads: string[];
  spin: string[];
  eps: string[];
  repeat: number;
  download: boolean;
  stt: boolean;
  worker: boolean;
  phonon: boolean;
}

function defaultVoiceDir(): string {
  const home = os.homedir();
  const userData =
    process.platform === "darwin"
      ? path.join(home, "Library", "Application Support", "Cairn")
      : process.platform === "win32"
        ? path.join(
            process.env.APPDATA ?? path.join(home, "AppData", "Roaming"),
            "Cairn",
          )
        : path.join(
            process.env.XDG_CONFIG_HOME ?? path.join(home, ".config"),
            "Cairn",
          );
  return path.join(userData, "voice");
}

const HELP = `Usage: npm run bench:voice -- [options]

  --voice-dir <dir>   Cairn's voice folder (default: <userData>/voice)
  --variants <list>   Kokoro exports: q8,fp16,fp32, or none (default: those on disk)
  --download          Fetch missing Kokoro exports (fp16 ~165 MB, fp32 ~325 MB) into tmp/voice-bench/models
  --threads <list>    intraOpNumThreads: default or numbers (default: default,1,2,4,8,16 up to the core count)
  --spin <list>       Thread spinning: on,off (default: on,off)
  --eps <list>        Execution providers (default: cpu plus every bundled GPU provider)
  --repeat <n>        Passes over the sentences per config (default: 2)
  --no-stt            Skip Moonshine
  --no-worker         Skip the worker-thread comparison
  --no-phonon         Skip Phonon (macOS on Apple Silicon only; --download fetches it, ~110 MB)
  --quick             q8 only, threads default,4, spin on,off, cpu only, 1 pass
`;

function parseArgs(argv: string[]): Options {
  const get = (name: string): string | undefined => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const has = (name: string) => argv.includes(`--${name}`);
  if (has("help") || has("h")) {
    console.log(HELP);
    process.exit(0);
  }
  const root = process.cwd(); // the launcher runs from the repo root
  const list = (s: string | undefined) =>
    s
      ? s
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean)
      : undefined;
  const quick = has("quick");
  const cores = os.availableParallelism();
  const defaultThreads = [
    "default",
    ...[1, 2, 4, 8, 16].filter((n) => n <= cores).map(String),
  ];
  return {
    voiceDir: get("voice-dir") ?? defaultVoiceDir(),
    modelsDir: path.join(root, "tmp", "voice-bench", "models"),
    outDir: path.join(root, "tmp", "voice-bench"),
    variants: list(get("variants")) ?? (quick ? ["q8"] : []),
    threads:
      list(get("threads")) ?? (quick ? ["default", "4"] : defaultThreads),
    spin: list(get("spin")) ?? ["on", "off"],
    eps: list(get("eps")) ?? (quick ? ["cpu"] : []),
    repeat: Number(get("repeat") ?? (quick ? 1 : 2)),
    download: has("download"),
    stt: !has("no-stt"),
    worker: !has("no-worker"),
    phonon: !has("no-phonon"),
  };
}

// ---------------------------------------------------------------- helpers

function median(xs: number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function pct(xs: number[], p: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!;
}

const ms = (n: number) => (Number.isFinite(n) ? `${Math.round(n)}` : "–");
const x2 = (n: number) => (Number.isFinite(n) ? n.toFixed(2) : "–");

function readLexicon(voiceDir: string, file: string): Lexicon {
  return JSON.parse(
    fs.readFileSync(path.join(voiceDir, "dictionary", file), "utf8"),
  ) as Lexicon;
}

function readVoice(voiceDir: string): Float32Array {
  const buf = fs.readFileSync(
    path.join(voiceDir, "kokoro", kokoroVoiceFile(DEFAULT_KOKORO_VOICE)),
  );
  return new Float32Array(
    buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  );
}

function kokoroPath(
  opts: Pick<Options, "voiceDir" | "modelsDir">,
  variant: string,
): string | null {
  const file = KOKORO_VARIANTS[variant];
  if (!file) return null;
  for (const dir of [path.join(opts.voiceDir, "kokoro"), opts.modelsDir]) {
    const p = path.join(dir, file);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

async function download(url: string, dest: string): Promise<void> {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`${url}: HTTP ${res.status}`);
  const total = Number(res.headers.get("content-length") ?? 0);
  const tmp = `${dest}.part`;
  const out = fs.createWriteStream(tmp);
  let got = 0;
  let last = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    out.write(chunk);
    got += chunk.byteLength;
    if (total && got - last > total / 20) {
      last = got;
      process.stdout.write(`  ${Math.round((got / total) * 100)}%\r`);
    }
  }
  await new Promise<void>((resolve, reject) =>
    out.end((e?: Error | null) => (e ? reject(e) : resolve())),
  );
  fs.renameSync(tmp, dest);
}

interface OrtConfig {
  ep: string;
  threads: string;
  spin: string;
}

function sessionOptions(c: OrtConfig): Ort.InferenceSession.SessionOptions {
  const o: Ort.InferenceSession.SessionOptions = {
    executionProviders: [
      c.ep === "cpu" ? "cpu" : (c.ep as "cpu"),
      ...(c.ep === "cpu" ? [] : ["cpu" as const]),
    ],
    graphOptimizationLevel: "all",
  };
  if (c.threads !== "default") {
    o.intraOpNumThreads = Number(c.threads);
    o.interOpNumThreads = 1;
  }
  if (c.spin === "off")
    o.extra = {
      "session.intra_op.allow_spinning": "0",
      "session.inter_op.allow_spinning": "0",
    };
  return o;
}

/** Records how long the event loop is held up while `fn` runs. */
async function withLoopLag<T>(
  fn: () => Promise<T>,
): Promise<{ value: T; maxLagMs: number; p99LagMs: number }> {
  const h = monitorEventLoopDelay({ resolution: 5 });
  h.enable();
  try {
    const value = await fn();
    return { value, maxLagMs: h.max / 1e6, p99LagMs: h.percentile(99) / 1e6 };
  } finally {
    h.disable();
  }
}

// ---------------------------------------------------------------- Kokoro

interface KokoroJob {
  modelPath: string;
  voiceDir: string;
  config: OrtConfig;
  repeat: number;
}

interface KokoroResult {
  loadMs: number;
  warmMs: number;
  synthMs: number[];
  audioMs: number[];
  runMs: number[];
  g2pMs: number;
  /** Synthesised audio of each sentence (first pass), for the listening bench. */
  audio?: Float32Array[];
}

async function runKokoro(
  job: KokoroJob,
  keepAudio = false,
): Promise<KokoroResult> {
  const ort = await import("onnxruntime-node");
  const g2p = new EnglishG2P(
    mergeLexicons(
      readLexicon(job.voiceDir, "us_gold.json"),
      readLexicon(job.voiceDir, "us_silver.json"),
    ),
  );
  const voice = readVoice(job.voiceDir);

  const t0 = performance.now();
  const session = await ort.InferenceSession.create(
    job.modelPath,
    sessionOptions(job.config),
  );
  const loadMs = performance.now() - t0;

  const runMs: number[] = [];
  let g2pMs = 0;
  const synth = async (text: string): Promise<Float32Array> => {
    const g0 = performance.now();
    const chunks = chunkPhonemes(g2p.phonemize(text));
    g2pMs += performance.now() - g0;
    const parts: Float32Array[] = [];
    for (const chunk of chunks) {
      const ids = kokoroTokenIds(chunk);
      if (ids.length <= 2) continue;
      const feeds = {
        input_ids: new ort.Tensor(
          "int64",
          BigInt64Array.from(ids.map((n) => BigInt(n))),
          [1, ids.length],
        ),
        style: new ort.Tensor("float32", styleVector(voice, ids.length), [
          1,
          KOKORO_STYLE_DIM,
        ]),
        speed: new ort.Tensor("float32", Float32Array.of(1), [1]),
      };
      const r0 = performance.now();
      const out = await session.run(feeds);
      runMs.push(performance.now() - r0);
      const wave = out.waveform ?? out[session.outputNames[0]!];
      if (wave) parts.push(wave.data as Float32Array);
    }
    return concatFloat32(parts);
  };

  const w0 = performance.now();
  await synth("Warming up.");
  const warmMs = performance.now() - w0;
  runMs.length = 0;
  g2pMs = 0;

  const synthMs: number[] = [];
  const audioMs: number[] = [];
  const audio: Float32Array[] = [];
  for (let pass = 0; pass < job.repeat; pass++) {
    for (const s of SENTENCES) {
      const s0 = performance.now();
      const pcm = await synth(s);
      synthMs.push(performance.now() - s0);
      audioMs.push((pcm.length / KOKORO_SAMPLE_RATE) * 1000);
      if (keepAudio && pass === 0) audio.push(pcm);
    }
  }
  await session.release();
  return {
    loadMs,
    warmMs,
    synthMs,
    audioMs,
    runMs,
    g2pMs,
    audio: keepAudio ? audio : undefined,
  };
}

function runKokoroInWorker(job: KokoroJob): Promise<KokoroResult> {
  return new Promise((resolve, reject) => {
    const w = new Worker(__filename, { workerData: job });
    w.once(
      "message",
      (
        m: { ok: true; result: KokoroResult } | { ok: false; error: string },
      ) => {
        void w.terminate();
        if (m.ok) resolve(m.result);
        else reject(new Error(m.error));
      },
    );
    w.once("error", reject);
  });
}

// ---------------------------------------------------------------- Moonshine

interface SttRow {
  config: OrtConfig;
  loadMs: number;
  clips: { audioMs: number; ms: number; text: string }[];
  maxLagMs: number;
  error?: string;
}

async function runMoonshine(
  opts: Options,
  config: OrtConfig,
  clips: Float32Array[],
): Promise<SttRow> {
  const { pipeline } = await import("@huggingface/transformers");
  const o = sessionOptions(config);
  const t0 = performance.now();
  const asr = (await pipeline("automatic-speech-recognition", MOONSHINE_MODEL, {
    revision: MOONSHINE_REVISION,
    dtype: "q8",
    device: "cpu",
    cache_dir: path.join(opts.voiceDir, "stt"),
    local_files_only: true,
    // Only the thread settings: the binding rejects keys that are present but undefined.
    session_options: Object.fromEntries(
      Object.entries({
        intraOpNumThreads: o.intraOpNumThreads,
        interOpNumThreads: o.interOpNumThreads,
        extra: o.extra,
      }).filter(([, v]) => v !== undefined),
    ),
  } as never)) as unknown as ((
    a: Float32Array,
  ) => Promise<{ text: string } | { text: string }[]>) & {
    dispose?: () => Promise<unknown>;
  };
  const loadMs = performance.now() - t0;
  await asr(clips[0]!); // warm-up
  const { value: rows, maxLagMs } = await withLoopLag(async () => {
    const out: SttRow["clips"] = [];
    for (const clip of clips) {
      const c0 = performance.now();
      const r = await asr(clip);
      const first = Array.isArray(r) ? r[0] : r;
      out.push({
        audioMs: (clip.length / 16_000) * 1000,
        ms: performance.now() - c0,
        text: (first?.text ?? "").trim(),
      });
    }
    return out;
  });
  await asr.dispose?.();
  return { config, loadMs, clips: rows, maxLagMs };
}

// ---------------------------------------------------------------- Phonon (macOS, Apple Silicon)

// The iPhone's natural voice, pinned exactly as mobile/vendor/phonon-tts.podspec and
// mobile/src/voice/natural-voice.ts pin it.
const PHONON_TAG = "v0.8.4";
const PHONON_RELEASE = `https://github.com/gradium-ai/xn-ptts/releases/download/${PHONON_TAG}`;
const PHONON_CORE = {
  url: `${PHONON_RELEASE}/PhononCore.xcframework.zip`,
  sha256: "35967282fa62a821244b09665e09ea2deb9a1994a5cfecd49b7e926c49780dac",
};
const PHONON_MODEL = {
  url: `${PHONON_RELEASE}/phonon-31m-en-coreml.zip`,
  sha256: "843f9b39bed2068861777b121f12b9a233c2595d0175317ed2f12c55ea78217f",
};
const PHONON_SWIFT = `https://raw.githubusercontent.com/gradium-ai/xn-ptts/${PHONON_TAG}/ios/PhononTTS/Sources/PhononTTS/Phonon.swift`;
const PHONON_VOICE = "Zoey"; // DEFAULT_NATURAL_VOICE in mobile/src/voice/phonon-voices.ts

interface PhononRow {
  unit: string;
  compiled: boolean;
  loadMs: number;
  voiceMs: number;
  warmMs: number;
  sentences: { ms: number; audioMs: number; ttfaMs: number }[];
  error?: string;
}

async function fetchChecked(
  url: string,
  sha256: string,
  dest: string,
): Promise<void> {
  await download(url, dest);
  const got = execFileSync("shasum", ["-a", "256", dest], {
    encoding: "utf8",
  }).split(" ")[0];
  if (got !== sha256) {
    fs.rmSync(dest, { force: true });
    throw new Error(`${path.basename(url)} didn't match its checksum.`);
  }
}

/** Fetch (with --download) and build the Phonon bench tool. Returns its folder, or null to skip. */
async function preparePhonon(opts: Options): Promise<string | null> {
  const dir = path.join(opts.outDir, "phonon");
  const core = path.join(dir, "PhononCore.xcframework", "macos-arm64");
  const wrapper = path.join(dir, "Phonon.swift");
  const model = path.join(dir, "model");
  const have =
    fs.existsSync(core) &&
    fs.existsSync(wrapper) &&
    fs.existsSync(path.join(model, "bundle.json"));
  if (!have) {
    if (!opts.download) {
      console.warn(
        "Skipping Phonon: not fetched yet (add --download, ~110 MB).",
      );
      return null;
    }
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(core)) {
      console.log("Downloading PhononCore…");
      const zip = path.join(dir, "core.zip");
      await fetchChecked(PHONON_CORE.url, PHONON_CORE.sha256, zip);
      execFileSync("unzip", ["-q", "-o", zip, "-d", dir]);
      fs.rmSync(zip);
    }
    if (!fs.existsSync(wrapper)) await download(PHONON_SWIFT, wrapper);
    if (!fs.existsSync(path.join(model, "bundle.json"))) {
      console.log("Downloading the Phonon model…");
      const zip = path.join(dir, "model.zip");
      const unpacked = path.join(dir, "model-unzip");
      await fetchChecked(PHONON_MODEL.url, PHONON_MODEL.sha256, zip);
      fs.rmSync(unpacked, { recursive: true, force: true });
      execFileSync("unzip", ["-q", "-o", zip, "-d", unpacked]);
      const [top] = fs.readdirSync(unpacked).filter((n) => !n.startsWith("."));
      fs.rmSync(model, { recursive: true, force: true });
      fs.renameSync(path.join(unpacked, top!), model);
      fs.rmSync(unpacked, { recursive: true, force: true });
      fs.rmSync(zip);
    }
  }
  const bin = path.join(dir, "phonon-bench");
  const main = path.join(
    process.cwd(),
    "scripts",
    "bench",
    "phonon",
    "main.swift",
  );
  if (
    !fs.existsSync(bin) ||
    fs.statSync(bin).mtimeMs < fs.statSync(main).mtimeMs
  ) {
    console.log("Building the Phonon bench tool…");
    execFileSync(
      "swiftc",
      [
        "-O",
        "-o",
        bin,
        wrapper,
        main,
        "-I",
        path.join(core, "Headers"),
        "-L",
        core,
        "-lptts_ffi",
        "-framework",
        "CoreML",
        "-framework",
        "Accelerate",
        "-framework",
        "CoreVideo",
        "-framework",
        "AVFoundation",
        "-target",
        "arm64-apple-macos15",
      ],
      { stdio: "inherit" },
    );
  }
  return dir;
}

function runPhonon(
  dir: string,
  unit: "ane" | "cpu",
  repeat: number,
): PhononRow {
  const sentences = path.join(dir, "sentences.json");
  fs.writeFileSync(sentences, JSON.stringify(SENTENCES));
  try {
    const out = execFileSync(
      path.join(dir, "phonon-bench"),
      [path.join(dir, "model"), unit, PHONON_VOICE, String(repeat), sentences],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        maxBuffer: 16 * 2 ** 20,
      },
    );
    return JSON.parse(out.trim().split("\n").pop()!) as PhononRow;
  } catch (e) {
    const err = e as { stderr?: string; message: string };
    return {
      unit,
      compiled: false,
      loadMs: NaN,
      voiceMs: NaN,
      warmMs: NaN,
      sentences: [],
      error: (err.stderr || err.message).trim(),
    };
  }
}

// ---------------------------------------------------------------- main

interface KokoroRow {
  variant: string;
  mode: "main" | "worker";
  config: OrtConfig;
  result?: KokoroResult;
  maxLagMs: number;
  p99LagMs: number;
  error?: string;
}

function systemInfo(): string[] {
  const cpus = os.cpus();
  let ortVersion = "?";
  let tfVersion = "?";
  try {
    const pkg = (name: string) =>
      (
        JSON.parse(
          fs.readFileSync(
            path.join(process.cwd(), "node_modules", name, "package.json"),
            "utf8",
          ),
        ) as { version: string }
      ).version;
    ortVersion = pkg("onnxruntime-node");
    tfVersion = pkg("@huggingface/transformers");
  } catch {
    /* ignore */
  }
  return [
    `- Host: ${os.hostname()} · ${process.platform} ${os.release()} · ${process.arch}`,
    `- CPU: ${cpus[0]?.model.trim() ?? "?"} · ${os.availableParallelism()} logical cores`,
    `- Memory: ${Math.round(os.totalmem() / 2 ** 30)} GB`,
    `- Node ${process.version} · onnxruntime-node ${ortVersion} · transformers ${tfVersion}`,
    `- Kokoro revision ${KOKORO_REVISION.slice(0, 8)} · voice ${DEFAULT_KOKORO_VOICE}`,
  ];
}

function cfgLabel(c: OrtConfig): string {
  return `${c.ep} · threads ${c.threads} · spin ${c.spin}`;
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const ort = await import("onnxruntime-node");

  if (!fs.existsSync(path.join(opts.voiceDir, "dictionary", "us_gold.json"))) {
    throw new Error(
      `No voice pack at ${opts.voiceDir}. Download "Natural voice" in Cairn Settings → Voice, or pass --voice-dir.`,
    );
  }

  // Variants: requested, else everything already on disk.
  const unknown = opts.variants.filter(
    (v) => v !== "none" && !KOKORO_VARIANTS[v],
  );
  if (unknown.length)
    throw new Error(
      `Unknown Kokoro variant ${unknown.join(", ")}: use q8, fp16, fp32 or none.`,
    );
  // "none" skips Kokoro (and Moonshine, which listens to Kokoro's audio).
  let variants = opts.variants.length
    ? opts.variants.filter((v) => v !== "none")
    : Object.keys(KOKORO_VARIANTS).filter((v) => kokoroPath(opts, v));
  if (opts.download) {
    for (const v of opts.variants.length
      ? variants
      : Object.keys(KOKORO_VARIANTS)) {
      if (kokoroPath(opts, v)) continue;
      const file = KOKORO_VARIANTS[v]!;
      console.log(`Downloading Kokoro ${v} (${file})…`);
      await download(kokoroFileUrl(file), path.join(opts.modelsDir, file));
    }
    if (!opts.variants.length) variants = Object.keys(KOKORO_VARIANTS);
  }
  const missing = variants.filter((v) => !kokoroPath(opts, v));
  if (missing.length)
    console.warn(
      `Skipping Kokoro ${missing.join(", ")}: not on disk (add --download).`,
    );
  variants = variants.filter((v) => kokoroPath(opts, v));

  const supported = ort.listSupportedBackends().map((b) => b.name);
  const eps = opts.eps.length
    ? opts.eps
    : supported.filter((n) =>
        n !== "cpu" ? ["dml", "cuda", "coreml", "webgpu"].includes(n) : true,
      );

  console.log(systemInfo().join("\n"));
  console.log(`- ORT backends: ${supported.join(", ")}`);
  console.log(
    `- Variants: ${variants.join(", ")} · EPs: ${eps.join(", ")} · threads: ${opts.threads.join(", ")} · spin: ${opts.spin.join(", ")}\n`,
  );

  // Configs: every thread/spin combination on CPU; GPU providers once each with defaults.
  const configs: OrtConfig[] = [];
  for (const ep of eps) {
    if (ep === "cpu") {
      for (const threads of opts.threads)
        for (const spin of opts.spin) {
          if (threads === "1" && spin === "off") continue; // one thread never spins
          configs.push({ ep, threads, spin });
        }
    } else configs.push({ ep, threads: "default", spin: "on" });
  }
  const appConfig: OrtConfig = { ep: "cpu", threads: "default", spin: "on" };

  const rows: KokoroRow[] = [];
  let sttClips: Float32Array[] | null = null;
  for (const variant of variants) {
    const modelPath = kokoroPath(opts, variant)!;
    for (const config of configs) {
      process.stdout.write(`Kokoro ${variant} · ${cfgLabel(config)} … `);
      const job: KokoroJob = {
        modelPath,
        voiceDir: opts.voiceDir,
        config,
        repeat: opts.repeat,
      };
      try {
        const keep: boolean =
          !sttClips && variant === "q8" && config.ep === "cpu";
        const timed: {
          value: KokoroResult;
          maxLagMs: number;
          p99LagMs: number;
        } = await withLoopLag(() => runKokoro(job, keep));
        const { value, maxLagMs, p99LagMs } = timed;
        if (keep && value.audio) sttClips = value.audio;
        rows.push({
          variant,
          mode: "main",
          config,
          result: value,
          maxLagMs,
          p99LagMs,
        });
        console.log(
          `median ${ms(median(value.synthMs))} ms/sentence, RTF ${x2(sum(value.synthMs) / sum(value.audioMs))}`,
        );
      } catch (e) {
        rows.push({
          variant,
          mode: "main",
          config,
          maxLagMs: NaN,
          p99LagMs: NaN,
          error: (e as Error).message,
        });
        console.log(`failed: ${(e as Error).message.split("\n")[0]}`);
      }
    }
    if (opts.worker && variant === "q8") {
      process.stdout.write(
        `Kokoro ${variant} · ${cfgLabel(appConfig)} · worker thread … `,
      );
      try {
        const { value, maxLagMs, p99LagMs } = await withLoopLag(() =>
          runKokoroInWorker({
            modelPath,
            voiceDir: opts.voiceDir,
            config: appConfig,
            repeat: opts.repeat,
          }),
        );
        rows.push({
          variant,
          mode: "worker",
          config: appConfig,
          result: value,
          maxLagMs,
          p99LagMs,
        });
        console.log(`main-thread max lag ${ms(maxLagMs)} ms`);
      } catch (e) {
        rows.push({
          variant,
          mode: "worker",
          config: appConfig,
          maxLagMs: NaN,
          p99LagMs: NaN,
          error: (e as Error).message,
        });
        console.log(`failed: ${(e as Error).message}`);
      }
    }
  }

  // Moonshine on Kokoro's own audio, resampled to 16 kHz: a short, a medium and the longest sentence.
  const sttRows: SttRow[] = [];
  const sttDir = path.join(opts.voiceDir, "stt");
  if (opts.stt && !fs.existsSync(sttDir))
    console.warn(
      `Skipping Moonshine: nothing at ${sttDir} (download "Listening" in Settings → Voice).`,
    );
  if (opts.stt && fs.existsSync(sttDir) && sttClips) {
    const pick = [0, 3, 5].map((i) =>
      resample(sttClips![i]!, KOKORO_SAMPLE_RATE, 16_000),
    );
    const sttConfigs = configs.filter((c) => c.ep === "cpu");
    for (const config of sttConfigs) {
      process.stdout.write(`Moonshine · ${cfgLabel(config)} … `);
      try {
        const row = await runMoonshine(opts, config, pick);
        sttRows.push(row);
        console.log(`${row.clips.map((c) => ms(c.ms)).join(" / ")} ms`);
      } catch (e) {
        sttRows.push({
          config,
          loadMs: NaN,
          clips: [],
          maxLagMs: NaN,
          error: (e as Error).message,
        });
        console.log(`failed: ${(e as Error).message.split("\n")[0]}`);
      }
    }
  }

  const phononRows: PhononRow[] = [];
  if (
    opts.phonon &&
    process.platform === "darwin" &&
    process.arch === "arm64"
  ) {
    try {
      const dir = await preparePhonon(opts);
      if (dir) {
        for (const unit of ["ane", "cpu"] as const) {
          process.stdout.write(`Phonon · ${unit} … `);
          const row = runPhonon(dir, unit, opts.repeat);
          phononRows.push(row);
          if (row.error) console.log(`failed: ${row.error.split("\n")[0]}`);
          else
            console.log(
              `median ${ms(median(row.sentences.map((x) => x.ms)))} ms/sentence, RTF ${x2(sum(row.sentences.map((x) => x.ms)) / sum(row.sentences.map((x) => x.audioMs)))}`,
            );
        }
      }
    } catch (e) {
      console.warn(`Skipping Phonon: ${(e as Error).message}`);
    }
  }

  const report = buildReport(opts, rows, sttRows, supported, phononRows);
  fs.mkdirSync(opts.outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const base = path.join(
    opts.outDir,
    `${os.hostname().replace(/[^\w.-]/g, "_")}-${stamp}`,
  );
  fs.writeFileSync(`${base}.md`, report);
  fs.writeFileSync(
    `${base}.json`,
    JSON.stringify(
      {
        system: systemInfo(),
        rows: rows.map((r) => ({
          ...r,
          result: r.result && { ...r.result, audio: undefined },
        })),
        stt: sttRows,
      },
      null,
      2,
    ),
  );
  console.log(`\n${report}\nSaved ${base}.md and .json`);
}

function sum(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0);
}

function buildReport(
  opts: Options,
  rows: KokoroRow[],
  stt: SttRow[],
  backends: string[],
  phonon: PhononRow[] = [],
): string {
  const out: string[] = [
    "# Voice benchmark",
    "",
    ...systemInfo(),
    `- ORT backends: ${backends.join(", ")}`,
    `- Passes: ${opts.repeat} × ${SENTENCES.length} sentences`,
    "",
  ];
  if (rows.length) {
    out.push("## Kokoro (speech)", "");
    out.push(
      "RTF is synthesis time ÷ audio length (below 1 is faster than real time). First sentence is the time to the first sentence of a reply. Max block is the longest single `session.run`, which in the app is how long the window freezes. Loop lag is measured on the thread that started the work.",
      "",
    );
    out.push(
      "| Model | Mode | Config | Load ms | First sentence ms | Median ms/sentence | p95 ms | RTF | Max block ms | Loop lag max ms |",
    );
    out.push("|---|---|---|--:|--:|--:|--:|--:|--:|--:|");
    for (const r of rows) {
      if (!r.result) {
        out.push(
          `| ${r.variant} | ${r.mode} | ${cfgLabel(r.config)} | failed: ${r.error?.split("\n")[0]} | | | | | | |`,
        );
        continue;
      }
      const k = r.result;
      out.push(
        `| ${r.variant} | ${r.mode} | ${cfgLabel(r.config)} | ${ms(k.loadMs)} | ${ms(k.synthMs[0]!)} | ${ms(median(k.synthMs))} | ${ms(pct(k.synthMs, 95))} | ${x2(sum(k.synthMs) / sum(k.audioMs))} | ${ms(Math.max(...k.runMs))} | ${ms(r.maxLagMs)} |`,
      );
    }
    const ok = rows.filter((r) => r.result && r.mode === "main");
    if (ok.length) {
      const best = ok.reduce((a, b) =>
        sum(a.result!.synthMs) < sum(b.result!.synthMs) ? a : b,
      );
      const app = ok.find(
        (r) =>
          r.variant === "q8" &&
          r.config.ep === "cpu" &&
          r.config.threads === "default" &&
          r.config.spin === "on",
      );
      out.push(
        "",
        `Fastest: **${best.variant} · ${cfgLabel(best.config)}** (RTF ${x2(sum(best.result!.synthMs) / sum(best.result!.audioMs))}).`,
      );
      if (app)
        out.push(
          `App today (q8 · cpu · default threads · spin on): RTF ${x2(sum(app.result!.synthMs) / sum(app.result!.audioMs))}.`,
        );
    }
  }
  if (stt.length) {
    out.push(
      "",
      "## Moonshine (listening)",
      "",
      "Clips are Kokoro audio resampled to 16 kHz: short, medium, long.",
      "",
    );
    out.push(
      "| Config | Load ms | Clip ms (audio ms) | Loop lag max ms | Heard |",
    );
    out.push("|---|--:|---|--:|---|");
    for (const s of stt) {
      if (s.error) {
        out.push(
          `| ${cfgLabel(s.config)} | failed: ${s.error.split("\n")[0]} | | | |`,
        );
        continue;
      }
      out.push(
        `| ${cfgLabel(s.config)} | ${ms(s.loadMs)} | ${s.clips.map((c) => `${ms(c.ms)} (${ms(c.audioMs)})`).join(", ")} | ${ms(s.maxLagMs)} | ${s.clips[1]?.text.slice(0, 50) ?? ""}… |`,
      );
    }
  }
  if (phonon.length) {
    out.push("", "## Phonon (the iPhone's natural voice, on this Mac)", "");
    out.push(
      `Phonon ${PHONON_TAG}, voice ${PHONON_VOICE}, the same sentences. It runs in its own process here, so no loop lag is shown; in the app it would too. First audio is when the first 80 ms of sound is ready (Phonon streams).`,
      "",
    );
    out.push(
      "| Unit | Load ms | First sentence ms | Median ms/sentence | p95 ms | RTF | Median first audio ms |",
    );
    out.push("|---|--:|--:|--:|--:|--:|--:|");
    for (const p of phonon) {
      if (p.error) {
        out.push(`| ${p.unit} | failed: ${p.error.split("\n")[0]} | | | | | |`);
        continue;
      }
      const t = p.sentences.map((x) => x.ms);
      out.push(
        `| ${p.unit === "ane" ? "Neural Engine" : "CPU"} | ${ms(p.loadMs)}${p.compiled ? " (first load, compiled)" : ""} | ${ms(t[0]!)} | ${ms(median(t))} | ${ms(pct(t, 95))} | ${x2(sum(t) / sum(p.sentences.map((x) => x.audioMs)))} | ${ms(median(p.sentences.map((x) => x.ttfaMs)))} |`,
      );
    }
  }
  return out.join("\n") + "\n";
}

if (isMainThread) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
} else {
  runKokoro(workerData as KokoroJob)
    .then((result) => parentPort!.postMessage({ ok: true, result }))
    .catch((e: unknown) =>
      parentPort!.postMessage({
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      }),
    );
}
