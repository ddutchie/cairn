/** Where the voice task checkpoint lives: one row in the local meta table (never synced). */
import { getMeta, setMeta } from "@/db";

import { parseCheckpoint, type TurnCheckpoint } from "./checkpoint";

const KEY = "voice.turnCheckpoint";

export function saveCheckpoint(cp: TurnCheckpoint): void {
  try {
    setMeta(KEY, JSON.stringify(cp));
  } catch {
    // A full disk or a closed database: the task just won't resume.
  }
}

export function loadCheckpoint(now = Date.now()): TurnCheckpoint | null {
  try {
    const cp = parseCheckpoint(getMeta(KEY), now);
    if (!cp) clearCheckpoint();
    return cp;
  } catch {
    return null;
  }
}

export function clearCheckpoint(): void {
  try {
    if (getMeta(KEY)) setMeta(KEY, "");
  } catch {
    /* nothing saved */
  }
}
