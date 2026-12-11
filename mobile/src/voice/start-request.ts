/**
 * Starting a voice conversation from outside Cairn: the Talk to Cairn shortcut, which
 * the user can put on the Action button or run from Siri, Spotlight or Shortcuts.
 *
 * The shortcut opens Cairn and leaves a request with the voice-session module. The tabs
 * layout takes it (at launch, when Cairn comes to the foreground, or on the module's
 * event), switches to Chat and marks a start as pending here. Chat starts voice when it
 * sees the pending start, because the voice conversation lives in the Chat screen.
 */
import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { useRouter, type Href } from "expo-router";

import { VoiceSession } from "@modules/voice-session";

let pending = false;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Ask Chat to start a voice conversation. */
export function requestVoiceStart(): void {
  if (pending) return;
  pending = true;
  emit();
}

/** True once per request: whoever gets true starts voice. */
export function takeVoiceStart(): boolean {
  if (!pending) return false;
  pending = false;
  emit();
  return true;
}

/** Whether a start is waiting for Chat. */
export function useVoiceStartPending(): boolean {
  return useSyncExternalStore(subscribe, () => pending, () => false);
}

/** Whether the shortcut left a request native-side. False on builds without it. */
export function takeNativeStartRequest(): boolean {
  const take = VoiceSession?.takeStartRequest;
  if (typeof take !== "function") return false;
  try {
    return take.call(VoiceSession) === true;
  } catch {
    return false;
  }
}

/**
 * Watches for the Talk to Cairn shortcut and opens Chat with a start pending. Mount it in
 * the tabs layout (it navigates), next to the quick actions.
 */
export function useVoiceStartRequests(): void {
  const router = useRouter();
  useEffect(() => {
    const native = VoiceSession;
    if (!native) return;
    const check = () => {
      if (!takeNativeStartRequest()) return;
      requestVoiceStart();
      router.navigate("/chat" as Href);
    };
    // A cold launch from the shortcut: the request was left before JS was running.
    check();
    const sub = native.addListener("onStartRequested", check);
    // The shortcut can run before or after Cairn reports being active, so look again then.
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") check();
    });
    return () => {
      sub.remove();
      app.remove();
    };
  }, [router]);
}
