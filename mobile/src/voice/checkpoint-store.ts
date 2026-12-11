/** Where the voice task checkpoint lives: one row in the local meta table (never synced). */
import { getMeta, setMeta } from "@/db";

import { parseCheckpoint, parseLedger, type CallLedger, type StartedCall, type TurnCheckpoint } from "./checkpoint";

const KEY = "voice.turnCheckpoint";
const CALLS_KEY = "voice.turnCalls";

/**
 * Set while a turn that saves checkpoints is running in this process. Its
 * checkpoint is the live turn, not a paused one, so it isn't offered (the chat
 * screen can open again while an earlier copy of it is still running the turn).
 */
let liveTurn = false;

/**
 * Set when this process couldn't record a tool call or a step. The saved checkpoint may
 * then be behind what already ran, so it isn't offered (the clear may have failed too).
 */
let untrusted = false;

export function setCheckpointTurnLive(live: boolean): void {
  liveTurn = live;
}

export function isCheckpointTurnLive(): boolean {
  return liveTurn;
}

export function saveCheckpoint(cp: TurnCheckpoint): void {
  try {
    setMeta(KEY, JSON.stringify(cp));
  } catch {
    // A full disk or a closed database. The calls are recorded apart, so a later
    // Continue still hears what may have run; if they couldn't be either, it isn't offered.
    if (!readLedger()) distrust();
  }
}

/** Record a tool call before it runs, apart from the checkpoint. */
export function recordStartedCall(ask: string, call: StartedCall): void {
  try {
    const now = readLedger();
    const ledger: CallLedger = now && now.ask === ask ? now : { ask, calls: [] };
    if (!ledger.calls.some((c) => c.id === call.id)) ledger.calls.push(call);
    setMeta(CALLS_KEY, JSON.stringify(ledger));
  } catch {
    distrust();
  }
}

/** The calls recorded for the saved task. */
export function loadStartedCalls(): CallLedger | null {
  return readLedger();
}

function readLedger(): CallLedger | null {
  try {
    return parseLedger(getMeta(CALLS_KEY));
  } catch {
    return null;
  }
}

function distrust(): void {
  untrusted = true;
  clearCheckpoint();
}

/** A new request replaces any saved task, and with it what this process stopped trusting. */
export function beginNewTask(): void {
  untrusted = false;
  clearCheckpoint();
}

/** The paused voice task to offer, if any. */
export function loadCheckpoint(now = Date.now()): TurnCheckpoint | null {
  if (liveTurn || untrusted) return null;
  try {
    const cp = parseCheckpoint(getMeta(KEY), now);
    if (!cp) clearCheckpoint();
    return cp;
  } catch {
    return null;
  }
}

/** False when a saved task may still be there (the database refused). */
export function clearCheckpoint(): boolean {
  try {
    if (getMeta(KEY)) setMeta(KEY, "");
    if (getMeta(CALLS_KEY)) setMeta(CALLS_KEY, "");
    return true;
  } catch {
    return false;
  }
}
