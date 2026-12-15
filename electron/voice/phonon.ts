/**
 * Phonon, the natural voice on Macs with Apple silicon, through the cairn-phonon
 * helper (electron/voice/phonon/main.swift). It runs on Core ML in its own
 * process, so speaking never holds up the main process. Started on first use and
 * restarted if it dies; requests go one at a time.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import { phononHelperPath, phononModelDir } from "./assets";
import type { VoiceSpeakResult } from "../../shared/voice/types";

interface Header {
  id: number;
  ok: boolean;
  error?: string;
  sampleRate?: number;
}

interface Pending {
  resolve: (v: { header: Header; pcm: Float32Array }) => void;
  reject: (e: Error) => void;
}

/** One running helper with what belongs to it, so an exiting helper never touches its replacement's requests. */
interface Helper {
  proc: ChildProcessWithoutNullStreams;
  loaded: boolean;
  pending: Map<number, Pending>;
  /** Output not yet read as frames, kept as chunks and joined only when a frame is complete. */
  chunks: Buffer[];
  size: number;
  /** Bytes the frame at the head needs, once its header is known. */
  need: number;
}

let helper: Helper | null = null;
let nextId = 1;

function join(h: Helper): Buffer {
  if (h.chunks.length !== 1) h.chunks = [Buffer.concat(h.chunks, h.size)];
  return h.chunks[0]!;
}

/** Pull every whole frame (UInt32 JSON length, JSON, UInt32 PCM length, PCM) off the stream. */
function readFrames(h: Helper): void {
  for (;;) {
    if (h.size < Math.max(8, h.need)) return;
    let buf = join(h);
    const headerLen = buf.readUInt32LE(0);
    if (h.size < 8 + headerLen) {
      h.need = 8 + headerLen;
      return;
    }
    const pcmLen = buf.readUInt32LE(4 + headerLen);
    const end = 8 + headerLen + pcmLen;
    if (h.size < end) {
      h.need = end;
      return;
    }
    const header = JSON.parse(buf.toString("utf8", 4, 4 + headerLen)) as Header;
    // Copied out: the samples must start on a 4-byte boundary.
    const pcm = new Float32Array(pcmLen / 4);
    Buffer.from(pcm.buffer).set(buf.subarray(8 + headerLen, end));
    buf = buf.subarray(end);
    h.chunks = buf.length ? [buf] : [];
    h.size = buf.length;
    h.need = 0;
    const p = h.pending.get(header.id);
    if (!p) continue;
    h.pending.delete(header.id);
    if (header.ok) p.resolve({ header, pcm });
    else p.reject(new Error(header.error ?? "The natural voice failed."));
  }
}

function start(): Helper {
  if (helper) return helper;
  const path = phononHelperPath();
  if (!path) throw new Error("The natural voice helper is missing from this build.");
  const proc = spawn(path, [], { stdio: ["pipe", "pipe", "pipe"] });
  const h: Helper = { proc, loaded: false, pending: new Map(), chunks: [], size: 0, need: 0 };
  proc.stdout.on("data", (chunk: Buffer) => {
    h.chunks.push(chunk);
    h.size += chunk.length;
    readFrames(h);
  });
  proc.stderr.on("data", (chunk: Buffer) => console.warn(`[phonon] ${chunk.toString("utf8").trim()}`));
  const gone = (why: string) => {
    if (helper === h) helper = null;
    h.loaded = false;
    const err = new Error(`The natural voice stopped unexpectedly (${why}). Try again.`);
    for (const p of h.pending.values()) p.reject(err);
    h.pending.clear();
  };
  proc.on("exit", (code, signal) => gone(signal ?? `code ${code}`));
  proc.on("error", (e) => gone(e.message));
  // A helper that closed its input (EPIPE) has failed: its requests can't be answered.
  proc.stdin.on("error", (e) => {
    gone(e.message);
    proc.kill();
  });
  helper = h;
  return h;
}

function request(body: Record<string, unknown>, h = start()): Promise<{ header: Header; pcm: Float32Array }> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    h.pending.set(id, { resolve, reject });
    h.proc.stdin.write(`${JSON.stringify({ ...body, id })}\n`);
  });
}

/** Load the model (compiling it for this Mac the first time, a few seconds). */
export async function loadPhonon(): Promise<void> {
  const h = start();
  if (h.loaded) return;
  await request({ op: "load", dir: phononModelDir() }, h);
  h.loaded = true;
}

export async function speakPhonon(text: string, voice: string): Promise<VoiceSpeakResult> {
  await loadPhonon();
  const { header, pcm } = await request({ op: "speak", text, voice });
  return { sampleRate: header.sampleRate ?? 24_000, pcm };
}

/** Stop the helper, freeing the model. Safe when it isn't running. */
export async function stopPhonon(): Promise<void> {
  const proc = helper?.proc;
  helper = null;
  if (!proc) return;
  await new Promise<void>((resolve) => {
    proc.once("exit", () => resolve());
    proc.stdin.end();
    // Closing stdin ends it; don't wait on a helper that's stuck.
    setTimeout(() => {
      proc.kill();
      resolve();
    }, 2000).unref();
  });
}

/** Kill the helper at once (app quit). It also exits by itself when Cairn's end of its stdin closes. */
export function killPhonon(): void {
  const proc = helper?.proc;
  helper = null;
  proc?.kill();
}
