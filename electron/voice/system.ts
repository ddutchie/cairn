/** Microphone permission and keeping the Mac awake during a voice session. */
import { powerSaveBlocker, systemPreferences } from "electron";
import type { MicAccess } from "../../shared/voice/types";

export function micAccess(): MicAccess {
  if (process.platform !== "darwin" && process.platform !== "win32") return "unknown";
  const status = systemPreferences.getMediaAccessStatus("microphone");
  return status === "granted" || status === "denied" || status === "not-determined" || status === "restricted"
    ? status
    : "unknown";
}

/** Ask macOS for the microphone (shows the system prompt once). Elsewhere the browser asks. */
export async function requestMic(): Promise<boolean> {
  if (process.platform !== "darwin") return micAccess() !== "denied";
  return systemPreferences.askForMediaAccess("microphone");
}

let blockerId: number | null = null;

/** Keep the computer from sleeping while voice mode is on. The display may still sleep. */
export function setKeepAwake(on: boolean): void {
  if (on) {
    if (blockerId !== null && powerSaveBlocker.isStarted(blockerId)) return;
    blockerId = powerSaveBlocker.start("prevent-app-suspension");
    return;
  }
  if (blockerId !== null && powerSaveBlocker.isStarted(blockerId)) powerSaveBlocker.stop(blockerId);
  blockerId = null;
}
