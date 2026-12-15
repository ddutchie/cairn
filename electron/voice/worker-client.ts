/**
 * The main process's end of the voice worker (`voice-worker.ts`), an Electron
 * utility process that runs Kokoro and Moonshine so their models never hold up
 * the main thread. Started on first use and restarted if it dies; a call that
 * was running when it died fails, and the next one starts a fresh worker.
 */
import { utilityProcess, type UtilityProcess } from "electron";
import * as path from "path";
import { dictionaryDir, kokoroDir, sttCacheDir } from "./assets";
import type { VoiceWorkerCall, VoiceWorkerDirs, VoiceWorkerReply } from "./worker-protocol";

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  onProgress?: (pct: number) => void;
}

let child: UtilityProcess | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();

function workerPath(): string {
  // Bundled next to main.js by scripts/compile-electron.js (dist-electron/voice/voice-worker.js).
  return path.join(__dirname, "voice", "voice-worker.js");
}

function start(): UtilityProcess {
  if (child) return child;
  const dirs: VoiceWorkerDirs = { kokoro: kokoroDir(), dictionary: dictionaryDir(), stt: sttCacheDir() };
  const proc = utilityProcess.fork(workerPath(), [JSON.stringify(dirs)], { serviceName: "Cairn Voice" });
  proc.on("message", (msg: VoiceWorkerReply) => {
    if (msg.kind === "log") {
      console.log(`[voice-worker] ${msg.message}`);
      return;
    }
    const p = pending.get(msg.id);
    if (!p) return;
    if (msg.kind === "progress") {
      p.onProgress?.(msg.progress);
      return;
    }
    pending.delete(msg.id);
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new Error(msg.error));
  });
  proc.on("exit", (code) => {
    if (child === proc) child = null;
    const err = new Error(`The voice engine stopped unexpectedly (code ${code}). Try again.`);
    for (const p of pending.values()) p.reject(err);
    pending.clear();
  });
  child = proc;
  return proc;
}

/** Send one request to the worker and wait for its answer. */
export function callWorker<T>(call: VoiceWorkerCall, onProgress?: (pct: number) => void): Promise<T> {
  const proc = start();
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress });
    proc.postMessage({ ...call, id });
  });
}

/** Whether the worker is up (nothing to unload when it isn't). */
export function workerRunning(): boolean {
  return child !== null;
}

/** Stop the worker (app quit). Anything still running fails. */
export function stopVoiceWorker(): void {
  const proc = child;
  child = null;
  proc?.kill();
}
