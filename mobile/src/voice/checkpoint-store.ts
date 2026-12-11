/** Where the voice task checkpoint lives: one row in the local meta table (never synced). */
import { getMeta, setMeta } from "@/db";

import { parseCheckpoint, type TurnCheckpoint } from "./checkpoint";

const KEY = "voice.turnCheckpoint";

/**
 * Set while a turn that saves checkpoints is running in this process. Its
 * checkpoint is the live turn, not a paused one, so it isn't offered (the chat
 * screen can open again while an earlier copy of it is still running the turn).
 */
let liveTurn = false;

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
    // A full disk or a closed database: the task just won't resume.
  }
}

/** The paused voice task to offer, if any. */
export function loadCheckpoint(now = Date.now()): TurnCheckpoint | null {
  if (liveTurn) return null;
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
    return true;
  } catch {
    return false;
  }
}
