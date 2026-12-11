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

/** The parts of a WebContents that keep-awake needs (so tests can pass a fake). */
export interface KeepAwakeOwner {
  id: number;
  once(event: "destroyed" | "render-process-gone" | "did-finish-load", listener: () => void): unknown;
}

let blockerId: number | null = null;
/** Windows that asked to stay awake. The blocker runs while any of them still wants it. */
const owners = new Set<number>();
const watched = new Set<number>();

function sync(): void {
  const running = blockerId !== null && powerSaveBlocker.isStarted(blockerId);
  if (owners.size > 0 && !running) blockerId = powerSaveBlocker.start("prevent-app-suspension");
  if (owners.size === 0 && running && blockerId !== null) {
    powerSaveBlocker.stop(blockerId);
    blockerId = null;
  }
}

/**
 * Keep the computer from sleeping while a window has voice mode on. The
 * display may still sleep. A window that closes, crashes or reloads lets go
 * on its own, so a voice session that never said "off" can't hold the Mac
 * awake forever.
 */
export function setKeepAwake(owner: KeepAwakeOwner, on: boolean): void {
  const id = owner.id;
  if (on) {
    owners.add(id);
    if (!watched.has(id)) {
      watched.add(id);
      const release = () => {
        watched.delete(id);
        owners.delete(id);
        sync();
      };
      owner.once("destroyed", release);
      owner.once("render-process-gone", release);
      owner.once("did-finish-load", release);
    }
  } else {
    owners.delete(id);
  }
  sync();
}

/** Whether keep-awake is holding the computer awake (for tests and diagnostics). */
export function isKeepingAwake(): boolean {
  return blockerId !== null && powerSaveBlocker.isStarted(blockerId);
}
