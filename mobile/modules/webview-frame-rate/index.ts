import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo-modules-core";

export interface FrameRateUnlock {
  ok: boolean;
  webViews: number;
  /** The rate the panel is held at while the game is open (ProMotion: 120). */
  panelHz?: number;
  reason?: string;
}

interface WebViewFrameRateNative {
  unlock(): Promise<FrameRateUnlock>;
  release(): Promise<void>;
}

const native = Platform.OS === "ios" ? requireOptionalNativeModule<WebViewFrameRateNative>("WebViewFrameRate") : null;

/**
 * Let the web views on screen animate at the display's full rate (120 Hz on
 * ProMotion) instead of WebKit's default near-60 fps, and hold the panel at
 * that rate until `releaseWebViewFrameRate`. Call once the web view is
 * mounted. Resolves why not when it can't (old build, WebKit change).
 */
export async function unlockWebViewFrameRate(): Promise<FrameRateUnlock> {
  if (!native) return { ok: false, webViews: 0, reason: "module not in this build" };
  try {
    return await native.unlock();
  } catch (e) {
    return { ok: false, webViews: 0, reason: e instanceof Error ? e.message : String(e) };
  }
}

/** Let the panel drop its rate again (call when the game closes). */
export function releaseWebViewFrameRate(): void {
  void native?.release().catch(() => undefined);
}
