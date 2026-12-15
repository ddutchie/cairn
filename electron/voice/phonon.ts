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

let child: ChildProcessWithoutNullStreams | null = null;
let loaded = false;
let nextId = 1;
const pending = new Map<number, Pending>();
let buffered: Buffer = Buffer.alloc(0);

/** Pull every whole frame (UInt32 JSON length, JSON, UInt32 PCM length, PCM) off the stream. */
function readFrames(): void {
  for (;;) {
    if (buffered.length < 4) return;
    const headerLen = buffered.readUInt32LE(0);
    if (buffered.length < 8 + headerLen) return;
    const pcmLen = buffered.readUInt32LE(4 + headerLen);
    const end = 8 + headerLen + pcmLen;
    if (buffered.length < end) return;
    const header = JSON.parse(buffered.toString("utf8", 4, 4 + headerLen)) as Header;
    // Copied out: the samples must start on a 4-byte boundary.
    const pcm = new Float32Array(pcmLen / 4);
    Buffer.from(pcm.buffer).set(buffered.subarray(8 + headerLen, end));
    buffered = buffered.subarray(end);
    const p = pending.get(header.id);
    if (!p) continue;
    pending.delete(header.id);
    if (header.ok) p.resolve({ header, pcm });
    else p.reject(new Error(header.error ?? "The natural voice failed."));
  }
}

function start(): ChildProcessWithoutNullStreams {
  if (child) return child;
  const helper = phononHelperPath();
  if (!helper) throw new Error("The natural voice helper is missing from this build.");
  const proc = spawn(helper, [], { stdio: ["pipe", "pipe", "pipe"] });
  buffered = Buffer.alloc(0);
  loaded = false;
  proc.stdout.on("data", (chunk: Buffer) => {
    buffered = buffered.length ? Buffer.concat([buffered, chunk]) : chunk;
    readFrames();
  });
  proc.stderr.on("data", (chunk: Buffer) => console.warn(`[phonon] ${chunk.toString("utf8").trim()}`));
  const gone = (why: string) => {
    if (child === proc) {
      child = null;
      loaded = false;
    }
    const err = new Error(`The natural voice stopped unexpectedly (${why}). Try again.`);
    for (const p of pending.values()) p.reject(err);
    pending.clear();
  };
  proc.on("exit", (code, signal) => gone(signal ?? `code ${code}`));
  proc.on("error", (e) => gone(e.message));
  child = proc;
  return proc;
}

function request(body: Record<string, unknown>): Promise<{ header: Header; pcm: Float32Array }> {
  const proc = start();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    proc.stdin.write(`${JSON.stringify({ ...body, id })}\n`);
  });
}

/** Load the model (compiling it for this Mac the first time, a few seconds). */
export async function loadPhonon(): Promise<void> {
  if (loaded && child) return;
  await request({ op: "load", dir: phononModelDir() });
  loaded = true;
}

export async function speakPhonon(text: string, voice: string): Promise<VoiceSpeakResult> {
  await loadPhonon();
  const { header, pcm } = await request({ op: "speak", text, voice });
  return { sampleRate: header.sampleRate ?? 24_000, pcm };
}

/** Stop the helper, freeing the model. Safe when it isn't running. */
export async function stopPhonon(): Promise<void> {
  const proc = child;
  child = null;
  loaded = false;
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
  const proc = child;
  child = null;
  loaded = false;
  proc?.kill();
}
